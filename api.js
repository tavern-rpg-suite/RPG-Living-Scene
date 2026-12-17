import { extension_settings } from '../../../extensions.js';
import { MODULE_NAME, settings } from './state.js';
import { modelAnswerText, repairModelJson, THINK_RE } from './utils.js';

export let apiCallCount = 0;
/* ------------------------------------------------------------
   ENDPOINT HANDLING — reaching the server only. Nothing about presence,
   barks, whispers or any prompt changes here.
   1. An empty key falls back to Tavern RPG Engine's. An address YOU typed always
      wins: borrowing takes only what is missing, never the URL. A local backend
      needs no key, so a placeholder is used rather than a borrowed one.
   2. OpenAI-style backends live under /v1; without it LM Studio and KoboldCpp
      reject the path outright.
   3. response_format is an OpenAI parameter. KoboldCpp turns it into a grammar
      forbidding anything but an object, and a model opening with "[" bails out
      with EOS. Local backends do not get it — the reply is parsed leniently anyway.
   ------------------------------------------------------------ */
export const KEY_SOURCES = ['tavern_rpg_engine'];
export function normalizeBase(url) {
    let u = String(url || '').trim().replace(/\s+/g, '');
    if (!u) return u;
    u = u.replace(/\/+$/, '');
    u = u.replace(/\/(chat\/completions|completions|images|images\/generations|embeddings)$/i, '');
    if (!/\/v\d+($|\/)/i.test(u)) u += '/v1';
    return u;
}
// how long to wait for the side model: a model on your own computer writes slowly (a long reply's
// split took 50 s on one), so it gets four times as long as a service before the answer is given up on
export function waitFor(ms) { return isLocalEndpoint(apiUrl()) ? ms * 4 : ms; }
export function isLocalEndpoint(url) {
    const u = String(url || '').toLowerCase();
    if (!u) return false;
    return /(^|\/\/)(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|host\.docker\.internal)([:/]|$)/.test(u)
        || /:(5001|5000|8080|8000|1234|11434|5002)(\/|$)/.test(u)
        || /192\.168\.|10\.\d+\.|172\.(1[6-9]|2\d|3[01])\./.test(u);
}
export function wantsStrictJson(url) {
    if (settings.strictJson === false) return false;
    return !isLocalEndpoint(url);
}
export function borrowedRaw() {
    for (const src of KEY_SOURCES) {
        if (src === MODULE_NAME) continue;
        try {
            const x = extension_settings[src];
            if (x && x.apiKey && x.model) return { url: x.baseUrl, key: x.apiKey, model: x.model, from: src };
        } catch (e) { /* a neighbour with broken settings must not break us */ }
    }
    return { url: '', key: '', model: '', from: null };
}
export function apiConf() {
    const own = String(settings.baseUrl || '').trim();
    const ownKey = String(settings.apiKey || '').trim();
    const ownModel = String(settings.model || '').trim();
    if (own) {
        const local = isLocalEndpoint(own);
        const b = (ownKey && ownModel) ? { key: '', model: '', from: null } : borrowedRaw();
        return {
            url: own,
            key: ownKey || (local ? 'local' : b.key),
            model: ownModel || (local ? '' : b.model),
            from: ownKey ? null : (local ? null : b.from)
        };
    }
    if (ownKey && ownModel) return { url: '', key: ownKey, model: ownModel, from: null };
    const b = borrowedRaw();
    return b.key ? b : { url: '', key: ownKey, model: ownModel, from: null };
}
export function apiKey() { return apiConf().key || ''; }
export function apiUrl() { return normalizeBase(apiConf().url) || 'https://openrouter.ai/api/v1'; }
export function apiModel() { return apiConf().model || ''; }
export function borrowedFrom() { return apiConf().from; }

export function isJunk(v) {
    if (v == null || typeof v === 'number' || typeof v === 'boolean') return true;
    const x = String(v).trim();
    return !x || /^-?\d+([.,]\d+)?$/.test(x) || /^(null|undefined|nan|none|n\/a|error)$/i.test(x);
}
export async function callAI(systemPrompt, userPrompt, timeoutMs = 0, maxTokens = 3000) {
    if (!apiKey()) throw new Error('API key is not set');
    const endpointUrl = apiUrl() + '/chat/completions';
    // A side call that never returns used to hold the turn shut for good: every later
    // message was "already deciding" and nobody answered again until a reload.
    const ctl = timeoutMs > 0 && typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
    const response = await fetch(endpointUrl, {
        method: 'POST',
        ...(ctl ? { signal: ctl.signal } : {}),
        headers: { 'Authorization': `Bearer ${apiKey().trim()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: apiModel(),
            messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }],
            temperature: settings.temperature,
            max_tokens: maxTokens,
            ...(wantsStrictJson(endpointUrl) ? { response_format: { type: 'json_object' } } : {})
        })
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    apiCallCount++;
    $('#rls-calls-n').text(apiCallCount);
    const data = await response.json();
    // a thinking model may answer in its reasoning field, or put its thinking before the JSON
    const content = modelAnswerText(data).replace(THINK_RE, ' ').trim();
    // the shape is not trusted: JSON inside text, JSON inside a string (sometimes twice)
    const m = content.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').match(/\{[\s\S]*\}/);
    let v = m ? m[0] : content;
    for (let i = 0; i < 3 && typeof v === 'string'; i++) { try { v = JSON.parse(v.trim()); } catch (e) { break; } }
    // the punctuation of a local model: a trailing comma, curly quotes, then the full repair
    if (typeof v === 'string' && m) { try { v = JSON.parse(m[0].replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"')); } catch (e) { try { v = JSON.parse(repairModelJson(m[0]).replace(/,\s*([}\]])/g, '$1')); } catch (e2) { /* not JSON at all */ } } }
    if (!v || typeof v !== 'object') { console.warn('[Living Scene] side model: not JSON —', content.slice(0, 600)); const err = new Error('not json'); err.raw = content; throw err; }
    Object.defineProperty(v, '__raw', { value: content, enumerable: false });
    return v;
    } finally { if (timer) clearTimeout(timer); }
}
