import { getContext } from '../../../extensions.js';
import { eventSource, event_types, saveSettingsDebounced, setExtensionPrompt, extension_prompt_roles, characters } from '../../../../script.js';
import { selected_group, groups, editGroup } from '../../../group-chats.js';
import * as ST from '../../../../script.js';
import { settings, uiState, hooks, sceneState, saveScene, dropMemberMarks, memberAvatar, memberMuted, injPos } from './state.js';
import { cleanBark, pause, translit } from './utils.js';
import { genLang, t } from './i18n.js';
import { regenBarkSysPrompt, whoSpeaksPrompts } from './prompts.js';
import { apiKey, callAI, waitFor } from './api.js';
import { aliasNamesOf, mapWhere, presentCast } from './cast.js';
import { isCutaway } from './roster-ui.js';
import { personaFor, updateInjection } from './barks.js';

export const TURN_KEY = 'rpg_living_scene_solo';

/* SillyTavern's own group reply strategy runs first. On Natural, List or Pooled it
   picks speakers by itself the moment you send — ours would then queue a second and
   a third on top, which is exactly the pile-up. Only Manual leaves the decision open,
   so that is the only mode where the turn is ours to hand over. */
export const GROUP_MANUAL = 2;
export function groupStrategy() {
    try {
        const g = (groups || []).find(x => x && x.id === selected_group);
        return Number(g?.activation_strategy ?? 0);
    } catch (e) { return 0; }
}

/* Some themes hide the group's "characters reply…" dropdown entirely, so the
   setting is written here instead. It is the same field the dropdown edits. */
export async function setGroupManual() {
    if (!selected_group) { toastr.warning(t('turn_no_group')); return false; }
    const g = (groups || []).find(x => x && x.id === selected_group);
    if (!g) { toastr.warning(t('turn_no_group')); return false; }
    const was = Number(g.activation_strategy ?? 0);
    if (was === GROUP_MANUAL) { toastr.info(t('turn_already_manual')); return true; }
    g.activation_strategy = GROUP_MANUAL;
    try {
        await editGroup(selected_group, true, false);
        // the dropdown, if this theme shows one, should agree with what was written
        const sel = document.getElementById('rm_group_activation_strategy');
        if (sel) sel.value = String(GROUP_MANUAL);
        uiState.turnWarned = false;
        toastr.success(t('turn_set_manual'));
        return true;
    } catch (e) {
        g.activation_strategy = was;
        console.error('[Living Scene] could not change the group strategy:', e);
        toastr.error(t('turn_set_failed', { err: e.message || e }));
        return false;
    }
}

/** Wait for the current generation to finish, within reason. */
export function waitIdle(ms = 20000) {
    if (!uiState.generating) return Promise.resolve(true);
    return new Promise(resolve => {
        const started = Date.now();
        const tick = setInterval(() => {
            if (!uiState.generating) { clearInterval(tick); resolve(true); }
            else if (Date.now() - started > ms) { clearInterval(tick); resolve(false); }
        }, 250);
    });
}

