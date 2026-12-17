import { getContext, extension_settings } from '../../../extensions.js';
import { setExtensionPrompt, extension_prompt_roles, characters } from '../../../../script.js';
import { PROMPT_KEY, settings, hooks, sceneState, saveScene, saveSettings, diaryNpcs, diaryPersona, groupMembers, isChatOpen } from './state.js';
import { cleanBark, cardNorm, estTokens, looksLikeEcho, textHash } from './utils.js';
import { genLang, t } from './i18n.js';
import { BRIEF_PROMPT, barksSysPrompt } from './prompts.js';
import { apiKey, callAI, isJunk, waitFor } from './api.js';
import { aliasNamesOf, phonePairs, presentCast, probesOf } from './cast.js';
import { isCutaway } from './roster-ui.js';

export function activeInText(text, name, cast) {
    // only DIRECT SPEECH counts as "on stage": frequent mentions of a silent observer must
    // not silence him (Mark was described five times yet never spoke — and his thought
    // bubble was the best line in the scene). Attribution patterns mirror the quote parser.
    const Q_OPEN = '[«"“„]', Q_CLOSE = '[»"”“]', GAP = '[^«»"“”„\\n]';
    const patterns = [];
    for (const alias of aliasNamesOf(name)) {
        const first = String(alias || '').trim().split(/\s+/)[0];
        if (!first || first.length < 2) continue;
        const nm = first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        patterns.push(new RegExp(`${nm}${GAP}{0,28}?${Q_OPEN}`, 'iu'));            // Mira said: "…"
        patterns.push(new RegExp(`${Q_CLOSE}[\\s,]*[—–-]?${GAP}{0,28}?${nm}`, 'iu')); // "…" — said Mira
    }
    for (const re of patterns) {
        const m = String(text || '').match(re);
        if (!m) continue;
        // if another cast member's name sits in the same attribution gap, the quote is theirs
        const around = m[0].toLowerCase();
        const foreign = (cast || []).some(o => o.name !== name && probesOf(o.name).some(pr => pr.length >= 3 && around.includes(pr)));
        if (!foreign) return true;
    }
    return false;
}

export const briefBusy = new Map();
export async function cardBrief(ch, text) {
    const key = `card:${ch.avatar || ch.name}`;
    // RPG Map's brief of exactly this card
    try {
        const mb = extension_settings.rpg_map_engine?.overhear?.briefs?.[`card:${ch.avatar}`];
        if (ch.avatar && mb && typeof mb.text === 'string' && mb.text.trim() && mb.stamp === textHash(text) + ':v2') return mb.text.trim();
    } catch (e) { /* not there */ }
    const own = settings.briefs[key];
    if (own && own.stamp === textHash(text) && own.text) return own.text;
    if (briefBusy.has(key)) return briefBusy.get(key);
    const job = (async () => {
        try {
            const res = await callAI(BRIEF_PROMPT, `CHARACTER: ${ch.name}\n\n${text}`, waitFor(60000), 2000);
            const v = res && typeof res === 'object' ? (res.brief || res.text || res.summary) : res;
            if (typeof v !== 'string' || isJunk(v)) { console.warn('[Living Scene] brief: no text in the answer —', String(res && res.__raw || '').slice(0, 600)); return ''; }
            settings.briefs[key] = { text: v.trim(), stamp: textHash(text), name: ch.name, date: new Date().toISOString() };
            // a store that only grows: the 80 most recent cards are kept, the oldest go (they are made again when needed)
            const keys = Object.keys(settings.briefs);
            if (keys.length > 80) keys.sort((a, b) => String(settings.briefs[a].date || '').localeCompare(String(settings.briefs[b].date || ''))).slice(0, keys.length - 80).forEach(k => delete settings.briefs[k]);
            saveSettings();
            return v.trim();
        } catch (e) { console.warn('[Living Scene] brief failed', e); return ''; }
        finally { briefBusy.delete(key); }
    })();
    briefBusy.set(key, job);
    return job;
}
export async function personaFor(name) {
    const st = sceneState();
    const meta = (st.meta && st.meta[name]) || {};
    if (meta.note && meta.note.trim()) return String(meta.note).replace(/\s+/g, ' ').trim();   // hand-written wins
    const ch = characters.find(c => c.name === name);
    if (ch && (ch.description || ch.personality)) {
        const text = cardNorm([ch.description, ch.personality].filter(Boolean).join('\n'));
        let out = text;
        if (settings.compress !== false && estTokens(text) > (settings.compressOver || 400)) out = (await cardBrief(ch, text)) || text;   // condensing failed: the whole card, not a cut-off half
        return out.replace(/\s+/g, ' ').trim();
    }
    const dn = diaryNpcs().find(n => n.name.toLowerCase() === name.toLowerCase());   // the Diary knows them
    if (dn) { const pers = [dn.role, dn.note, dn.look].filter(Boolean).join('; ').replace(/\s+/g, ' ').trim(); if (pers) return pers; }
    return 'a minor NPC of this story — infer their voice and attitude from the scene itself';
}

