import { getContext, extension_settings } from '../../../extensions.js';
import { characters, name1 } from '../../../../script.js';
import { selected_group, groups } from '../../../group-chats.js';
import { user_avatar } from '../../../personas.js';
import { settings, uiState, sceneState, saveScene, chatPeople, cleanPersonName, diaryNpcs, groupMembers, curGroup, memberAvatar, memberMuted, roomNow } from './state.js';
import { SMALL_WORDS, translit, latinOf, sameSound, nameStem, onlyOne } from './utils.js';
import { t } from './i18n.js';

// «Марк» in the text for the card Mark: the same person in the other alphabet — the cast, not someone new
export function castTwin(name, cands) {
    const cyr = x => /[а-яё]/i.test(x);
    const w = String(name || '').trim();
    return (cands || faceCandidates()).some(c => [c.name].concat(aliasNamesOf(c.name)).some(n => cyr(n) !== cyr(w) && String(n).trim().split(/\s+/).length === w.split(/\s+/).length && sameSound(latinOf(w), latinOf(n))));
}

export function rememberPeople(names, byHand = false) {
    const st = chatPeople();
    const cast = new Set(faceCandidates().map(c => c.name.toLowerCase()));
    let changed = false;
    (names || []).forEach(n => {
        const v = cleanPersonName(n);
        if (!v || v === '-' || v === '?') return;
        const lo = v.toLowerCase();
        if (byHand && st.peopleOff.some(x => x.toLowerCase() === lo)) { st.peopleOff = st.peopleOff.filter(x => x.toLowerCase() !== lo); changed = true; }
        if (cast.has(lo) || castTwin(v) || st.people.some(x => x.toLowerCase() === lo) || st.peopleOff.some(x => x.toLowerCase() === lo)) return;
        st.people.push(v);
        changed = true;
    });
    if (st.people.length > 80) st.people = st.people.slice(-80);
    return changed;
}
// one name becomes another in every split reply of this chat (every swipe), in the list and in the roster notes
export function renamePerson(from, to) {
    const a = cleanPersonName(from), b = cleanPersonName(to);
    if (!a || !b || a === b || b === '-' || b === '?') return 0;
    const chat = getContext().chat || [];
    let n = 0;
    const fix = parts => {
        if (!parts || typeof parts !== 'object') return;
        Object.values(parts).forEach(sv => { if (sv && Array.isArray(sv.w)) sv.w.forEach((w, i) => { if (w === a) { sv.w[i] = b; n++; } }); });
    };
    chat.forEach(m => {
        if (!m) return;
        fix(m.extra && m.extra.rls_parts);
        if (Array.isArray(m.swipe_info)) m.swipe_info.forEach(si => fix(si && si.extra && si.extra.rls_parts));
    });
    const st = chatPeople();
    const lo = b.toLowerCase();
    st.people = st.people.filter(x => x !== a && x.toLowerCase() !== lo);
    if (!faceCandidates().some(c => c.name.toLowerCase() === lo)) st.people.push(b);
    st.peopleOff = st.peopleOff.filter(x => x.toLowerCase() !== lo);
    if (st.meta[a] && !st.meta[b]) st.meta[b] = st.meta[a];
    delete st.meta[a];
    saveScene();
    return n;
}

export function mapIsElsewhere() {
    try {
        const chat = getContext().chat || [];
        let loc = '';
        for (let i = chat.length - 1; i >= 0 && i >= chat.length - 40; i--) { const d = chat[i] && chat[i].extra && chat[i].extra.rpg_info_box; if (d && d.location) { loc = String(d.location); break; } }
        if (!loc.trim()) return false;                       // no Scene Card: the map is all there is
        const r = roomNow();
        if (!r) return false;
        const low = s0 => String(s0 || '').toLowerCase().replace(/ё/g, 'е');
        const card = low(loc), cardLat = translit(card);
        const names = [r.room, r.loc].filter(Boolean).map(low);
        return !names.some(n => n.length >= 3 && (card.includes(n) || cardLat.includes(translit(n))));
    } catch (e) { return false; }
}
export function mapWhere(name) {
    try {
        if (settings.mapPresence === false) return null;
        if (mapIsElsewhere()) return null;
        const map = window.RPG && window.RPG.map;
        if (!map || !map.available || typeof map.whereIs !== 'function' || (map.isEnabled && !map.isEnabled())) return null;
        const w = map.whereIs(name);
        if (!w) return null;
        if (w.kind === 'you') return 'here';
        // placed in a room — the room you are in yourself is "here", any other is away
        if (w.kind === 'room') {
            const me = roomNow();
            if (me && w.room && w.room === me.room && (!w.location || !me.loc || w.location === me.loc)) return 'here';
            return 'away';
        }
        if (w.kind === 'away') return 'away';
        return null;
    } catch (e) { return null; }
}