export function normTurn(v) {
    return String(v || '').toLowerCase().replace(/ё/g, 'е').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

/* "What do you think about Victor?" names Victor and means Alex. A name that
   follows one of these is the subject of the sentence, not its target. */
export const ABOUT_RX = /(?:об|обо|о|про|насчёт|насчет|по\s+поводу|вместо|кроме|без|для|about|regarding|concerning|instead\s+of|without)\s*$/i;

/* Presence is generous on purpose — a mention is enough to make someone "present"
   so they can drop a thought bubble. Handing them the TURN on a mention is another
   matter: talking about Victor must not summon Victor. For the turn, a character
   counts as in the room only if you marked them present by hand, or if they have
   actually spoken in the last few messages. */
/* Who may take the turn: the group's ENABLED members — muted ones never — minus
   anyone you marked absent in the roster. Deliberately not the bubble roster, which
   counts a character as present only once they have been mentioned. */
export function turnCast(excludeName) {
    const g = (groups || []).find(x => x && x.id === selected_group);
    if (!g) return [];
    const muted = new Set(g.disabled_members || []);
    const st = sceneState();
    const members = (g.members || [])
        .filter(avatar => !muted.has(avatar))
        .map(avatar => characters.find(c => c && c.avatar === avatar))
        .filter(c => c && c.name && c.name !== excludeName);
    const here = members.filter(c => mapWhere(c.name) !== 'away');   // in another room by the map
    // the map has everyone somewhere else: it is not left to silence — everyone enabled may answer, as without the map
    const list = here.length ? here : members;
    if (!here.length && members.length) turnLog('the map puts everyone in another room — answering as if there were no map');
    return list.map(c => ({ name: c.name, avatar: c.avatar, isNpc: false }));
}

// why turnCast came back empty — printed with the "no enabled member" line, so the console says it all
export function turnWhyEmpty() {
    try {
        const g = (groups || []).find(x => x && x.id === selected_group);
        if (!g) return `group ${selected_group || '(none)'} not found`;
        const muted = new Set(g.disabled_members || []);
        const st = sceneState();
        const rows = (g.members || []).map(a => {
            const c = characters.find(x => x && x.avatar === a);
            if (!c) return `${a}: no such character`;
            if (muted.has(a)) return `${c.name}: muted in the group`;
            return `${c.name}: ok`;
        });
        return rows.length ? rows.join(', ') : 'the group has no members';
    } catch (e) { return 'unknown'; }
}

/* Exploring alone with RPG Map: the others are not with you, the story is told by a game master.
   Exactly one member of the group writes it — the one you were talking with last (else the first
   enabled one), whatever the map says about where they are — and their reply is shown as narration. */
export function mapSolo() {
    try { const m = window.RPG && window.RPG.map; return !!(m && m.available && typeof m.isSolo === 'function' && (!m.isEnabled || m.isEnabled()) && m.isSolo()); } catch (e) { return false; }
}
export function soloNarrator() {
    const g = (groups || []).find(x => x && x.id === selected_group);
    if (!g) return null;
    const muted = new Set(g.disabled_members || []);
    const all = (g.members || []).filter(a => !muted.has(a)).map(a => characters.find(c => c && c.avatar === a)).filter(c => c && c.name)
        .map(c => ({ name: c.name, avatar: c.avatar, isNpc: false }));
    return lastPartner(all) || all[0] || null;
}
// replies written while exploring alone: noted by the reply's own time when it comes in, so a deleted
// message never makes a later one at the same number count as the game master's
export function soloMark(id) {
    try {
        const m = (getContext().chat || [])[id];
        if (!m || m.is_user || m.is_system || !mapSolo()) return;
        const st = sceneState();
        if (!Array.isArray(st.soloReplies)) st.soloReplies = [];
        const k = String(m.send_date || '');
        if (k && !st.soloReplies.includes(k)) { st.soloReplies.push(k); st.soloReplies = st.soloReplies.slice(-300); saveScene(); }
    } catch (e) { /* nothing to note */ }
}
export function soloReply(id) {
    try {
        const m = (getContext().chat || [])[id];
        const st = sceneState();
        return !!m && Array.isArray(st.soloReplies) && st.soloReplies.includes(String(m.send_date || ''));
    } catch (e) { return false; }
}
export function reallyHere(name) {
    // In a group the roster already says who is in the room — absent ones are
    // muted there. So everyone enabled counts, unless you marked them absent here.
    try {
        const av = memberAvatar(name);
        if (av && memberMuted(av)) return false;
        const p = av ? undefined : sceneState().present[name];
        if (p !== undefined) return p !== false;
        return mapWhere(name) !== 'away';
    } catch (e) { return true; }
}

/** Addressed, merely named, talked about, or absent from the line. */
export function addressedIn(text, name) {
    const body = normTurn(text);
    if (!body) return { hit: false };
    for (const alias of aliasNamesOf(name)) {
        const n = normTurn(alias);
        if (!n || n.length < 2) continue;
        let idx = body.indexOf(n);
        while (idx !== -1) {
            const before = idx === 0 ? ' ' : body[idx - 1];
            if (!/[\p{L}\p{N}]/u.test(before)) {
                // a preposition right in front means the line is ABOUT them
                if (ABOUT_RX.test(body.slice(Math.max(0, idx - 14), idx))) return { hit: true, about: true };
                // what follows decides: "Victor, pour me a drink" vs "Leo and Victor left"
                const rawIdx = text.toLowerCase().replace(/ё/g, 'е').indexOf(n.slice(0, 4));
                const tail = rawIdx >= 0 ? text.slice(rawIdx + n.length) : '';
                const direct = /^\s*[,:!?…]/.test(tail) || /^\s*[—–-]/.test(tail);
                return { hit: true, direct };
            }
            idx = body.indexOf(n, idx + 1);
        }
    }
    return { hit: false };
}

/* A roleplay line has three parts and each means something different:
     *actions*   — "looked at Victor" points the line AT Victor
     "speech"    — "Victor, come here" addresses him; "Oliver helped me" is ABOUT Oliver
     narration   — whatever is left, read like an action                                   */
export function splitLine(text) {
    const src = String(text || '');
    const actions = [];
    const speech = [];
    src.replace(/\*([^*]+)\*/g, (_, a) => { actions.push(a); return ''; });
    src.replace(/[“"«]([^”"»]+)[”"»]/g, (_, q) => { speech.push(q); return ''; });
    const narration = src.replace(/\*[^*]+\*/g, ' ').replace(/[“"«][^”"»]+[”"»]/g, ' ');
    return { actions: actions.concat(narration.trim() ? [narration] : []), speech };
}

// looking, turning, nodding, smiling AT someone makes them the one being answered
export const GAZE_RX = /(look(?:s|ed|ing)?\s+(?:at|up\s+at|over\s+at)|glanc\p{L}*\s+at|stare[sd]?\s+at|turn(?:s|ed|ing)?\s+to(?:ward)?s?|smil\p{L}*\s+at|nod(?:s|ded|ding)?\s+(?:at|to)|fac(?:es|ed|ing)|reach\p{L}*\s+for|смотр\p{L}*\s+на|посмотр\p{L}*\s+на|взгляну\p{L}*\s+на|взглядыва\p{L}*\s+на|гляд\p{L}*\s+на|погляде\p{L}*\s+на|уставил\p{L}*\s+на|поверну\p{L}*\s+к|оберну\p{L}*\s+к|обрати\p{L}*\s+к|улыбну\p{L}*\s+|кивну\p{L}*\s+|подня\p{L}*\s+(?:глаза|взгляд)\s+на)\s*$/iu;

export function gazeAt(actionText, name) {
    const body = normTurn(actionText);
    for (const alias of aliasNamesOf(name)) {
        const n = normTurn(alias);
        if (!n || n.length < 2) continue;
        let idx = body.indexOf(n);
        while (idx !== -1) {
            const before = idx === 0 ? ' ' : body[idx - 1];
            if (!/[\p{L}\p{N}]/u.test(before) && GAZE_RX.test(body.slice(Math.max(0, idx - 36), idx))) return true;
            idx = body.indexOf(n, idx + 1);
        }
    }
    return false;
}

/* A name standing on its own is a call: "Oh… Alex." / "Алекс." The earlier rule
   only knew the comma form, so a name closing a sentence read as a mere mention and
   the turn went to whoever you had been talking to. Interjections before it are
   skipped; a name followed by a verb ("Alex nodded") is still narration. */
export const CALL_LEAD_RX = /^[\s"'«»“”*\-—–…,.!?]*(?:о[хй]|а[хй]|э[йх]|ну|слушай|послушай|погоди|подожди|постой|прошу|пожалуйста|эм|мм+|oh|ah|hey|hm+|well|look|listen|please|wait|um+)?[\s,…!?.\-—–]*/iu;

export function nameCalled(text, name) {
    const sentences = String(text || '').split(/[.!?…\n]+/);
    for (const raw of sentences) {
        let part = raw.replace(/[*_`]/g, ' ').trim();
        if (!part) continue;
        part = part.replace(CALL_LEAD_RX, '').trim();
        const low = normTurn(part);
        for (const alias of aliasNamesOf(name)) {
            const n = normTurn(alias);
            if (!n || n.length < 2) continue;
            if (low === n) return true;                      // the whole sentence is the name
            if (low.startsWith(n)) {
                const rest = low.slice(n.length).trim();
                if (!rest) return true;                      // nothing after it
                if (/^[,:;!?…]/.test(rest)) return true;     // "Alex, come here"
            }
        }
    }
    return false;
}

export function lastPartner(cast) {
    // whoever spoke last among those present — the conversation already under way
    const chat = getContext().chat || [];
    for (let i = chat.length - 1; i >= Math.max(0, chat.length - 12); i--) {
        const m = chat[i];
        if (!m || m.is_user || m.is_system) continue;
        const hit = cast.find(c => normTurn(c.name) === normTurn(m.name));
        if (hit) return hit;
    }
    return null;
}

/* A name written in the other alphabet («Алекс», «Лео», «Марка» for Alex, Leo, Mark):
   compared by its sound — the consonants in order, whether it starts on a vowel, and at least one
   vowel in common — so that "лес" is not Leo and "или" is not anyone. The word is put back as the
   cast name, and the usual reading of the line goes on from there. */
export function soundKey(w) {
    let x = /[а-яё]/i.test(w) ? translit(w) : String(w || '').toLowerCase();
    x = x.replace(/w/g, 'u').replace(/y/g, 'i').replace(/(.)\1+/g, '$1');
    const vowelFirst = /^[aeiou]/.test(x);
    const cons = x.replace(/[^a-z]/g, '').replace(/[aeiou]/g, '');
    return { k: (vowelFirst ? 'V' : '') + cons, v: new Set(x.replace(/[^aeiou]/g, '').split('')) };
}
export function soundsLike(word, name) {
    if (word.length < 3) return false;
    const a = soundKey(word), b = soundKey(name);
    if (!a.k || !b.k) return false;
    const same = a.k === b.k || a.k.replace(/s$/, '') === b.k.replace(/s$/, '') || (a.k.startsWith(b.k) && a.k.length - b.k.length <= 1 && b.k.length >= 2);
    return same && [...a.v].some(c => b.v.has(c));
}
export function turnSpell(text, cast) {
    const names = cast.map(c => c.name).filter(n => /^[\p{L}-]+$/u.test(String(n).split(/\s+/)[0] || ''));
    return String(text || '').replace(/[\p{L}]+/gu, w => {
        const low = w.toLowerCase().replace(/ё/g, 'е');
        if (cast.some(c => aliasNamesOf(c.name).some(a => normTurn(a) === low))) return w;   // already a name it knows
        const hit = names.filter(n => soundsLike(w, String(n).split(/\s+/)[0]));
        return hit.length === 1 ? hit[0] : w;
    });
}
export function pickByText(text, cast) {
    text = turnSpell(text, cast);
    const parts = splitLine(text);

    // 1. addressed by name inside speech: "Victor, …" / "…, Victor?"
    const vocative = cast.filter(c => parts.speech.some(q => addressedIn(q, c.name).direct));
    if (vocative.length === 1) return { name: vocative[0].name, isNpc: !!vocative[0].isNpc, confidence: 0.95, why: 'addressed' };

    // 1b. the name stands alone as a call — quotes may be missing or unbalanced
    const called = cast.filter(c => nameCalled(text, c.name));
    if (called.length === 1) return { name: called[0].name, isNpc: !!called[0].isNpc, confidence: 0.92, why: 'called by name' };

    // 2. looked at, turned to, nodded at in the action
    const gaze = cast.filter(c => parts.actions.some(a => gazeAt(a, c.name)));
    if (gaze.length === 1) return { name: gaze[0].name, isNpc: !!gaze[0].isNpc, confidence: 0.9, why: 'looked at' };

    // 3. a plain line with no quotes at all still gets the old reading
    if (!parts.speech.length && !parts.actions.some(a => /\S/.test(a) && a !== text)) {
        const plain = pickPlain(text, cast);
        if (plain.name) return plain;
    }

    // 4. alone with one character: there is nobody else to answer
    if (cast.length === 1) return { name: cast[0].name, isNpc: !!cast[0].isNpc, confidence: 0.9, why: 'only one here' };

    // 5. nobody new addressed: the conversation carries on with whoever it was with
    if (settings.passContinue) {
        const partner = lastPartner(cast);
        if (partner) return { name: partner.name, isNpc: !!partner.isNpc, confidence: 0.8, why: 'conversation continues' };
    }
    return { name: '', confidence: 0, why: 'nobody addressed' };
}

export function pickPlain(text, cast) {
    const all = cast.map(c => ({ name: c.name, isNpc: !!c.isNpc, ...addressedIn(text, c.name) })).filter(h => h.hit);
    const hits = all.filter(h => !h.about);
    if (!hits.length) {
        // everyone named was only being discussed: nobody is being asked anything
        return { name: '', confidence: 0, why: all.length ? 'only talked about' : 'nobody named' };
    }
    const direct = hits.filter(h => h.direct);
    if (direct.length === 1) return { name: direct[0].name, isNpc: direct[0].isNpc, confidence: 0.95, why: 'addressed' };
    if (direct.length > 1) return { name: '', confidence: 0, why: 'several addressed' };
    if (hits.length === 1) return { name: hits[0].name, isNpc: hits[0].isNpc, confidence: 0.5, why: 'named only' };
    return { name: '', confidence: 0, why: 'several named' };
}

export async function askWhoSpeaks(cast, text) {
    const roster = cast.map(c => `- ${c.name}`).join('\n');
    const { sys, user } = whoSpeaksPrompts(settings.language, roster, text);
    const raw = await callAI(sys, user, waitFor(20000), 1000);
    const obj = typeof raw === 'string' ? JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) : raw;
    const want = normTurn(obj && obj.speaker);
    const found = cast.find(c => normTurn(c.name) === want) || (want ? cast.find(c => normTurn(c.name).startsWith(want)) : null);
    return { name: found ? found.name : '', isNpc: found ? !!found.isNpc : false, confidence: Math.max(0, Math.min(1, Number(obj && obj.confidence) || 0)), why: 'side model' };
}

export function soloVoiceNote(name) {
    if (!settings.passEnabled || !settings.passSoloVoice || !name) {
        uiState.turnNoteFor = '';
        setExtensionPrompt(TURN_KEY, '', 0, 0, false);
        return;
    }
    uiState.turnNoteFor = name;
    const txt = settings.language === 'ru'
        ? `\n[Пиши только за ${name}. Не пиши реплики, мысли и действия за других персонажей сцены — они отвечают сами. Никогда не упоминай эту заметку.]\n`
        : `\n[Write only as ${name}. Do not write dialogue, thoughts or actions for the other characters present — they answer for themselves. Never mention this note.]\n`;
    setExtensionPrompt(TURN_KEY, txt, injPos(), 0, false, extension_prompt_roles.SYSTEM);
}

export function turnLog(msg) { console.log(`[Living Scene] turn: ${msg}`); }

/* Wait until SillyTavern has finished whatever it is doing. The player's own
   message is still inside the group wrapper when MESSAGE_SENT fires; starting a
   reply before that wrapper returns sends it down the wrong path. */
export function stBusy() {
    if (typeof ST.isGenerating === 'function') return ST.isGenerating();
    // older builds do not export the flag; the Stop button is shown for exactly that time
    const stop = document.getElementById('mes_stop');
    return !!(stop && stop.offsetParent !== null && getComputedStyle(stop).display !== 'none');
}
export async function stIdle(ms = 15000) {
    const busy = stBusy;
    const t0 = Date.now();
    await pause(150);
    while (Date.now() - t0 < ms) {
        if (!busy()) return true;
        await pause(200);
    }
    return false;
}

/* The key was the message's number alone. Delete a reply and write again, or
   regenerate, and the new message gets the SAME number — it was taken for one already
   decided and nobody answered it, silently. The time it was sent and its text tell
   the two apart. */
export function turnKey(messageId, msg) {
    const m = msg || {};
    return `${getContext().chatId || ''}#${messageId}#${m.send_date || ''}#${String(m.mes || '').length}`;
}

/* A half-typed line in the box would be sent along as your message by the next generation: it is
   taken out, and the returned function puts it back once the reply is done. What is in the box may
   be the line you have just SENT (on a long chat SillyTavern saves before it clears the box): that is
   not a draft, it is only cleared — put back, your own message came back. */
/* What was in the box when your message went out. The message itself may read differently —
   SillyTavern fills in macros ({{user}}…) and runs user-input regex scripts on it — so comparing
   with the message alone took the line you had just sent for a draft, and put it back. */
export function noteSentBox() {
    const ta = document.getElementById('send_textarea');
    const v = ta ? String(ta.value || '') : '';
    if (v.trim()) uiState.sentFromBox = { text: v, at: Date.now() };
}
export function holdBox(fromUser, msg) {
    const ta = document.getElementById('send_textarea');
    const inBox = ta ? String(ta.value || '') : '';
    const flat = x => String(x || '').replace(/\s+/g, ' ').trim();
    const sentNow = fromUser && msg ? flat(msg.mes) : '';
    const wasSent = !!inBox && Date.now() - uiState.sentFromBox.at < 10 * 60 * 1000 && flat(inBox) === flat(uiState.sentFromBox.text);
    const draft = inBox && !wasSent && !(sentNow && (flat(inBox) === sentNow || sentNow.includes(flat(inBox)))) ? inBox : '';
    if (inBox && ta) { ta.value = ''; ta.dispatchEvent(new Event('input', { bubbles: true })); }
    return () => {
        if (!draft || !ta) return;
        const now = String(ta.value || '');
        ta.value = now ? draft + ' ' + now : draft;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
    };
}
export async function passTheTurn(messageId, fromUser) {
    // Deliberately NOT gated on the main Living Scene switch: that one is for the
    // thought bubbles. Handing the turn over is its own feature with its own toggle.
    if (!settings.passEnabled) { turnLog('skipped — "hand the turn over" is off in the settings'); return null; }
    if (isCutaway((getContext().chat || [])[messageId])) { turnLog('skipped — a cutaway (Meanwhile) is not answered by the room'); return null; }
    const key = turnKey(messageId, (getContext().chat || [])[messageId]);
    if (uiState.turnHandled.has(key)) return null;
    // Busy deciding the previous one: this message waits its turn instead of being
    // marked done and dropped.
    if (uiState.turnBusy) { turnLog('busy deciding — this one waits'); uiState.turnQueued = { id: messageId, fromUser }; return null; }
    uiState.turnHandled.add(key);
    if (uiState.turnHandled.size > 200) uiState.turnHandled.delete(uiState.turnHandled.values().next().value);
    if (fromUser ? !settings.passAfterUser : !settings.passBetween) {
        if (fromUser) turnLog('skipped — "after my message" is off');
        return null;
    }
    if (!fromUser && uiState.turnChain >= Math.max(0, settings.passChain || 0)) { turnLog(`skipped — ${uiState.turnChain} replies in a row already`); return null; }
    if (!selected_group) { turnLog('skipped — not a group chat'); return null; }

    // On any automatic strategy the group already answers on its own; two directors
    // means three characters in the queue instead of one.
    if (groupStrategy() !== GROUP_MANUAL) {
        turnLog('skipped — the group is not set to reply manually');
        if (!uiState.turnWarned) { uiState.turnWarned = true; toastr.info(t('turn_needs_manual')); }
        return null;
    }
    // No wait here: /trigger itself waits until SillyTavern is free. A lock of our
    // own could stay shut after a manual-mode send, when no reply ever ends it.

    const chat = getContext().chat || [];
    const msg = chat[messageId];
    if (!msg || msg.is_system) { turnLog(`skipped — message #${messageId} not found`); return null; }

    // exploring alone: one game master, never a character called from the next room, never two
    const solo = mapSolo();
    if (solo && !fromUser) { turnLog('skipped — exploring alone: the game master has answered'); return null; }
    let cast = solo ? [soloNarrator()].filter(Boolean) : turnCast(fromUser ? null : msg.name);
    if (settings.passNoRepeat && !fromUser && msg.name) cast = cast.filter(c => normTurn(c.name) !== normTurn(msg.name));
    if (!cast.length) { turnLog('skipped — no enabled member to answer · ' + (solo ? 'exploring alone · ' : '') + turnWhyEmpty()); return null; }
    turnLog(`can answer: ${cast.map(c => c.name).join(', ')}`);

    uiState.turnBusy = true;
    try {
        let pick = solo ? { name: cast[0].name, isNpc: false, confidence: 1, why: 'exploring alone: the game master' } : pickByText(String(msg.mes || ''), cast);
        if (!solo && pick.confidence < settings.passConfidence && settings.passAskModel && apiKey()) {
            try { pick = await askWhoSpeaks(cast, String(msg.mes || '').slice(-1200)); }
            catch (e) { console.warn('[Living Scene] turn: side model failed', e); }
        }
        if (!pick.name || pick.confidence < settings.passConfidence) {
            turnLog(`nobody — ${pick.why || 'unclear'} (${pick.confidence})`);
            soloVoiceNote('');
            /* On Manual, a generation with no character named makes SillyTavern pick a
               random ENABLED member itself — muted ones are never drawn. That is exactly
               the fallback wanted here, and it is the same path regeneration takes. */
            if (fromUser && settings.passFallbackRandom) {
                const c = getContext();
                if (typeof c.generate === 'function') {
                    /* Not before SillyTavern is free: on a long group chat it is still saving your
                       message, with the line still in the box — a generation started then sent
                       that line a second time. And whatever is in the box is kept aside, or the
                       generation would send it as your message. */
                    if (!(await stIdle())) { turnLog('SillyTavern stayed busy for 15s — not triggered'); return null; }
                    const giveBack = holdBox(fromUser, msg);
                    turnLog('→ nobody addressed: SillyTavern picks a random enabled member');
                    uiState.turnChain++;
                    Promise.resolve().then(() => c.generate('normal')).catch(e => console.warn('[Living Scene] turn: generate failed', e)).then(giveBack);
                }
            }
            return null;
        }
        soloVoiceNote(solo ? '' : pick.name);   // the map's rule says who speaks while exploring; "only as …" would contradict it
        uiState.turnChain++;
        const ctx = getContext();
        /* The speech bubble next to a group member calls Generate('normal',
           { force_chid }) — nothing else. SillyTavern exposes that same function to
           extensions as context.generate, so that is what is called here: no slash
           command, no name to match, the character index and nothing more. */
        // the card that is IN this group — a library can hold two characters of one name
        const chars = ctx.characters || [];
        const g = (groups || []).find(x => x && x.id === selected_group);
        const inGroup = new Set((g && g.members) || []);
        let chid = chars.findIndex(c => c && inGroup.has(c.avatar) && normTurn(c.name) === normTurn(pick.name));
        if (chid < 0) chid = chars.findIndex(c => c && normTurn(c.name) === normTurn(pick.name));
        if (chid < 0) { turnLog(`${pick.name} was chosen but is not in the character list`); return null; }
        if (typeof ctx.generate !== 'function') { turnLog('this SillyTavern does not expose generate()'); return null; }

        turnLog(`→ ${pick.name} (${pick.why}, ${pick.confidence}) · character #${chid}`);

        /* The group wrapper begins with "if already generating, return" — and returns
           silently. So the call is repeated until the wrapper really starts, which
           the GROUP_WRAPPER_STARTED event confirms. */
        /* A retry used to follow a fixed 900 ms. Before the group starts, SillyTavern
           pings its own server — on a slow connection that alone takes longer, the
           "not started" check fired, and a SECOND generate went out while the first
           was still on its way: two wrappers raced past the busy check and the scene
           got a double reply. Now each call is awaited: it either really starts, or
           returns at once because the group was busy (then it is tried again), or —
           taking long without either — is left alone rather than duplicated. */
        const hasStartEvt = !!event_types.GROUP_WRAPPER_STARTED;
        let started = false;
        const onStart = () => { started = true; };
        if (hasStartEvt) eventSource.on(event_types.GROUP_WRAPPER_STARTED, onStart);
        const giveDraftBack = holdBox(fromUser, msg);
        let run = null;
        try {
            for (let attempt = 1; attempt <= 4 && !started; attempt++) {
                if (!(await stIdle())) { turnLog('SillyTavern stayed busy for 15s — not triggered'); break; }
                let settled = false;
                run = Promise.resolve().then(() => ctx.generate('normal', { force_chid: chid })).catch(e => { console.warn('[Living Scene] turn: generate failed', e); });
                run.then(() => { settled = true; });
                if (!hasStartEvt) { started = true; break; }        // cannot confirm on this build
                const t0 = Date.now();
                while (!started && !settled && Date.now() - t0 < 12000) await pause(100);
                if (started) break;
                if (!settled) { turnLog('the group is taking long to start — not sending a second request'); started = true; break; }
                turnLog(`attempt ${attempt}: the group was still busy, trying again`);
            }
        } finally {
            if (hasStartEvt && typeof eventSource.removeListener === 'function') {
                eventSource.removeListener(event_types.GROUP_WRAPPER_STARTED, onStart);
            }
        }
        // the "write only as …" note belongs to THIS reply; left in place it told the
        // next character you summoned by hand to write as someone else
        const myNote = pick.name;
        const after = () => { giveDraftBack(); if (uiState.turnNoteFor === myNote) soloVoiceNote(''); };
        if (run && started) run.then(after); else after();
        if (!started) { turnLog('the group never started — giving up'); return null; }
        if (settings.passToast) toastr.info(t('turn_picked', { name: pick.name }));
        return pick;
    } finally {
        uiState.turnBusy = false;
        const q = uiState.turnQueued; uiState.turnQueued = null;
        // only if it is still the newest message: an older one would answer out of place
        if (q && q.id === (getContext().chat || []).length - 1) setTimeout(() => passTheTurn(q.id, q.fromUser), 150);
    }
}

// /send <text> | /trigger "<name>". An NPC has no card — the main model voices them.
export function askCharacter(bark, isNpc, text) {
    const name = typeof bark === 'string' ? bark : bark.name;
    const clean = String(text || '').trim().replace(/\|/g, '¦').replace(/\s*\n+\s*/g, ' ');
    if (!clean) return;
    // quote what they said, so the chat history shows WHAT you are answering —
    // thoughts are unheard and are never quoted aloud
    let quote = '';
    if (settings.quoteReply && typeof bark === 'object' && bark.text && bark.kind !== 'think') {
        const qt = String(bark.text).slice(0, 160).replace(/\|/g, '¦');
        quote = settings.language === 'ru'
            ? `(${name}${bark.kind === 'whisper' ? ', шёпотом' : ''}: «${qt}») `
            : `(${name}${bark.kind === 'whisper' ? ', whispering' : ''}: "${qt}") `;
    }
    const ctx = getContext();
    const exec = (typeof ctx.executeSlashCommands === 'function') ? ctx.executeSlashCommands.bind(ctx)
        : (typeof ctx.executeSlashCommandsWithOptions === 'function') ? ctx.executeSlashCommandsWithOptions.bind(ctx) : null;
    const ta = $('#send_textarea');
    if (isNpc) {
        const line = (settings.language === 'ru' ? `*обращаясь к ${name}* ` : `*turning to ${name}* `) + clean;
        if (exec) {
            try { exec(`/send ${quote}${line} | /trigger`); toastr.info(t('ask_npc_hint', { name })); return; } catch (e) { }
        }
        ta.val((ta.val() ? ta.val() + ' ' : '') + quote + line).trigger('input'); ta.focus();
        toastr.info(t('ask_npc_hint', { name }));
        return;
    }
    if (exec) {
        try { exec(`/send ${quote}${clean} | /trigger "${name}"`); return; } catch (e) { console.error('[Living Scene] ask error:', e); }
    }
    ta.val((ta.val() ? ta.val() + ' ' : '') + quote + clean).trigger('input'); ta.focus();
    toastr.info(t('trigger_hint'));
}

export function triggerReply(name, isNpc) {
    const ta = $('#send_textarea');
    if (isNpc) {
        const cur = ta.val();
        const line = settings.language === 'ru' ? `*обращаясь к ${name}* ` : `*turning to ${name}* `;
        ta.val((cur ? cur + ' ' : '') + line).trigger('input');
        ta.focus();
        toastr.info(t('npc_reply_hint'));
        return;
    }
    const ctx = getContext();
    const cmd = `/trigger ${name}`;
    try {
        if (typeof ctx.executeSlashCommands === 'function') { ctx.executeSlashCommands(cmd); return; }
        if (typeof ctx.executeSlashCommandsWithOptions === 'function') { ctx.executeSlashCommandsWithOptions(cmd); return; }
    } catch (e) { console.error('[Living Scene] trigger error:', e); }
    ta.val(cmd).trigger('input');
    ta.focus();
    toastr.info(t('trigger_hint'));
}

// reroll a single bubble: same character, same kind, a DIFFERENT line
export async function regenOneBark(messageId, i) {
    const ctx = getContext();
    const myChat = ctx.chatId;
    const msg = ctx.chat[messageId];
    const b = msg && msg.extra && Array.isArray(msg.extra.rls_barks) ? msg.extra.rls_barks[i] : null;
    if (!b) return;
    if (!apiKey()) { toastr.warning(t('gen_nokey')); return; }
    hooks.onMarkBarkBusy?.(messageId, i);

    const tail = ctx.chat.slice(Math.max(0, messageId - 3), messageId + 1)
        .filter(m => !m.is_system)
        .map(m => `${m.name}: ${String(m.mes || '').slice(0, 700)}`)
        .join('\n\n').slice(-2400);
    const kindTxt = b.kind === 'whisper'
        ? 'a whispered aside to another present character (kind "whisper")'
        : settings.allowThoughts
            ? 'a quiet spoken remark (kind "say") or an inner thought (kind "think")'
            : 'a quiet spoken remark (kind "say")';
    const persona = await personaFor(b.name);
    const sys = regenBarkSysPrompt({ name: b.name, persona, kindTxt, prevText: b.text, langName: genLang() });
    try {
        const res = await callAI(sys, `SCENE (latest last):\n${tail}`, 0, 2000);
        if (getContext().chatId !== myChat) return;   // chat changed while rerolling
        const text = cleanBark(res && res.text, 160);
        const m2 = getContext().chat[messageId];
        if (!m2 || !m2.extra || !Array.isArray(m2.extra.rls_barks) || !m2.extra.rls_barks[i]) return;
        if (!text) { toastr.info(t('gen_quiet')); hooks.onRenderBarks?.(messageId); return; }
        const kind = b.kind === 'whisper' ? 'whisper'
            : ((res && res.kind === 'think' && settings.allowThoughts) ? 'think' : 'say');
        m2.extra.rls_barks[i] = { name: b.name, kind, text, parsed: false };
        saveScene();
        hooks.onRenderBarks?.(messageId);
        updateInjection();
    } catch (e) {
        console.error('[Living Scene] reroll error:', e);
        toastr.warning(t('gen_fail'));
        hooks.onRenderBarks?.(messageId);
    }
}

export function restoreOnLoad() {
    dropMemberMarks();
    if (!settings.enabled) return;
    const chat = getContext().chat || [];
    chat.forEach((m, idx) => {
        if (m && m.extra && Array.isArray(m.extra.rls_barks) && m.extra.rls_barks.length) {
            hooks.onRenderBarks?.(idx, true);   // history restores COLLAPSED — little avatars, no clutter
        } else if (idx === chat.length - 1) {
            hooks.onRenderBarks?.(idx);          // still place the wand on the newest message
        }
    });
    updateInjection();
}