// the character's own recent background lines: fed back so the attitude EVOLVES
// instead of the same quip being reinvented every turn
export function recentBarksOf(name, uptoId, limit = 3) {
    const chat = getContext().chat || [];
    const out = [];
    for (let i = Math.max(0, uptoId - 12); i < uptoId; i++) {
        const m = chat[i];
        if (!m || !m.extra || !Array.isArray(m.extra.rls_barks)) continue;
        for (const b of m.extra.rls_barks) if (b && b.name === name && b.text) out.push(String(b.text));
    }
    return out.slice(-limit);
}

export async function generateBarks(messageId, cast, force = false, activeNames = []) {
    const ctx = getContext();
    const myChat = ctx.chatId;
    const chat = ctx.chat;
    const msg = chat[messageId];
    if (!msg || !cast.length || !apiKey()) return [];

    const st = sceneState();
    // cooldown gates NORMAL barks; whispers are exempt — a murmured aside is cheap flavor,
    // and the double filter (cooldown + on-stage exclusion) used to leave fewer than two
    // free characters, so exchanges never happened even at 100% chance
    const eligible = force ? cast : cast.filter(c => (messageId - (st.lastBark[c.name] ?? -999)) > Math.max(0, settings.cooldown));
    const wantChatterEarly = settings.allowChatter && cast.length >= 2
        && (force || Math.random() * 100 < Math.max(0, Math.min(100, settings.chatterChance)));
    if (!eligible.length && !wantChatterEarly) return [];

    const personas = await Promise.all(cast.map(c => personaFor(c.name)));
    if (getContext().chatId !== myChat) return [];
    const castLines = cast.map((c, k) => {
        const mem = recentBarksOf(c.name, messageId);
        const memTxt = mem.length ? ` | Their recent background lines (continue this running attitude, do NOT repeat): ${mem.map(x => `"${x.slice(0, 80)}"`).join(' / ')}` : '';
        return `- ${c.name}: ${personas[k]}${memTxt}`;
    }).join('\n');
    const tail = chat.slice(Math.max(0, messageId - 3), messageId + 1)
        .filter(m => !m.is_system)
        .map(m => `${m.name}: ${String(m.mes || '').slice(0, 700)}`)
        .join('\n\n').slice(-2400);

    const kinds = settings.allowThoughts ? '"say" (a quiet spoken remark) or "think" (an inner thought)' : '"say" (a quiet spoken remark)';
    const maxN = Math.max(1, Math.min(4, settings.maxBarks));
    const activeLine = activeNames.length
        ? `\nThese characters are ALREADY speaking or acting in this beat — do NOT write reactions for them (their voice is on screen): ${activeNames.join(', ')}.`
        : '';
    const wantChatter = wantChatterEarly;
    const chatterRule = wantChatter
        ? `\n- ADDITIONALLY: include ONE quiet BACKGROUND EXCHANGE — 2 to 4 whispered lines (kind "whisper") between exactly TWO of the present characters, murmuring to EACH OTHER (about the scene or their own business, not to the speaker). Include it whenever two of them could plausibly murmur — lean toward including it. Each whisper under 12 words.`
        : '';
    const sys = barksSysPrompt({ castLines, activeLine, maxN, kinds, chatterRule, allowActions: !!settings.allowActions, langName: genLang() });

    try {
        const res = await callAI(sys, `SCENE (latest last):\n${tail}`, 0, 2000);
        if (getContext().chatId !== myChat) return [];   // chat changed while the model was thinking
        const mesText = (chat[messageId] && chat[messageId].mes) || '';
        const raw = (Array.isArray(res && res.barks) ? res.barks : [])
            .filter(b => !(b && looksLikeEcho(b.text, mesText)));   // echoes of the prose are noise
        const eligNames = new Set(eligible.map(c => c.name.toLowerCase()));
        const castNames = new Set(cast.map(c => c.name.toLowerCase()));
        const used = new Set();       // one NORMAL bark per character ("two Ciels" bug)
        const whisperers = new Set(); // a whisper exchange is between exactly two voices
        const out = [];
        let normals = 0, whispers = 0;
        for (const b of raw) {
            if (!b) continue;
            const isWhisper = b.kind === 'whisper' && wantChatter;
            const pool = isWhisper ? cast : eligible;   // whispers bypass the cooldown pool
            const who = pool.find(c => c.name.toLowerCase() === String(b.name || '').toLowerCase());
            const text = cleanBark(b.text, 160);
            if (!who || !text || !(isWhisper ? castNames : eligNames).has(who.name.toLowerCase())) continue;
            if (isWhisper) {
                if (whispers >= 4) continue;
                if (!whisperers.has(who.name) && whisperers.size >= 2) continue;   // третий голос — мимо
                whisperers.add(who.name);
                out.push({ name: who.name, kind: 'whisper', text, action: settings.allowActions ? cleanBark(b.action, 60) : null, parsed: false });
                st.lastBark[who.name] = messageId;
                whispers++;
            } else {
                if (normals >= maxN || used.has(who.name)) continue;
                used.add(who.name);
                const kind = (b.kind === 'think' && settings.allowThoughts) ? 'think' : 'say';
                out.push({ name: who.name, kind, text, action: settings.allowActions ? cleanBark(b.action, 60) : null, parsed: false });
                st.lastBark[who.name] = messageId;
                normals++;
            }
        }
        return out;
    } catch (e) {
        console.error('[Living Scene] bark generation error:', e);
        if (force) toastr.warning(t('gen_fail'));
        return [];
    }
}

