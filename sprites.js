import { getContext, extension_settings } from '../../../extensions.js';
import { characters } from '../../../../script.js';
import { uiState } from './state.js';
import { escapeHtml, pieceText, translit } from './utils.js';
import { aliasNamesOf, chatCardNames } from './cast.js';

export const SPRITE_LABELS = ['admiration', 'amusement', 'anger', 'annoyance', 'approval', 'caring', 'confusion', 'curiosity', 'desire', 'disappointment', 'disapproval', 'disgust', 'embarrassment', 'excitement', 'fear', 'gratitude', 'grief', 'joy', 'love', 'nervousness', 'optimism', 'pride', 'realization', 'relief', 'remorse', 'sadness', 'surprise', 'neutral'];
export function spriteLabels() {
    const custom = Array.isArray(extension_settings.expressions?.custom) ? extension_settings.expressions.custom.map(x => String(x || '').trim().toLowerCase()).filter(Boolean) : [];
    return [...new Set(SPRITE_LABELS.concat(custom))];
}
// the model's feelings, checked: only spoken pieces' numbers, only known labels
export function partsFeel(feel, count) {
    const out = {};
    if (!feel || typeof feel !== 'object' || Array.isArray(feel)) return out;
    const ok = new Set(spriteLabels());
    Object.keys(feel).forEach(k => {
        const i = Number(k), v = String(feel[k] || '').trim().toLowerCase();
        if (Number.isInteger(i) && i >= 0 && i < count && ok.has(v)) out[i] = v;
    });
    return out;
}
export const spriteCache = new Map();   // folder -> Promise<[{label, path}]>
export function spriteList(folder) {
    if (!folder || folder.length > 200) return Promise.resolve([]);
    if (!spriteCache.has(folder)) {
        spriteCache.set(folder, fetch(`/api/sprites/get?name=${encodeURIComponent(folder)}`)
            .then(r => (r.ok ? r.json() : []))
            .then(list => (Array.isArray(list) ? list.filter(x => x && typeof x.path === 'string' && typeof x.label === 'string') : []))
            .catch(() => []));
    }
    return spriteCache.get(folder);
}
// the folders that may hold this person's sprites, best first
export function spriteFolders(name) {
    const n = String(name || '').trim();
    if (!n || /^(the|a|an)\s/i.test(n)) return [];   // "The Cook" is a description, not someone's folder
    const overrides = Array.isArray(extension_settings.expressionOverrides) ? extension_settings.expressionOverrides : [];
    const folderOf = c => { const o = overrides.find(x => x && x.name === String(c.avatar || '').replace(/\.[^/.]+$/, '')); return (o && o.path) || c.name; };
    const cards = chatCardNames().map(nm => characters.find(x => x && x.name === nm)).filter(Boolean);
    const out = [];
    const card = cards.find(c => c.name.toLowerCase() === n.toLowerCase());
    if (card) out.push(folderOf(card));
    // «Марк» may keep his sprites in a folder named Mark, and the other way round
    const cap = x => x.split(/(\s+|-)/).map(w => w ? w[0].toUpperCase() + w.slice(1) : w).join('');
    const names = [];
    aliasNamesOf(n).filter(a => !/[\/\\]/.test(a)).slice(0, 3).forEach(a => {
        names.push(a);
        const tr = translit(a);
        if (tr && tr !== a.toLowerCase()) { names.push(cap(tr)); const alt = tr.replace(/dzh|dz/g, 'j'); if (alt !== tr) names.push(cap(alt)); }
    });
    cards.forEach(c => names.forEach(a => { if (a.toLowerCase() !== c.name.toLowerCase()) out.push(`${folderOf(c)}/${a}`); }));
    if (!card) names.forEach(a => out.push(a));
    return [...new Set(out)].slice(0, 12);
}
export const spritePeople = new Map();   // name -> Promise<[{label, path}]>, for this chat
export async function spritesOf(name) {
    const key = `${getContext().chatId}|${name}`;
    if (!spritePeople.has(key)) spritePeople.set(key, (async () => {
        for (const f of spriteFolders(name)) { const list = await spriteList(f); if (list.length) return list; }
        return [];
    })());
    return spritePeople.get(key);
}
// a feeling told by the words around a line ("…," she laughed / — рявкнул он); nothing clear — none
export const FEEL_WORDS = [
    ['anger', /(ярост|злоб|злост|разозл|рявк|прорычал|взбесил|в бешенств|angr|furious|\brage|snarl|growl|snapped|shout)/i],
    ['amusement', /(смеё|смея|засмея|хохоч|хохот|усмехн|ухмыл|хихик|laugh|chuckl|giggl|grin|smirk)/i],
    ['sadness', /(плач|слёз|слез|всхлип|грустн|печальн|тоскл|\bвздохн|\bsigh|\btear|\bcries|\bcried|\bsob|sorrow|sadly)/i],
    ['fear', /(испуган|испуг|страх|дрожащ|задрожал|побледн|afraid|\bfear|trembl|scared|terrified|pale)/i],
    ['surprise', /(удивлён|удивлен|удивлённо|изумл|ахнул|опешил|surpris|gasp|astonish|wide-eyed)/i],
    ['embarrassment', /(смущ|покраснел|зарумян|потупил|blush|embarrass|flush)/i],
    ['annoyance', /(раздраж|поморщ|закатил глаза|фыркнул|annoy|irritat|rolled (his|her|their) eyes|scoff)/i],
    ['caring', /(нежно|ласково|мягко сказал|tender|gently|softly|kindly)/i],
    ['joy', /(радостн|просиял|сиял|счастлив|beam(ed|ing)|joyful|happily|cheerful)/i],
];
export function guessFeel(text) {
    const x = String(text || '');
    for (const [label, re] of FEEL_WORDS) if (re.test(x)) return label;
    if (/\?["»”]?\s*$/.test(x.trim()) || /\?\s*["»”]/.test(x)) return 'curiosity';
    return '';
}
export function pickSprite(list, feel) {
    if (!list || !list.length) return '';
    const fallback = String(extension_settings.expressions?.fallback_expression || 'joy').toLowerCase();
    // labels compared without case: a file named Joy.png is the joy sprite too
    const is = l => x => String(x.label).toLowerCase() === l;
    const hit = (feel && list.find(is(String(feel).toLowerCase()))) || list.find(is('neutral')) || list.find(is(fallback)) || list[0];
    return hit.path;
}
// the steps of the scene: one per spoken line, with the words around it ("…," he said) on the same step;
// someone's actions with no line are one step, narration is its own
export function sceneSteps(view) {
    const steps = [];
    view.blocks.forEach(b => {
        let cur = null;
        b.items.forEach(it => {
            const piece = pieceText(view.text, it.s, it.e);
            if (!piece.trim()) return;
            // a new spoken line opens a new step, unless this step has no line yet
            if (!cur || (it.say && cur.say)) { cur = { who: b.w, parts: [], say: false, feel: '' }; steps.push(cur); }
            cur.parts.push({ text: piece, say: !!it.say });
            if (it.say) { cur.say = true; cur.feel = view.feel[it.i] || cur.feel; }
        });
    });
    // no feeling from the model (an older split, a model that left it out): read it from the words themselves
    steps.forEach(st0 => { if (st0.say && !st0.feel) st0.feel = guessFeel(st0.parts.map(x => x.text).join(' ')); });
    // a line with no feeling of its own keeps the speaker's last one
    const last = {};
    steps.forEach(st0 => { st0.kind = st0.who === '-' ? 'narr' : (st0.say ? 'say' : 'act'); if (st0.feel) last[st0.who] = st0.feel; else st0.feel = last[st0.who] || ''; });
    return steps;
}
// the stage: the room RPG Map is showing (its picture over the chat), else the chat's own background
// the room picture RPG Map is showing over the chat right now, if it shows one
export function mapShownRoom() {
    try {
        const room = document.getElementById('rpg-room-bg');
        if (!room || getComputedStyle(room).opacity === '0') return '';
        const layers = [...room.querySelectorAll('.rpg-bg-layer')].filter(l => l.style.backgroundImage && l.style.backgroundImage !== 'none');
        const front = layers.find(l => getComputedStyle(l).opacity !== '0') || layers[0];
        return front ? front.style.backgroundImage : '';
    } catch (e) { return ''; }
}
export function sceneBackdrop() {
    try {
        const room = document.getElementById('rpg-room-bg');
        if (room && getComputedStyle(room).opacity !== '0') {
            const layers = [...room.querySelectorAll('.rpg-bg-layer')].filter(l => l.style.backgroundImage && l.style.backgroundImage !== 'none');
            const front = layers.find(l => getComputedStyle(l).opacity !== '0') || layers[0];
            if (front) return front.style.backgroundImage;
        }
        for (const id of ['bg_custom', 'bg1']) {
            const el = document.getElementById(id);
            const img = el ? getComputedStyle(el).backgroundImage : '';
            if (img && img !== 'none') return img;
        }
    } catch (e) { /* the default dusk below */ }
    return '';
}
export function stepHtml(st0, fmt) {
    const f = st0.fmt || fmt || (x => escapeHtml(x));
    return st0.parts.map(x => `<span class="rls-pp ${x.say ? 'say' : 'act'}">${f(x.text)}</span>`).join(' ');
}
/* The stage at step k, worked out from the steps alone, so going back or jumping from the log
   shows exactly who was there then. Whoever has sprites stands in a row in the order they came in
   (five at most: the one silent longest steps out); the speaker comes forward, the rest wait
   dimmed; a sharp feeling makes a little hop, a heavy one a little sink.
   Returns where the speaker stands (% from the left), or null. */