// is this character considered "in the scene" right now?
export function isPresent(name) {
    const st = sceneState();
    const av = memberAvatar(name);
    if (av) { if (memberMuted(av)) return false; }
    else {
        if (st.present[name] === true) return true;
        if (st.present[name] === false) return false;
    }
    const m = mapWhere(name);
    if (m) return m === 'here';
    // unset → auto mode: present if mentioned or speaking in the recent messages
    if (!settings.autoPresence) return false;
    const chat = getContext().chat || [];
    const tail = chat.slice(-10);
    const low = name.toLowerCase();
    // stem match: the full card name ("Oliver Grant") almost never appears in prose,
    // and Russian declines names (Мира/Миры/Мире) — the old check missed both
    const probes = probesOf(name);
    return tail.some(m => (m.name && m.name.toLowerCase() === low)
        || (m.mes && probes.some(pr => m.mes.toLowerCase().includes(pr))));
}

// everyone who could react: members + custom NPCs (+ diary NPCs), minus the speaker
export function presentCast(excludeName) {
    const st = sceneState();
    const cast = [];
    const seen = new Set();
    const add = (entry, present) => {
        if (entry.name === excludeName || seen.has(entry.name) || !present) return;
        seen.add(entry.name);
        cast.push(entry);
    };

    // characters of the chat: presence as configured — automatic or switched by hand
    groupMembers().forEach(m => add(m, isPresent(m.name)));

    // NPCs you added yourself with "+": in the scene until you switch them off
    st.npcs.forEach(n => add({ name: n.name, avatar: null, isNpc: true }, st.present[n.name] !== false && !(st.present[n.name] === undefined && mapWhere(n.name) === 'away')));

    /* NPCs that live only in the diary are NOT let in by a mention. Being talked
       about is not being in the room: they speak once you let them in — with "+"
       or with the switch in the roster. */
    if (settings.autoNpc) {
        const added = new Set(st.npcs.map(n => n.name));
        diaryNpcs().forEach(n => add({ name: n.name, avatar: null, isNpc: true },
            !added.has(n.name) && (st.present[n.name] === true || (st.present[n.name] === undefined && mapWhere(n.name) === 'here'))));
    }
    return cast;
}

export function aliasNamesOf(name) {
    const st = sceneState();
    const meta = (st.meta && st.meta[name]) || {};
    // the roster's aliases, then the forms learned from the replies themselves ("Alex" for «Алекс»),
    // then RPG Phone's «Also called» for this person, read only
    const learned = Array.isArray(meta.auto) ? meta.auto.map(x => String(x || '').trim()).filter(Boolean) : [];
    const k = String(name || '').trim().toLowerCase();
    const phone = phonePairs().filter(x => x.to.toLowerCase() === k).map(x => x.alias);
    return [...new Set([name].concat(String(meta.aliases || '').split(',').map(x => x.trim()).filter(Boolean), learned, phone))];
}
/* RPG Phone keeps, per card, the people living inside it («Characters inside this card») and the
   other ways a name is written («Also called»: "Алекс, Ал" = the card, "Марк = Mark" =
   someone inside). The scene reads both for the cards of this chat; it never writes them. */