/* ============================================================
   PIPELINE per bot message
   ============================================================ */
export async function processMessage(messageId, force = false) {
    if (!settings.enabled) return;
    const ctx = getContext();
    const myChat = ctx.chatId;
    const msg = ctx.chat[messageId];
    if (!msg || msg.is_system) return;
    if (isCutaway(msg)) return;                                   // a cutaway happens elsewhere: the room does not react to it
    if (msg.is_user && !force && !settings.reactToUser) return;   // the room may react to YOU too

    // swipes/regens re-fire events — bark exactly once per message variant
    const swipeId = msg.swipe_id ?? 0;
    // regen re-fires with the same swipe id: nothing to generate, but the wand must be
    // re-anchored to the rebuilt message element — this was the "wand disappears" bug
    if (!force && msg.rpg_rls_done === swipeId) { hooks.onRenderBarks?.(messageId); return; }
    msg.rpg_rls_done = swipeId;

    const cast = presentCast(msg.name);
    if (!cast.length) {
        hooks.onRenderBarks?.(messageId);                     // wand stays even when the room is empty
        if (force) toastr.info(t('gen_nocast'));
        return;
    }
    if (force && !apiKey()) { hooks.onRenderBarks?.(messageId); toastr.warning(t('gen_nokey')); return; }

    let barks = [];

    // 2) paid: AI ambient reactions (chance-gated; the manual button skips the dice).
    // Characters actively speaking/acting IN THE TEXT are excluded — in narrator-style
    // play the card's "speaker" and the scene's real talker are different people,
    // and the talker getting an ambient quip about himself looked absurd
    const textActive = cast.filter(c => activeInText(msg.mes || '', c.name, cast)).map(c => c.name);
    const chancePct = msg.is_user ? settings.userBarkChance : settings.barkChance;
    const roll = Math.random() * 100 < Math.max(0, Math.min(100, chancePct));
    if (force || (roll && barks.length < settings.maxBarks)) {
        const already = new Set(barks.map(b => b.name));
        const rest = cast.filter(c => !already.has(c.name) && !textActive.includes(c.name));
        if (rest.length) {
            const ai = await generateBarks(messageId, rest, force, textActive.concat(msg.name));
            if (getContext().chatId !== myChat) return;
            barks = barks.concat(ai);
        } else if (force && !barks.length) {
            hooks.onRenderBarks?.(messageId);
            toastr.info(t('gen_quiet'));   // everyone present is already on stage this beat
            return;
        }
    }

    if (!barks.length) {
        hooks.onRenderBarks?.(messageId);                     // chance-roll failed / model stayed silent:
        if (force) toastr.info(t('gen_quiet'));     // the wand still belongs on the newest message
        return;
    }

    if (!msg.extra) msg.extra = {};
    const existing = (force && Array.isArray(msg.extra.rls_barks) && msg.extra.rls_swipe === swipeId) ? msg.extra.rls_barks : [];
    // one voice per character per beat: whisper participants keep ONLY the exchange
    // (it needs both voices), so their separate normal bark is dropped — Luna no longer
    // exclaims on the left while bickering on the right
    const all = existing.concat(barks);
    const whisperNames = new Set(all.filter(b => b.kind === 'whisper').map(b => String(b.name || '').toLowerCase()));
    const seen = new Set();
    let whispers = 0;
    msg.extra.rls_barks = all.filter(b => {
        const k = String(b.name || '').toLowerCase();
        if (b.kind === 'whisper') return ++whispers <= 4;
        if (whisperNames.has(k)) return false;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
    }).slice(0, 8);
    msg.extra.rls_swipe = swipeId;   // barks belong to THIS swipe, never to a swiped-away text
    saveScene();
    hooks.onRenderBarks?.(messageId);
    updateInjection();
}

