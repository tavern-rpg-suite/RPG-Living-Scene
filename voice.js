import { getContext, extension_settings } from '../../../extensions.js';
import { saveChatDebounced, characters } from '../../../../script.js';
import { selected_group, groups } from '../../../group-chats.js';
import { settings, uiState, saveSettings, diaryNpcs, diaryPersona } from './state.js';
import { escapeHtml, onlyOne, partsHash, pause } from './utils.js';
import { t } from './i18n.js';
import { VOICE_PICK_PROMPT, VOICE_JA_PROMPT } from './prompts.js';
import { apiKey, apiUrl, callAI, isLocalEndpoint, normalizeBase } from './api.js';
import { aliasNamesOf } from './cast.js';

export const VOICE_PRESETS = [
    { id: 'aristocrat', oai: 'ash', g: 'm', voice: 'Algieba', kind: 'refined aristocratic strategist', style: 'soft-spoken and refined, calm velvety low voice, measured pace, a polite smile you can hear, quietly dangerous intelligence' },
    { id: 'butler', oai: 'onyx', g: 'm', voice: 'Charon', kind: 'impeccable demon butler', style: 'impeccably courteous butler, smooth deep baritone, silky and unhurried, faint amused menace beneath the politeness' },
    { id: 'captain', oai: 'echo', g: 'm', voice: 'Alnilam', kind: 'stern cold captain', style: 'curt and cold, low flat voice, clipped short phrases, barely hidden irritation, no warmth, never raises his voice' },
    { id: 'prince', oai: 'verse', g: 'm', voice: 'Iapetus', kind: 'warm devoted prince', style: 'warm and devoted, clear gentle tenor, sincere and tender, slightly breathless when moved' },
    { id: 'tempter', oai: 'ballad', g: 'm', voice: 'Puck', kind: 'playful teasing tempter', style: 'playful and teasing, flirtatious, relaxed and amused, a soft laugh in the voice' },
    { id: 'sweet', oai: 'shimmer', g: 'f', voice: 'Leda', kind: 'sweet shy girl', style: 'sweet and soft, cheerful but a little shy, gentle and bright' },
    { id: 'queen', oai: 'sage', g: 'f', voice: 'Kore', kind: 'regal commanding queen', style: 'regal and commanding, cool and unhurried, every word final, quiet authority' },
    { id: 'tender', oai: 'nova', g: 'f', voice: 'Vindemiatrix', kind: 'tender caring woman', style: 'tender and quiet, warm and caring, soothing, close to a whisper' },
    { id: 'fatale', oai: 'coral', g: 'f', voice: 'Despina', kind: 'sultry femme fatale', style: 'sultry and confident, low and slow, teasing, savouring every word' },
    { id: 'lively', oai: 'alloy', g: 'f', voice: 'Laomedeia', kind: 'lively witty girl', style: 'bright and spirited, quick and witty, full of energy' },
    { id: 'narrator', oai: 'fable', g: 'n', voice: 'Schedar', kind: 'storyteller', style: 'a calm storyteller, even and warm, unhurried, clear', narr: true },
];
export const VOICE_BY_ID = Object.fromEntries(VOICE_PRESETS.map(v => [v.id, v]));
export const VOICE_CAST = VOICE_PRESETS.filter(v => !v.narr);