export function chatCardNames() {
    try {
        const ctx = getContext();
        if (selected_group) {
            const g = (groups || []).find(x => x && x.id === selected_group);
            return (g && g.members || []).map(av => characters.find(c => c && c.avatar === av)).filter(Boolean).map(c => c.name);
        }
        return ctx.characterId !== undefined && characters[ctx.characterId] ? [characters[ctx.characterId].name] : [];
    } catch (e) { return []; }
}
export function phonePairs() {
    const ph = extension_settings.rpg_phone;
    if (!ph || !ph.aliases || typeof ph.aliases !== 'object') return [];
    const out = [];
    chatCardNames().forEach(card => {
        String(ph.aliases[card] || '').split(/[,;\n]/).map(x => x.trim()).filter(Boolean).forEach(x => {
            const i = x.indexOf('=');
            if (i < 0) out.push({ alias: x, to: card });
            else { const a = x.slice(0, i).trim(), b = x.slice(i + 1).trim(); if (a && b) out.push({ alias: a, to: b }); }
        });
    });
    return out;
}
export function phoneCast() {
    const ph = extension_settings.rpg_phone;
    const out = [];
    chatCardNames().forEach(card => String(ph && ph.cast && ph.cast[card] || '').split(/[,;\n]/).map(x => x.trim()).filter(Boolean).forEach(n => out.push(n)));
    phonePairs().forEach(x => { if (!chatCardNames().includes(x.to)) out.push(x.to); });
    return [...new Set(out)];
}
export function probesOf(name) {
    const probes = new Set();
    for (const n of aliasNamesOf(name)) {
        const stem = nameStem(n);
        if (stem && stem.length >= 3) probes.add(stem);
        else if (n.length >= 2) probes.add(n.toLowerCase());
    }
    return [...probes];
}

export function probesFor(n) {
    // "The Cook" is found by "Cook", never by "the"
    const pr = probesOf(n).filter(x => !SMALL_WORDS.has(x));
    aliasNamesOf(n).forEach(a0 => { const words = String(a0).trim().split(/\s+/); if (words.length > 1 && SMALL_WORDS.has(words[0].toLowerCase())) { const st0 = nameStem(words[1]); if (st0.length >= 3) pr.push(st0); } });
    // the other words of a full name count too: «Пак Джун» is called Jun, Alexander James Ashford is Ashford
    aliasNamesOf(n).forEach(a0 => String(a0).trim().split(/\s+/).slice(1).forEach(wd => { if (SMALL_WORDS.has(wd.toLowerCase())) return; const st1 = nameStem(wd); if (st1.length >= 4) pr.push(st1); }));
    pr.slice().forEach(x => {
        const tr = translit(x);
        if (!tr || tr === x || tr.length < 3) return;
        pr.push(tr);
        // «Джун» is Jun, «Джон» is Jon, «Кадзуки» is Kazuki: дж and дз are also written j, й also i
        const alt = tr.replace(/dzh|dz/g, 'j').replace(/y(?=[^aeiouy]|$)/g, 'i');
        if (alt !== tr && alt.length >= 3) pr.push(alt);
    });
    return [...new Set(pr)];
}
// portraits and names the scene knows: the chat's cards, the roster's NPCs, the diary's people, the player
export function faceCandidates() {
    // asked for every block of a redraw: the answer is kept for a moment
    const key = `${getContext().chatId}|${selected_group || ''}`;
    if (uiState.candCache && uiState.candCache.key === key && Date.now() - uiState.candCache.at < 400) return uiState.candCache.list;
    const list = buildCandidates();
    uiState.candCache = { key, at: Date.now(), list };
    return list;
}
/* A card from the library only when it is this very person: the whole name, one of their aliases,
   or the whole name in the other alphabet («Луна» / "Luna") — and only one such card. A card's
   subtitle does not count: "Mark (Butler)" and "Mark - the cook" are Mark. A card that merely
   shares a first name ("Sam …" of another story) is somebody else. */