export const STAGE_MAX = 5;
export const HOP_FEELS = new Set(['anger', 'surprise', 'excitement', 'fear', 'amusement', 'joy', 'realization', 'annoyance']);
export const SINK_FEELS = new Set(['sadness', 'grief', 'remorse', 'disappointment', 'embarrassment', 'nervousness']);
export function stageTo(stage, steps, k, sprites, me) {
    const first = new Map(), last = new Map(), feel = new Map();
    for (let j = 0; j <= k && j < steps.length; j++) {
        const w = steps[j].who;
        if (w === '-' || w === me || !(sprites[w] && sprites[w].length)) continue;
        if (!first.has(w)) first.set(w, j);
        last.set(w, j);
        if (steps[j].feel) feel.set(w, steps[j].feel);
    }
    let cast = [...first.keys()];
    if (cast.length > STAGE_MAX) cast = cast.sort((a, b) => last.get(b) - last.get(a)).slice(0, STAGE_MAX);
    cast.sort((a, b) => first.get(a) - first.get(b));
    const cur = steps[k] || {};
    const speaking = cur.who !== '-' && cast.includes(cur.who) ? cur.who : '';
    const n = cast.length;
    // gone: step out
    stage.querySelectorAll('.rls-vn-actor').forEach(el => {
        if (cast.includes(el.dataset.who) || el.classList.contains('gone')) return;
        el.classList.add('gone');
        setTimeout(() => { if (el.classList.contains('gone')) el.remove(); }, 450);
    });
    let at = null;
    cast.forEach((w, idx) => {
        let el = [...stage.querySelectorAll('.rls-vn-actor')].find(x => x.dataset.who === w);
        if (el && el.classList.contains('gone')) { el.remove(); el = null; }
        const isNew = !el;
        if (isNew) {
            el = document.createElement('div');
            el.className = 'rls-vn-actor in';
            el.dataset.who = w;
            el.style.setProperty('--breath-delay', `${(-idx * 1.3).toFixed(1)}s`);
            el.innerHTML = '<img alt="" draggable="false">';
            el.querySelector('img').title = w;
            stage.appendChild(el);
            setTimeout(() => el.classList.remove('in'), 600);
        }
        // a pair stands close, like people talking; the more there are, the wider the row (two: 30% and 70%)
        const span = Math.min(76, 16 * n + 8);
        const x = n === 1 ? 50 : (50 - span / 2) + (span * idx) / (n - 1);
        el.style.left = `${x.toFixed(2)}%`;
        el.style.setProperty('--slot', `${Math.min(46, Math.max(22, 150 / Math.max(n, 1))).toFixed(1)}%`);
        el.style.zIndex = String(w === speaking ? 20 : 10 - Math.round(Math.abs(x - 50) / 10));   // the middle in front, the edges behind
        const img = el.querySelector('img');
        const src = pickSprite(sprites[w], feel.get(w) || '');
        if (img.getAttribute('src') !== src) {
            img.setAttribute('src', src);
            if (!isNew) { img.classList.remove('swap'); void img.offsetWidth; img.classList.add('swap'); }
        }
        const was = el.classList.contains('lit');
        el.classList.toggle('lit', w === speaking);
        if (w === speaking) {
            at = x;
            // the feeling shows in the body for a moment, when it changes or the speaker turns
            const f = feel.get(w) || '';
            if (!isNew && (!was || el.dataset.feel !== f)) {
                const mv = HOP_FEELS.has(f) ? 'hop' : SINK_FEELS.has(f) ? 'sink' : '';
                el.classList.remove('hop', 'sink');
                if (mv) { void el.offsetWidth; el.classList.add(mv); }
            }
            el.dataset.feel = f;
            if (!isNew && !el.classList.contains('hop') && !el.classList.contains('sink')) { el.classList.remove('talk'); void el.offsetWidth; el.classList.add('talk'); }
        }
    });
    return at;
}
export function closeScene() {
    if (!uiState.sceneOpen) return;
    const { el, off, returnTo } = uiState.sceneOpen;
    uiState.sceneOpen = null;
    off();
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
    try { if (returnTo && returnTo.isConnected) returnTo.focus({ preventScroll: true }); } catch (e) { /* nothing to return to */ }
}
