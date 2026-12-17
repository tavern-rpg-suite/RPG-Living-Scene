import { characters } from '../../../../script.js';



// Names/barks come from the AI and downloaded cards — never raw in HTML.
export function escapeHtml(x) {
    return String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
/* What small local models get wrong in a JSON answer, put right before it is read:
   quotes inside a text, line breaks inside a text, // comments, a missing comma.
   Only the punctuation is touched, never the words. (The same helper as in Status Bar and Vendors.) */
export function repairModelJson(src) {
    const t0 = String(src || '');
    let out = '', inS = false, q = '"', isKey = false, k = 0;
    const stack = [];   // the open { and [ around
    const nextSolid = j => { while (j < t0.length && /\s/.test(t0[j])) j++; return j; };
    for (; k < t0.length; k++) {
        const c = t0[k];
        if (inS) {
            if (c === '\\') { if (t0[k + 1] === "'") out += "'"; else out += c + (t0[k + 1] ?? ''); k++; continue; }
            if (c === '"' && q === "'") { out += '\\"'; continue; }                 // 'say "no"' -> "say \"no\""
            if (isKey && (c === ':' || c === '\n')) { inS = false; out += '"' + (c === ':' ? ':' : '\n'); continue; }   // "fatigue: 5  -> "fatigue": 5
            if (c === q) {
                const j = nextSolid(k + 1), d = t0[j];
                // a real closing quote is followed by , : } ] or the end; a quote then a new line then "..." is a missing comma
                const after = d === ',' || d === ':' ? t0[nextSolid(j + 1)] : '';
                const ends = j >= t0.length || '}]'.includes(d)
                    || (d === ',' && (after === undefined || '"\'{[}]/'.includes(after)))           // "...", "next"  — not  "a "ghost", it walks"
                    || (d === ':' && (after === undefined || /["'{\[\d\-tfn]/.test(after)))
                    || (d === '"' && /[\r\n]/.test(t0.slice(k + 1, j)));
                if (ends) { inS = false; out += '"'; }
                else out += q === '"' ? '\\"' : "'";
                continue;
            }
            if (c === '\n') { out += '\\n'; continue; }
            if (c === '\r') continue;
            if (c === '\t') { out += ' '; continue; }
            out += c; continue;
        }
        if (c === '/' && t0[k + 1] === '/') { while (k < t0.length && t0[k] !== '\n') k++; out += '\n'; continue; }
        if (c === '/' && t0[k + 1] === '*') { const e = t0.indexOf('*/', k + 2); k = e < 0 ? t0.length : e + 1; continue; }
        if (c === '"' || c === "'") {
            // "a" "b", } {, ] [, 5 "b" with no comma between them
            const prev = out.replace(/\s+$/, '').slice(-1);
            // a name in an object (not a value, not an item of a list): "fatigue: 5 lost its closing quote
            q = c; isKey = stack[stack.length - 1] === '{' && prev !== ':';
            if (prev && /["}\]\w]/.test(prev) && /\s$/.test(out)) out = out.replace(/\s+$/, '') + ',' + out.match(/\s+$/)[0];   // after a text, an object, a list, a number or true/false/null
            inS = true; out += '"'; continue;
        }
        if (c === '}' || c === ']') stack.pop();
        if (c === '{' || c === '[') {
            stack.push(c);
            const prev = out.replace(/\s+$/, '').slice(-1);
            if (prev && '"}]'.includes(prev)) out = out.replace(/\s+$/, '') + ',' + (out.match(/\s+$/) || [''])[0];
        }
        out += c;
    }
    return out;
}
// the answer of a model: the text, or (a thinking model) its reasoning, or (a completion server) "text"
export function modelAnswerText(data) {
    const c0 = (data && data.choices && data.choices[0]) || {};
    const m = c0.message || {};
    return String(m.content || c0.text || m.reasoning_content || m.reasoning || '').trim();
}

// a picture address from another extension or a card: only the kinds a picture can be
export function safeImg(u) {
    const x = String(u || '').trim();
    if (!x || /^\s*(javascript|vbscript|data:(?!image\/(png|jpe?g|gif|webp|avif|bmp)))/i.test(x)) return '';
    return /^(data:image\/|blob:|https?:\/\/|\/|[\w%.-][\w%. ()'-]*\/)/i.test(x) ? x : '';
}
// tiny safe markdown for bubble text: escape first, then *italic* / **bold**
export function miniMd(x) {
    let out = escapeHtml(x);
    out = out.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>').replace(/\*([^*\n]+)\*/g, '<i>$1</i>');
    return out;
}

// Junk from the model (-1, "null", bare numbers) must never become a bark.
export function cleanBark(x, maxLen = 200) {
    const s = String(x == null ? '' : x).trim().replace(/^["'«]+|["'»]+$/g, '').trim();
    if (s.length < 2 || !/\p{L}/u.test(s)) return null;
    if (/^(null|undefined|n\/?a|none|нет|-?\d+)$/i.test(s)) return null;
    return s.slice(0, maxLen);
}

export function nameStem(name) {
    let w = String(name || '').trim().split(/\s+/)[0] || '';
    if (w.length > 4) w = w.slice(0, w.length - 1);   // shave a letter: declension tolerance
    return w.toLowerCase();
}

/* ============================================================
   A bark that repeats (or closely paraphrases) a line ALREADY in the
   message text is noise — the reader just read it. Luna's "Finally!"
   showing up both in the prose and as her bubble was exactly that.
   ============================================================ */
export function normForEcho(x) {
    return String(x || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim();
}
export function looksLikeEcho(barkText, mesText) {
    const b = normForEcho(barkText);
    const m = normForEcho(mesText);
    if (b.length < 10 || !m) return false;
    if (m.includes(b.slice(0, 60))) return true;          // verbatim (or near-verbatim start)
    const bt = b.split(' ').filter(w => w.length > 2);
    if (bt.length < 4) return false;
    const mset = new Set(m.split(' '));
    const hit = bt.filter(w => mset.has(w)).length;
    return hit / bt.length > 0.8;                         // almost every word is already in the text
}

export const estTokens = x => Math.round(String(x || '').length / 4);
export function textHash(x) {
    let h = 2166136261 >>> 0;
    const v = String(x || '');
    for (let i = 0; i < v.length; i++) { h ^= v.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h.toString(36) + ':' + v.length;
}
export const cardNorm = d => String(d || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

export const pause = (ms) => new Promise(r => setTimeout(r, ms));

export function partsHash(text) { let h = 0; const s0 = String(text || ''); for (let i = 0; i < s0.length; i++) h = (h * 31 + s0.charCodeAt(i)) | 0; return String(h); }
// pieces of the raw text: { s, e, kind: 'say' | 'act' }, in order
// a piece as it is drawn: one cut inside *…* is closed and reopened, so the italics stay italics
export function pieceText(text, s0, e0) {
    let piece = text.slice(s0, e0);
    const paraStart = text.lastIndexOf('\n', s0 - 1) + 1;
    const before = (text.slice(paraStart, s0).match(/(?<!\*)\*(?!\*)/g) || []).length;
    if (before % 2 === 1 && !/^\s*\*/.test(piece)) piece = '*' + piece.replace(/^\s+/, '');
    const inside = (piece.match(/(?<!\*)\*(?!\*)/g) || []).length;
    if (inside % 2 === 1) piece = /\*\s*$/.test(piece) && before % 2 === 0 && !/^\s*\*/.test(text.slice(s0, e0)) ? piece : piece.replace(/\s+$/, '') + '*';
    return piece;
}
/* The model's own thinking left in the reply (<think>…</think>, <thinking>, <reasoning>) is not
   the story: nobody says it and nobody does it. It is blanked out — same length, so every piece
   still points at the right place in the real text — and never cut into pieces. */
export const THINK_RE = /<(think|thinking|reasoning|reflection)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
export function blankThinking(text) {
    return String(text).replace(THINK_RE, m => m.replace(/[^\n]/g, ' '));
}

export const SMALL_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'old', 'young', 'little', 'big', 'his', 'her', 'their', 'my', 'your', 'mr', 'mrs', 'ms', 'miss', 'sir', 'lady', 'lord', 'и', 'в', 'на', 'с', 'у', 'его', 'её', 'ее', 'их', 'мой', 'твой', 'старый', 'старая', 'молодой', 'молодая']);
// "he", "she", "they" may mean anyone; "you" in a reply means the player and nobody else

export function latinOf(name) {
    const T = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
    return String(name || '').toLowerCase().split('').map(ch => T[ch] ?? ch).join('').replace(/w/g, 'u').replace(/[^a-z]/g, '');
}
// close enough to be the same name in two alphabets (only between different alphabets' spellings)
export function sameSound(a, b) {
    if (!a || !b || a.length < 3 || b.length < 3) return false;
    const d = (() => { const m = a.length, n = b.length; let prev = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; } return prev[n]; })();
    return a[0] === b[0] && d / Math.max(a.length, b.length) <= 0.4;
}

export const TR_CYR = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
export const TR_LAT = [['sch', 'щ'], ['sh', 'ш'], ['ch', 'ч'], ['zh', 'ж'], ['ts', 'ц'], ['yu', 'ю'], ['ya', 'я'], ['kh', 'х'], ['a', 'а'], ['b', 'б'], ['c', 'к'], ['d', 'д'], ['e', 'е'], ['f', 'ф'], ['g', 'г'], ['h', 'х'], ['i', 'и'], ['j', 'дж'], ['k', 'к'], ['l', 'л'], ['m', 'м'], ['n', 'н'], ['o', 'о'], ['p', 'п'], ['q', 'к'], ['r', 'р'], ['s', 'с'], ['t', 'т'], ['u', 'у'], ['v', 'в'], ['w', 'в'], ['x', 'кс'], ['y', 'й'], ['z', 'з']];
export function translit(x) {
    const low = String(x || '').toLowerCase();
    if (/[а-яё]/.test(low)) return low.split('').map(ch => TR_CYR[ch] ?? ch).join('');
    let out = '', i = 0;
    while (i < low.length) { const hit = TR_LAT.find(([l]) => low.startsWith(l, i)); if (hit) { out += hit[1]; i += hit[0].length; } else { out += low[i]; i++; } }
    return out;
}
// how a name can be found in the text, in either alphabet

export function onlyOne(hits) {
    const names = [...new Set(hits.map(h => h.c.name))];
    return names.length === 1 ? hits[0].c : null;
}

export let _faceLookup = null;
export function setFaceLookup(fn) { _faceLookup = fn; }
export function avatarHtml(name) {
    const ch = characters.find(c => c.name === name);
    if (ch && ch.avatar) return `<img class="rls-ava" src="/characters/${escapeHtml(ch.avatar)}" draggable="false">`;
    // no card of that name: the same faces as the role blocks — the diary's portraits, Phone's people, the persona
    try { const f = _faceLookup ? _faceLookup(name) : null; if (f && f.pic) return `<img class="rls-ava" src="${escapeHtml(f.pic)}" draggable="false" alt="">`; } catch (e) { /* initials below */ }
    const initials = escapeHtml(String(name).trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase());
    let hue = 0; for (const c of name) hue = (hue * 31 + c.charCodeAt(0)) % 360;
    return `<span class="rls-ava rls-ava-npc" style="background:hsl(${hue},45%,38%)">${initials}</span>`;
}