export const voiceKeyOf = name => String(name || '').trim().toLowerCase().slice(0, 80);
export const VOICE_CYR_LAT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'iu', я: 'ia' };
export function voicePhonetic(word) {
    let x = String(word || '').trim().toLowerCase().replace(/ё/g, 'е');
    x = x.split('').map(ch => VOICE_CYR_LAT[ch] ?? ch).join('');
    x = x.replace(/dzh|dz|j/g, 'j')
        .replace(/tsch|tch|ch/g, 'ch')
        .replace(/shch|sch/g, 'sh')
        .replace(/ts|tz|tc/g, 'ts')
        .replace(/ph/g, 'f')
        .replace(/ck|q/g, 'k')
        .replace(/c(?=[eiy])/g, 's')
        .replace(/c/g, 'k')
        .replace(/x/g, 'ks')
        .replace(/w/g, 'v')
        .replace(/ai|ei|ay|ey/g, 'e')
        .replace(/yu/g, 'iu')
        .replace(/ya/g, 'ia')
        .replace(/y/g, 'i')
        .replace(/[^a-z]/g, '')
        .replace(/(.)\1+/g, '$1');
    if (x.length > 3) x = x.replace(/([bcdfghjklmnpqrstvwxz])e$/, '$1');
    return x;
}
export function voiceWordDist(a, b) {
    const m = a.length, n = b.length;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
        const cur = [i];
        for (let j = 1; j <= n; j++) {
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        }
        prev = cur;
    }
    return prev[n];
}
export function sameVoiceName(a, b) {
    const na = String(a || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/ё/g, 'е');
    const nb = String(b || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/ё/g, 'е');
    if (!na || !nb) return false;
    if (na === nb) return true;
    const hasCyr = x => /[а-яё]/i.test(x), hasLat = x => /[a-z]/i.test(x);
    if (!((hasCyr(na) && hasLat(nb)) || (hasLat(na) && hasCyr(nb)))) return false;
    const aw = na.split(/\s+/), bw = nb.split(/\s+/);
    if (!aw.length || aw.length !== bw.length) return false;
    const startClass = ch => (ch === 'h' || ch === 'g') ? 'hg' : ch;
    for (let i = 0; i < aw.length; i++) {
        const pa = voicePhonetic(aw[i]), pb = voicePhonetic(bw[i]);
        if (!pa || !pb) return false;
        if (pa === pb) continue;
        if (pa.length < 3 || pb.length < 3) return false;
        if (startClass(pa[0]) !== startClass(pb[0])) return false;
        const ca = pa.replace(/[aeiou]/g, ''), cb = pb.replace(/[aeiou]/g, '');
        if (ca && cb && voiceWordDist(ca, cb) > (Math.min(ca.length, cb.length) <= 2 ? 0 : 1)) return false;
        if (voiceWordDist(pa, pb) / Math.max(pa.length, pb.length) > 0.34) return false;
    }
    return true;
}
export function voiceAliasesSafe(name) {
    const out = [String(name || '').trim()];
    try {
        if (getContext().chatMetadata) out.push(...aliasNamesOf(name));
    } catch (e) { /* outside a chat */ }
    return [...new Set(out.filter(Boolean))];
}
export function voiceResolveKey(name) {
    const raw = voiceKeyOf(name);
    if (!raw || raw === '__proto__' || raw === 'constructor' || raw === 'prototype') return '';
    if (settings.voices && VOICE_BY_ID[settings.voices[raw]]) return raw;
    const aliases = voiceAliasesSafe(name);
    const norm = x => String(x || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/ё/g, 'е');
    const alSet = new Set(aliases.map(norm));
    if (settings.voices) {
        for (const k of Object.keys(settings.voices)) {
            if (!VOICE_BY_ID[settings.voices[k]]) continue;
            const disp = (settings.voiceNames && settings.voiceNames[k]) || k;
            if (alSet.has(norm(k)) || alSet.has(norm(disp)) || aliases.some(al => sameVoiceName(al, disp) || sameVoiceName(al, k))) return k;
        }
    }
    try {
        const list = (typeof characters !== 'undefined' && Array.isArray(characters) ? characters : []).filter(c => c && c.name);
        const card = list.find(c => alSet.has(norm(c.name)))
            || onlyOne(list.filter(c => aliases.some(al => sameVoiceName(al, c.name))).map(c => ({ c })));
        if (card && card.name) {
            const ck = voiceKeyOf(card.name);
            if (ck && ck !== '__proto__' && ck !== 'constructor' && ck !== 'prototype') return ck;
        }
    } catch (e) { /* ignore */ }
    return raw;
}
export function voiceDedupeSaved() {
    if (!settings.voices || typeof settings.voices !== 'object') return false;
    const keys = Object.keys(settings.voices).filter(k => VOICE_BY_ID[settings.voices[k]]);
    if (!keys.length) return false;
    const norm = x => String(x || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/ё/g, 'е');
    const cardList = (typeof characters !== 'undefined' && Array.isArray(characters) ? characters : []).filter(c => c && c.name);
    const cardOf = disp => cardList.find(c => norm(c.name) === norm(disp))
        || onlyOne(cardList.filter(c => sameVoiceName(disp, c.name)).map(c => ({ c })));
    let changed = false;
    // Step 1: migrate Cyrillic/alias keys to their canonical card key when unique
    for (const k of [...keys]) {
        if (!VOICE_BY_ID[settings.voices[k]]) continue;
        const disp = (settings.voiceNames && settings.voiceNames[k]) || k;
        const card = cardOf(disp) || cardOf(k);
        if (!card) continue;
        const ck = voiceKeyOf(card.name);
        if (!ck || ck === k || ['__proto__', 'constructor', 'prototype'].includes(ck)) continue;
        if (!VOICE_BY_ID[settings.voices[ck]]) {
            settings.voices[ck] = settings.voices[k];
            voiceNameKeep(ck, card.name);
        }
        delete settings.voices[k];
        if (settings.voiceNames) delete settings.voiceNames[k];
        changed = true;
    }
    // Step 2: collapse remaining cross-alphabet duplicates
    const left = Object.keys(settings.voices).filter(k => VOICE_BY_ID[settings.voices[k]]);
    for (let i = 0; i < left.length; i++) {
        const ka = left[i];
        if (!VOICE_BY_ID[settings.voices[ka]]) continue;
        const da = (settings.voiceNames && settings.voiceNames[ka]) || ka;
        for (let j = i + 1; j < left.length; j++) {
            const kb = left[j];
            if (!VOICE_BY_ID[settings.voices[kb]]) continue;
            const db = (settings.voiceNames && settings.voiceNames[kb]) || kb;
            if (!sameVoiceName(da, db) && !sameVoiceName(ka, kb)) continue;
            delete settings.voices[kb];
            if (settings.voiceNames) delete settings.voiceNames[kb];
            changed = true;
        }
    }
    if (changed) saveSettings();
    return changed;
}
export const voiceLabel = id => t('vp_' + id);
// the name as written, for the list in the settings (the key is lower-case)
export function voiceNameKeep(key, name) { if (!settings.voiceNames || typeof settings.voiceNames !== 'object') settings.voiceNames = {}; if (key && name && !['__proto__', 'constructor', 'prototype'].includes(key)) settings.voiceNames[key] = String(name).slice(0, 80); }
export const voiceAudio = new Map();          // what was voiced this session: key → object URL (newest last)
export const VOICE_KEEP = 80;
export let voicePlayer = null, voiceRun = 0, voicePicking = new Map();
export function voiceConn() {
    if (settings.voiceSrc === 'scene') return { url: apiUrl(), key: apiKey(), model: String(settings.voiceModelOai || '').trim() };
    if (settings.voiceSrc === 'own') { const u = normalizeBase(String(settings.voiceUrl || '').trim()); return { url: u, key: String(settings.voiceKey2 || '').trim() || (u && isLocalEndpoint(u) ? 'local' : ''), model: String(settings.voiceModelOai || '').trim() }; }
    return { url: 'google', key: String(settings.voiceKey || '').trim(), model: String(settings.voiceModel || '').trim() };
}
export function voiceReady() { const c = voiceConn(); return !!(settings.voiceOn && c.key && c.url && c.model); }
// the words alone: no markup, no asterisks, no quotation marks around the whole line
export function voiceText(x) {
    return String(x || '').replace(/<[^>]*>/g, ' ').replace(/[*_~`#]+/g, '').replace(/\s+/g, ' ').trim()
        .replace(/^[«"“„']+|[»"”']+$/g, '').trim().slice(0, 1200);
}
// the card's own words, for the side model to judge the voice by
export function voiceCardText(name) {
    try {
        const list = (getContext().characters || characters || []).filter(x => x && x.name);
        const norm = x => String(x || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/ё/g, 'е');
        const aliases = voiceAliasesSafe(name);
        const alSet = new Set(aliases.map(norm));
        const c = list.find(x => x.name === name)
            || list.find(x => alSet.has(norm(x.name)))
            || onlyOne(list.filter(x => aliases.some(al => sameVoiceName(al, x.name))).map(x => ({ c: x })));
        if (c) return [c.description, c.personality].map(x => String(x || '').trim()).filter(Boolean).join('\n').slice(0, 1500);
        const dn = diaryNpcs().find(n => alSet.has(norm(n.name)) || aliases.some(al => sameVoiceName(al, n.name)));
        if (dn) return diaryPersona(dn);
        return '';
    } catch (e) { return ''; }
}
export async function voicePick(name) {
    const key = voiceResolveKey(name);
    if (!key) return null;
    if (VOICE_BY_ID[settings.voices[key]]) return settings.voices[key];
    if (!settings.voicePick || !apiKey()) return null;
    if (voicePicking.has(key)) return voicePicking.get(key);
    const job = (async () => {
        const sys = VOICE_PICK_PROMPT.replace('{NAME}', String(name).slice(0, 80)).replace('{CARD}', voiceCardText(name))
            .replace('{LIST}', VOICE_CAST.map(v => `${v.id} — ${v.g === 'm' ? 'male' : 'female'}, ${v.kind}`).join('\n'));
        let raw = '';
        try { const v = await callAI(sys, 'The voice id:', 30000, 60); raw = v.__raw || JSON.stringify(v); }
        catch (e) { raw = String((e && e.raw) || ''); }
        const low = raw.toLowerCase();
        const hit = VOICE_CAST.find(v => new RegExp(`\\b${v.id}\\b`).test(low));
        if (!hit) return null;
        settings.voices[key] = hit.id; voiceNameKeep(key, name); saveSettings();
        toastr.info(t('voice_picked', { name, voice: voiceLabel(hit.id) }));
        paintVoiceCast();
        return hit.id;
    })().finally(() => voicePicking.delete(key));
    voicePicking.set(key, job);
    return job;
}
// a little WAV header for raw 16-bit PCM (older TTS models answer with bare samples)
export function pcmToWav(bytes, rate) {
    const h = new ArrayBuffer(44), d = new DataView(h);
    const w = (o, s1) => { for (let i = 0; i < s1.length; i++) d.setUint8(o + i, s1.charCodeAt(i)); };
    w(0, 'RIFF'); d.setUint32(4, 36 + bytes.length, true); w(8, 'WAVE'); w(12, 'fmt '); d.setUint32(16, 16, true);
    d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true);
    d.setUint16(32, 2, true); d.setUint16(34, 16, true); w(36, 'data'); d.setUint32(40, bytes.length, true);
    return new Blob([h, bytes], { type: 'audio/wav' });
}
/* (1.10.2) an OpenAI-style service: POST /audio/speech — the manner as «instructions» (gpt-4o-mini-tts and
   its kin read it), the voice by the model's family (a Gemini model behind the service: its own voices). */
export async function ttsOai(text, preset, signal) {
    const c = voiceConn();
    const gem = /gemini/i.test(c.model);
    const body = { model: c.model, input: text, voice: gem ? preset.voice : preset.oai, instructions: preset.style, response_format: 'mp3' };
    const send = b => fetch(c.url.replace(/\/+$/, '') + '/audio/speech', { method: 'POST', signal, headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${c.key}` }, body: JSON.stringify(b) });
    let res = await send(body);
    if (res.status === 400 || res.status === 422) {
        let txt = ''; try { txt = await res.clone().text(); } catch (e) { /* none */ }
        if (/instructions|response_format/i.test(txt)) { delete body.instructions; delete body.response_format; res = await send(body); }
    }
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? t('voice_why_key') : res.status === 429 ? t('voice_why_limit') : res.status === 404 || res.status === 405 ? t('voice_why_noroute') : `HTTP ${res.status}`);
    const type = String(res.headers.get('content-type') || '');
    if (/json/i.test(type)) {
        const j = await res.json();
        const b64 = j && (j.audio || j.data || (j.audio_data) || (Array.isArray(j.data) && j.data[0] && (j.data[0].b64_json || j.data[0].audio)));
        if (typeof b64 !== 'string' || !b64) throw new Error(t('voice_why_none'));
        const raw = b64.replace(/^data:[^,]*,/, ''), bin = atob(raw), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type: 'audio/mpeg' });
    }
    const buf = await res.arrayBuffer();
    if (!buf.byteLength) throw new Error(t('voice_why_none'));
    return new Blob([buf], { type: /audio\//i.test(type) ? type.split(';')[0] : 'audio/mpeg' });
}
export async function ttsRequest(text, preset, signal) {
    if (settings.voiceSrc === 'scene' || settings.voiceSrc === 'own') return ttsOai(text, preset, signal);
    const model = String(settings.voiceModel || '').trim() || 'gemini-3.8-flash-tts';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    // two shapes: the newer one (the manner beside the text, the voice by name) and the older one
    // (the manner said before the text, prebuiltVoiceConfig); the one that works is remembered
    const shapes = settings.voiceShape === 'old' ? ['old', 'new'] : ['new', 'old'];
    let last = '';
    for (const shape of shapes) {
        const part = shape === 'new' ? { text, speech_metadata: { style: preset.style } } : { text: `Say it like this — ${preset.style}: ${text}` };
        const voiceConfig = shape === 'new' ? { voice: preset.voice } : { prebuiltVoiceConfig: { voiceName: preset.voice } };
        const res = await fetch(url, {
            method: 'POST', signal,
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': String(settings.voiceKey || '').trim() },
            body: JSON.stringify({ contents: [{ role: 'user', parts: [part] }], generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig } } }),
        });
        if (res.status === 400) { last = 'HTTP 400'; continue; }       // the other shape
        if (!res.ok) throw new Error(res.status === 403 || res.status === 401 ? t('voice_why_key') : res.status === 429 ? t('voice_why_limit') : `HTTP ${res.status}`);
        const data = await res.json();
        const inl = ((((data.candidates || [])[0] || {}).content || {}).parts || []).map(p0 => p0.inlineData || p0.inline_data).find(x => x && x.data);
        if (!inl) throw new Error(t('voice_why_none'));
        const bin = atob(inl.data), bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const mime = String(inl.mimeType || inl.mime_type || '');
        if (settings.voiceShape !== shape) { settings.voiceShape = shape; saveSettings(); }
        if (/wav/i.test(mime) || (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46)) return new Blob([bytes], { type: 'audio/wav' });
        const rate = parseInt((mime.match(/rate=(\d+)/) || [])[1], 10) || 24000;
        return pcmToWav(bytes, rate);
    }
    throw new Error(last || t('voice_why_none'));
}
export async function voiceClip(text, presetId, signal) {
    const preset = VOICE_BY_ID[presetId];
    if (!preset || !text) return null;
    const key = `${settings.voiceSrc}|${voiceConn().model}|${preset.id}|${text}`;
    if (voiceAudio.has(key)) { const u = voiceAudio.get(key); voiceAudio.delete(key); voiceAudio.set(key, u); return u; }
    const blob = await ttsRequest(text, preset, signal);
    const u = URL.createObjectURL(blob);
    voiceAudio.set(key, u);
    while (voiceAudio.size > VOICE_KEEP) { const [k0, u0] = voiceAudio.entries().next().value; voiceAudio.delete(k0); try { URL.revokeObjectURL(u0); } catch (e) { /* gone */ } }
    return u;
}
export function voiceStop() {
    voiceRun++;
    if (voicePlayer) { try { voicePlayer.ctl && voicePlayer.ctl.abort(); voicePlayer.audio.pause(); } catch (e) { /* nothing playing */ } }
    voicePlayer = null;
    document.dispatchEvent(new CustomEvent('rls:voice', { detail: { state: 'idle' } }));
}
// the pieces of a novel step and whose voice reads each: lines → the speaker, the author's text → the storyteller
/* (1.10.1) JAPANESE SOUND: before it is voiced a line is put into spoken Japanese by the side model (one
   short request per line, kept with the message so it is never asked twice); the screen keeps the text as
   it was. The storyteller follows only when asked to. */