/* ============================================================
   MAIN-PROMPT INJECTION
   Without this, replying to a bubble confused the main model —
   it never knew a character had muttered anything. The last few
   messages' scene lines are handed to it as quiet context.
   ============================================================ */
// where the scene's lines go: the top of the prompt (as always), or the chat at their depth
export function injPos() { return settings.inChat ? 1 : 2; }
export function updateInjection() {
    if (!settings.enabled || !settings.injectBarks) {
        setExtensionPrompt(PROMPT_KEY, '', 0, 0, false);
        return;
    }
    const chat = getContext().chat || [];
    const lines = [];
    for (let i = Math.max(0, chat.length - 3); i < chat.length; i++) {
        const m = chat[i];
        if (!m || !m.extra || !Array.isArray(m.extra.rls_barks)) continue;
        if ((m.extra.rls_swipe ?? 0) !== (m.swipe_id ?? 0)) continue;   // barks of a swiped-away variant
        for (const b of m.extra.rls_barks) {
            if (!b || !b.name || !b.text) continue;
            const tag = b.kind === 'think' ? ' (inner thought, unheard)' : b.kind === 'whisper' ? ' (whispering aside)' : '';
            const act = b.action ? `*${String(b.action).slice(0, 60)}* ` : '';
            lines.push(`${b.name}${tag}: ${act}"${String(b.text).slice(0, 160)}"`);
        }
    }
    if (!lines.length) { setExtensionPrompt(PROMPT_KEY, '', 0, 0, false); return; }
    const txt = `\n[Background scene moments that also happened (keep them canon; characters may be addressed about them):\n${lines.slice(-8).join('\n')}]\n`;
    setExtensionPrompt(PROMPT_KEY, txt, injPos(), Math.max(0, settings.injectDepth || 0), false, extension_prompt_roles.SYSTEM);
}