export function libraryCardFace(name) {
    const nm = String(name || '').trim();
    if (!nm) return '';
    const norm = x => String(x || '').trim().toLowerCase().replace(/ё/g, 'е');
    const bare = x => String(x || '').split(/\s[-–—:|]\s|[(\[]/)[0].trim();
    const forms = new Set(aliasNamesOf(nm).map(norm));
    const cyr = x => /[а-яё]/i.test(x);
    const same = characters.filter(x => x && x.avatar && x.name && (forms.has(norm(x.name)) || forms.has(norm(bare(x.name)))
        || (cyr(x.name) !== cyr(nm) && String(x.name).trim().split(/\s+/).length === nm.split(/\s+/).length && sameSound(latinOf(x.name), latinOf(nm)))));
    return same.length === 1 ? `/thumbnail?type=avatar&file=${encodeURIComponent(same[0].avatar)}` : '';
}
export function buildCandidates() {
    const ctx = getContext();
    const out = [], seen = new Set();
    const add = (name, pic, kind) => {
        const n = String(name || '').trim();
        if (!n) return;
        if (seen.has(n.toLowerCase())) {
            // the same person from another source: their picture fills a gap, never replaces one
            const had = out.find(x => x.name.toLowerCase() === n.toLowerCase());
            if (had && !had.pic && pic) had.pic = pic;
            return;
        }
        const cand = { name: n, pic: pic || '', kind, probes: probesFor(n) };
        // the same person written another way ("Mira" in the diary, «Мира» in the roster):
        // one entry, the first name stays; both names have to find each other, so Ann is not Anna
        const twin = kind !== 'user' && out.find(x => x.kind !== 'user' && namesIn(n, [x]).length && namesIn(x.name, [cand]).length);
        if (twin) { if (!twin.pic && pic) twin.pic = pic; seen.add(n.toLowerCase()); return; }
        seen.add(n.toLowerCase());
        out.push(cand);
    };
    try {
        // a card of the same name lends its face — but not to a description like "The Cook", which many cards share
        // (only when one card has that name: two cards called the same are two different stories)
        const thumb = av => `/thumbnail?type=avatar&file=${encodeURIComponent(av)}`;
        const cardPic = nm => { if (/^(the|a|an)\s/i.test(String(nm || '').trim())) return ''; const cs = characters.filter(x => x && x.name === nm && x.avatar); return cs.length === 1 ? thumb(cs[0].avatar) : ''; };
        if (selected_group) {
            const g = (groups || []).find(x => x && x.id === selected_group);
            (g && g.members || []).forEach(av => { const c = characters.find(x => x && x.avatar === av); if (c) add(c.name, thumb(c.avatar), 'card'); });
        } else if (ctx.characterId !== undefined && characters[ctx.characterId]) add(characters[ctx.characterId].name, characters[ctx.characterId].avatar ? thumb(characters[ctx.characterId].avatar) : '', 'card');   // this chat's own card, not another of the same name
        const st = sceneState();
        st.npcs.forEach(n => add(n.name, cardPic(n.name), 'npc'));
        diaryNpcs().forEach(n => add(n.name, (typeof n.portrait === 'string' && n.portrait) || cardPic(n.name), 'npc'));
        phoneCast().forEach(n => add(n, cardPic(n), 'npc'));   // the people inside the card, as RPG Phone lists them
        add(ctx.name1 || name1, user_avatar ? `/thumbnail?type=persona&file=${encodeURIComponent(user_avatar)}` : '', 'user');
        // still no face: a diary portrait or a card of the same person under another written name
        // ("Луна" in the roster, "Luna" in the diary — aliases, Phone's «Also called» and learned forms count)
        const npcs = diaryNpcs().filter(n => typeof n.portrait === 'string' && n.portrait);
        out.forEach(c => {
            if (c.pic || c.kind === 'user') return;
            const d = npcs.find(n => namesIn(n.name, [c]).length);
            if (d) { c.pic = d.portrait; return; }
            const pic = libraryCardFace(c.name);
            if (pic) c.pic = pic;
        });
    } catch (e) { console.warn('[Living Scene] roles: cast', e); }
    return out.filter(c => c.probes.length);
}
// where each name stands in a piece of text: [{ c, at }]
export function namesIn(text, cands) {
    const low = String(text || '').toLowerCase().replace(/ё/g, 'е');
    const hits = [];
    cands.forEach(c => c.probes.forEach(pr => {
        const p = pr.replace(/ё/g, 'е');
        let i = low.indexOf(p);
        while (i !== -1) {
            if (!/[\p{L}\p{N}]/u.test(i > 0 ? low[i - 1] : ' ')) hits.push({ c, at: i });
            i = low.indexOf(p, i + 1);
        }
    }));
    return hits.sort((a, b) => a.at - b.at);
}