export let voiceJaWarned = 0;
export async function voiceJa(text, presetId, mid) {
    const m = Number.isInteger(mid) ? (getContext().chat || [])[mid] : null;
    const h = partsHash(text);
    const kept = m && m.extra && m.extra.rls_ja && typeof m.extra.rls_ja[h] === 'string' ? m.extra.rls_ja[h] : '';
    if (kept) return kept;
    if (!apiKey()) return '';
    const preset = VOICE_BY_ID[presetId] || VOICE_BY_ID.narrator;
    try {
        const v = await callAI(VOICE_JA_PROMPT.replace('{MANNER}', preset.style), text, 30000, 600);
        const ja = String((v && (v.ja ?? v.japanese ?? v.line)) || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200);
        if (!ja || !/[\u3040-\u30ff\u3400-\u9fff]/.test(ja)) return '';
        if (m) {
            if (!m.extra || typeof m.extra !== 'object') m.extra = {};
            if (!m.extra.rls_ja || typeof m.extra.rls_ja !== 'object') m.extra.rls_ja = {};
            const keys = Object.keys(m.extra.rls_ja); if (keys.length > 40) delete m.extra.rls_ja[keys[0]];
            m.extra.rls_ja[h] = ja; saveChatDebounced();
        }
        return ja;
    } catch (e) {
        console.warn('[Living Scene] voice: Japanese', e && e.message);
        if (Date.now() - voiceJaWarned > 60000) { voiceJaWarned = Date.now(); toastr.warning(t('voice_ja_fail')); }
        return '';
    }
}
// the pieces of a novel step and whose voice reads each: lines → the speaker, the author's text → the storyteller
export async function voiceSegments(st0) {
    if (!st0 || st0.user) return [];
    const narr = settings.voiceNarr !== 'off' ? settings.voiceNarr : '';
    let out = [];
    if (st0.who === '-') {
        const tx = voiceText(st0.parts.map(x => x.text).join(' '));
        if (narr && tx) out.push({ text: tx, v: narr, line: false });
    } else {
        const v = (await voicePick(st0.who)) || settings.voices[voiceResolveKey(st0.who)] || '';
        for (const x of st0.parts) {
            const tx = voiceText(x.text);
            if (!tx) continue;
            if (x.say) { if (v) out.push({ text: tx, v, line: true }); else if (narr) out.push({ text: tx, v: narr, line: true }); }
            else if (narr) out.push({ text: tx, v: narr, line: false });
        }
    }
    // neighbouring pieces in one voice go as one request
    out = out.reduce((a, x) => { const l = a[a.length - 1]; if (l && l.v === x.v && l.line === x.line) l.text += ' ' + x.text; else a.push({ ...x }); return a; }, []);
    if (settings.voiceJa) {
        for (const x of out) {
            if (!x.line && !settings.voiceJaNarr) continue;
            const ja = await voiceJa(x.text, x.v, st0.mid);
            if (ja) x.text = ja;
        }
    }
    return out;
}
export function voiceCanSpeak(st0) {
    if (!voiceReady() || !st0 || st0.user) return false;
    if (st0.who === '-') return settings.voiceNarr !== 'off';
    return true;
}
export async function voiceSpeak(st0) {
    voiceStop();
    if (!voiceCanSpeak(st0)) return;
    const run = voiceRun;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    document.dispatchEvent(new CustomEvent('rls:voice', { detail: { state: 'load' } }));
    try {
        const segs = await voiceSegments(st0);
        if (run !== voiceRun) return;
        if (!segs.length) { document.dispatchEvent(new CustomEvent('rls:voice', { detail: { state: 'idle' } })); return; }
        // the first piece is asked for at once, the next while the one before plays
        let next = voiceClip(segs[0].text, segs[0].v, ctl && ctl.signal);
        for (let i = 0; i < segs.length; i++) {
            const u = await next;
            if (run !== voiceRun) return;
            if (i + 1 < segs.length) { next = voiceClip(segs[i + 1].text, segs[i + 1].v, ctl && ctl.signal); next.catch(() => { }); }
            if (!u) continue;
            const audio = new Audio(u);
            audio.volume = settings.voiceVol;
            voicePlayer = { audio, ctl };
            document.dispatchEvent(new CustomEvent('rls:voice', { detail: { state: 'play' } }));
            await new Promise(res => { audio.onended = res; audio.onerror = res; audio.onpause = res; audio.play().catch(res); });
            if (run !== voiceRun) return;
        }
        document.dispatchEvent(new CustomEvent('rls:voice', { detail: { state: 'idle' } }));
    } catch (e) {
        if (run !== voiceRun || (e && e.name === 'AbortError')) return;
        console.warn('[Living Scene] voice:', e && e.message);
        toastr.warning(t('voice_fail', { why: String(e && e.message || e).slice(0, 80) }));
        document.dispatchEvent(new CustomEvent('rls:voice', { detail: { state: 'idle' } }));
    }
}
// a sample in a voice, from the settings
export async function voiceTest(id) {
    if (!voiceConn().key || !voiceConn().url) { toastr.warning(t('voice_nokey')); return; }
    voiceStop();
    const run = voiceRun;
    try {
        const u = await voiceClip(t('voice_test_line'), id);
        if (run !== voiceRun || !u) return;
        const audio = new Audio(u); audio.volume = settings.voiceVol; voicePlayer = { audio, ctl: null }; audio.play().catch(() => { });
    } catch (e) { toastr.warning(t('voice_fail', { why: String(e && e.message || e).slice(0, 80) })); }
}
// the characters' voices in the settings: everyone who has one, and those of this chat to give one to
export function voiceChatNames() {
    try {
        const ctx = getContext();
        if (selected_group) {
            const g = (groups || []).find(x => x.id === selected_group);
            return g ? g.members.map(av => ((ctx.characters || []).find(c => c.avatar === av) || {}).name).filter(Boolean) : [];
        }
        const c = (ctx.characters || [])[ctx.characterId];
        return c && c.name ? [c.name] : [];
    } catch (e) { return []; }
}
export function voiceOptions(sel, withOff) {
    const grp = (g, lab) => `<optgroup label="${escapeHtml(lab)}">${VOICE_PRESETS.filter(v => v.g === g).map(v => `<option value="${v.id}"${v.id === sel ? ' selected' : ''}>${escapeHtml(voiceLabel(v.id))}</option>`).join('')}</optgroup>`;
    return (withOff ? `<option value="off"${sel === 'off' ? ' selected' : ''}>${escapeHtml(t('voice_narr_off'))}</option>` : '')
        + grp('n', voiceLabel('narrator')) + grp('f', t('vp_female')) + grp('m', t('vp_male'));
}
export function paintVoiceCast() {
    const box = document.getElementById('rls-voice-cast');
    if (!box) return;
    voiceDedupeSaved();
    const names = new Map();
    for (const k of Object.keys(settings.voices)) names.set(k, (settings.voiceNames && settings.voiceNames[k]) || k);
    for (const n of voiceChatNames()) {
        const rk = voiceResolveKey(n);
        if (!rk) continue;
        if (!names.has(rk)) names.set(rk, n);
    }
    const rows = [...names.entries()].filter(([k]) => VOICE_BY_ID[settings.voices[k]]);
    const free = [...names.entries()].filter(([k]) => !VOICE_BY_ID[settings.voices[k]]);
    box.innerHTML = (rows.length ? rows.map(([k, n]) => `<div class="rls-voice-row" data-k="${escapeHtml(k)}"><span class="rls-voice-name">${escapeHtml(n)}</span><select class="text_pole rls-voice-sel" aria-label="${escapeHtml(n)}">${voiceOptions(settings.voices[k], false)}</select><button type="button" class="menu_button rls-voice-test" title="${escapeHtml(t('voice_test'))}" aria-label="${escapeHtml(t('voice_test'))}"><i class="fa-solid fa-play"></i></button><button type="button" class="menu_button rls-voice-del" title="${escapeHtml(t('voice_del'))}" aria-label="${escapeHtml(t('voice_del'))}"><i class="fa-solid fa-xmark"></i></button></div>`).join('')
        : `<div class="rls-hint">${escapeHtml(t('voice_cast_none'))}</div>`)
        + (free.length ? `<div class="rls-row stack"><label for="rls-voice-addwho">${escapeHtml(t('voice_add'))}</label><span class="rls-voice-add"><select id="rls-voice-addwho" class="text_pole">${free.map(([k, n]) => `<option value="${escapeHtml(k)}">${escapeHtml(n)}</option>`).join('')}</select><select id="rls-voice-addvoice" class="text_pole">${voiceOptions('', false)}</select><button type="button" class="menu_button rls-voice-addgo"><i class="fa-solid fa-plus"></i></button></span></div>` : '');
}
export function bindVoiceCast() {
    const box = document.getElementById('rls-voice-cast');
    if (!box || box.dataset.bound) return;
    box.dataset.bound = '1';
    box.addEventListener('change', e => {
        const row = e.target.closest('.rls-voice-row');
        if (row && e.target.classList.contains('rls-voice-sel')) { const v = e.target.value; if (VOICE_BY_ID[v]) { settings.voices[row.dataset.k] = v; saveSettings(); } }
    });
    box.addEventListener('click', e => {
        const row = e.target.closest('.rls-voice-row');
        if (row && e.target.closest('.rls-voice-test')) voiceTest(settings.voices[row.dataset.k]);
        else if (row && e.target.closest('.rls-voice-del')) { delete settings.voices[row.dataset.k]; if (settings.voiceNames) delete settings.voiceNames[row.dataset.k]; saveSettings(); paintVoiceCast(); }
        else if (e.target.closest('.rls-voice-addgo')) {
            const rawK = String(document.getElementById('rls-voice-addwho').value || ''), v = document.getElementById('rls-voice-addvoice').value;
            const sel = document.getElementById('rls-voice-addwho');
            const disp = sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : rawK;
            const k = voiceResolveKey(disp || rawK);
            if (k && VOICE_BY_ID[v] && !['__proto__', 'constructor', 'prototype'].includes(k)) { settings.voices[k] = v; voiceNameKeep(k, disp || k); saveSettings(); paintVoiceCast(); }
        }
    });
}


export function sanitizeVoiceSettings(defaultNarr) {
    if (settings.voices && typeof settings.voices === 'object') {
        for (const k of Object.keys(settings.voices)) {
            if (k === '__proto__' || k === 'constructor' || k === 'prototype' || !VOICE_BY_ID[settings.voices[k]]) {
                delete settings.voices[k];
            }
        }
    }
    if (settings.voiceNarr !== 'off' && !VOICE_BY_ID[settings.voiceNarr]) settings.voiceNarr = defaultNarr;
}
