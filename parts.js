import { getContext, extension_settings } from '../../../extensions.js';
import { saveChatDebounced, characters, name1 } from '../../../../script.js';
import * as ST from '../../../../script.js';
import { selected_group, groups } from '../../../group-chats.js';
import { settings, uiState, hooks, sceneState, saveScene, saveSettings, chatPeople, cleanPersonName, forgetPerson, diaryNpcs, memberAvatar, memberMuted } from './state.js';
import { blankThinking, escapeHtml, latinOf, nameStem, onlyOne, partsHash, pieceText, safeImg, sameSound, SMALL_WORDS, translit } from './utils.js';
import { t } from './i18n.js';
import { CG_LINE, partsSys } from './prompts.js';
import { apiKey, callAI, isJunk, waitFor } from './api.js';
import { aliasNamesOf, buildCandidates, castTwin, faceCandidates, libraryCardFace, namesIn, phoneCast, probesFor, probesOf, rememberPeople, renamePerson } from './cast.js';
import { partsFeel, pickSprite, spriteLabels, spritesOf } from './sprites.js';
import { soloReply } from './turn.js';

export const PARTS_MAX = 70;

export const ABBR_END = /(?:^|[\s(«"“*_])(?:Mr|Mrs|Ms|Mx|Dr|Prof|St|Sr|Jr|Sgt|Lt|Capt|Col|Gen|Rev|Fr|Mt|vs|etc|e\.g|i\.e|\p{Lu}|г|гг|т|тт|ул|им|проф|св|др|см)\.$/u;
export function splitPieces(mes) {
    const text = String(mes || '').replace(/\r\n?/g, '\n');
    const scan = blankThinking(text);   // what is cut: the text with the thinking blanked out
    const out = [];
    const push = (s0, e0, kind) => {
        while (s0 < e0 && /\s/.test(scan[s0])) s0++;
        while (e0 > s0 && /\s/.test(scan[e0 - 1])) e0--;
        if (e0 > s0) out.push({ s: s0, e: e0, kind });
    };
    // narration: sentence by sentence — inside *…* too (a whole paragraph in italics is several people's
    // sentences); a piece cut inside the italics gets its asterisks back when it is drawn (pieceText)
    const narr = (s0, e0) => {
        const chunk = scan.slice(s0, e0);
        const re = /[^.!?…]+(?:[.!?…]+["»”*]*|$)/g;
        let m, from = -1;
        while ((m = re.exec(chunk)) && m[0]) {
            const ps = s0 + m.index, pe = ps + m[0].length;
            if (from < 0) from = ps;
            // "Mr. Park", "Dr. Grey", "J. R. Smith": a title or an initial ends with a dot but not the sentence
            if (pe < e0 && ABBR_END.test(m[0])) continue;
            push(from, pe, 'act');
            from = -1;
        }
        if (from >= 0) push(from, e0, 'act');
    };
    let at = 0;
    scan.split('\n').forEach(line => {
        const ls = at; at += line.length + 1;
        if (!line.trim()) return;
        // (the whole line may sit in italics or bold: "*— Ready, miss. — he said.*" is still a dash dialogue line)
        if (/^[\s ]*[*_]*[\s ]*[—–]/.test(line) && !/[«"“]/.test(line)) {
            // a dash dialogue line: speech and the author's words take turns, split at " — "
            const re = /[\s ][—–][\s ]/g;
            let last = ls, m, speech = true;
            while ((m = re.exec(line))) { push(last, ls + m.index, speech ? 'say' : 'act'); last = ls + m.index + 1; speech = !speech; }
            push(last, ls + line.length, speech ? 'say' : 'act');
            return;
        }
        const qre = /«[^»\n]*»|"[^"\n]*"|“[^”\n]*”|„[^“”\n]*[“”]/g;
        let last = ls, m;
        while ((m = qre.exec(line))) {
            narr(last, ls + m.index);
            push(ls + m.index, ls + m.index + m[0].length, 'say');
            last = ls + m.index + m[0].length;
        }
        narr(last, ls + line.length);
    });
    // a very long reply: neighbouring narration in one paragraph is asked about together
    while (out.length > PARTS_MAX) {
        let merged = false;
        for (let i = out.length - 2; i >= 0 && out.length > PARTS_MAX; i--) {
            const a0 = out[i], b0 = out[i + 1];
            if (a0.kind === 'act' && b0.kind === 'act' && !text.slice(a0.e, b0.s).includes('\n')) { a0.e = b0.e; out.splice(i + 1, 1); merged = true; }
        }
        if (!merged) break;
    }
    return { text, pieces: out };
}

export function partsUser(messageId, pieces, text, settled = null) {
    const ctx = getContext();
    const st = sceneState();
    const cast = faceCandidates().filter(c => c.kind !== 'user' && !(c.kind === 'card' && isWorldCard(c.name))).map(c => {
        const al = String((st.meta && st.meta[c.name] && st.meta[c.name].aliases) || '').trim();
        return `- ${c.name}${al ? ` (also: ${al})` : ''}`;
    });
    // the earlier replies without the model's thinking in them: it is not the story, and it is tokens
    const prev = (ctx.chat || []).slice(Math.max(0, messageId - 2), messageId)
        .filter(m => m && !m.is_system).map(m => `${m.name}: ${blankThinking(String(m.mes || '')).replace(/\s+/g, ' ').trim().slice(-600)}`).join('\n');
    const lines = pieces.map((p, i) => `[${i}] ${text.slice(p.s, p.e).replace(/\s+/g, ' ').slice(0, 300)}${settled && settled[i] ? `  → ${settled[i]}` : ''}`).join('\n');
    // two short facts instead of more history: who the Scene Card has in the scene, and the labels already given
    const present = presentNowFor(messageId);
    const labelled = labelsBefore(messageId);
    return `CAST:\n${cast.join('\n') || '- (nobody listed)'}\n\n${present.length ? `PRESENT NOW (the scene tracker):\n${present.join(', ')}\n\n` : ''}${labelled.length ? `LABELLED BEFORE (unnamed people of the earlier replies):\n${labelled.join(', ')}\n\n` : ''}EARLIER:\n${prev || '(none)'}\n\nTHE REPLY (written as ${ctx.chat[messageId]?.name || ''}):\n${lines}\n\n{"who":{...}} with every number from 0 to ${pieces.length - 1}.`;
}
// the model's names, checked: someone in the cast, the player, or a name that is really in the text
export function partsClean(who, pieces, text, messageId) {
    const cands = faceCandidates();
    const ctx = getContext();
    const near = (ctx.chat || []).slice(Math.max(0, messageId - 3), messageId).map(m => m.mes || '').join(' ') + ' ' + text;
    const known = new Map();
    return pieces.map((p, i) => {
        let w = String((Array.isArray(who) ? who[i] : '') ?? '').trim().slice(0, 60);
        if (!w || w === '-' || w === '?') return w === '?' ? '?' : '-';
        if (known.has(w.toLowerCase())) return known.get(w.toLowerCase());
        const hit = cands.find(c => c.name.toLowerCase() === w.toLowerCase()) || onlyOne(namesIn(w, cands));
        // a world card ("… Manor & Atelier", «Академия …») is nobody — unless this reply writes its whole name
        if (hit && hit.kind === 'card' && isWorldCard(hit.name) && !text.toLowerCase().includes(hit.name.toLowerCase())) return p.kind === 'say' ? '?' : '-';   // the world's own telling is narration
        let out = hit ? hit.name : '';
        if (!out) {
            // someone new: their name (or the label) must be in the text, so nothing is made up
            const hay = near.toLowerCase().replace(/ё/g, 'е');
            // (articles and little words do not count: "The Cook" is not in the text because "the" is)
            out = w.split(/\s+/).filter(part => !SMALL_WORDS.has(part.toLowerCase())).some(part => { const pr = nameStem(part).replace(/ё/g, 'е'); return pr.length >= 3 && hay.includes(pr); }) ? w : '?';
            // the same stranger as in the replies before ("the young servant girl" then "the servant girl"): one label
            if (out !== '?') out = sameStranger(out, messageId) || out;
            // a label the story already tied to a name ("the teacher" → Mr. Park): the name
            if (out !== '?' && /^(the |a |an )?[\p{Ll}]/u.test(out)) out = labelName(out, messageId, text) || out;
        }
        known.set(w.toLowerCase(), out);
        return out;
    });
}
// who the Scene Card has in the scene at this reply (its own card, else the latest one before it)
export function presentNowFor(messageId) {
    try {
        const chat = getContext().chat || [];
        for (let i = messageId; i >= 0 && i >= messageId - 20; i--) {
            const d = chat[i] && chat[i].extra && chat[i].extra.rpg_info_box;
            if (d && Array.isArray(d.characters)) return [...new Set(d.characters.map(c => String((c && c.name) || '').trim()).filter(Boolean))].slice(0, 12);
            if (d) return [];
        }
    } catch (e) { /* no Scene Card */ }
    return [];
}
// the labels unnamed people got in the replies before (cast names excluded), newest first
export function labelsBefore(messageId) {
    const out = [];
    try {
        const chat = getContext().chat || [];
        const cast = new Set(faceCandidates().map(c => c.name.toLowerCase()));
        for (let i = messageId - 1; i >= 0 && i >= messageId - 12 && out.length < 8; i--) {
            const parts = chat[i] && chat[i].extra && chat[i].extra.rls_parts;
            const saved = parts && typeof parts === 'object' ? parts[chat[i].swipe_id ?? 0] : null;
            (saved && Array.isArray(saved.w) ? saved.w : []).forEach(w => { const x = String(w || '').trim(); if (x && x !== '-' && x !== '?' && !cast.has(x.toLowerCase()) && !out.includes(x) && out.length < 8) out.push(x); });
        }
    } catch (e) { /* none */ }
    return out;
}
/* An unnamed person the model labelled in an earlier reply keeps that label: the model sees one
   reply at a time and calls the same girl "the young servant girl", then "the servant girl" — two
   colours, two faces. Labels whose words (without "the", "young"…) are the same, or one inside
   the other, are one person; the earlier label stays. */
export function labelWords(label) {
    return String(label || '').toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}\p{N}]+/u).filter(w => w && !SMALL_WORDS.has(w)).map(w => nameStem(w));
}
export function sameStranger(label, messageId) {
    try {
        const mine = labelWords(label);
        if (!mine.length) return null;
        const chat = getContext().chat || [];
        const cast = new Set(faceCandidates().map(c => c.name.toLowerCase()));
        for (let i = messageId - 1; i >= 0 && i >= messageId - 12; i--) {
            const parts = chat[i] && chat[i].extra && chat[i].extra.rls_parts;
            if (!parts || typeof parts !== 'object') continue;
            const saved = parts[chat[i].swipe_id ?? 0];
            const seen = [...new Set((saved && Array.isArray(saved.w) ? saved.w : []).filter(x => x && x !== '-' && x !== '?' && !cast.has(String(x).toLowerCase())))];
            for (const old of seen) {
                if (old.toLowerCase() === label.toLowerCase()) return old;
                const theirs = labelWords(old);
                if (!theirs.length) continue;
                const inside = (a0, b0) => a0.every(w => b0.includes(w));
                if (inside(mine, theirs) || inside(theirs, mine)) return old;
            }
        }
    } catch (e) { /* keep the label as it is */ }
    return null;
}
/* how a cast member is written in the replies, as the model reported it: kept as quiet aliases
   (scene meta "auto"), but only forms that are really in the reply, a few per person */
/* A card named like a place, a school, a company or a service ("The Nocturne Manor & Atelier (N.M.A.) -
   Fantasy Butler Service", «Академия Красный Завет») is the world the story happens in, not someone in
   it. It is not offered to the model as a person, and a piece the model gives it anyway is left open. */
export const WORLD_EN = /\b(manor|academy|academia|atelier|service|services|school|college|university|institute|hall|castle|palace|tower|towers|estate|mansion|company|corporation|agency|guild|club|hotel|inn|tavern|cafe|café|kingdom|empire|realm|world|city|town|village|island|station|hospital|clinic|prison|asylum|orphanage|church|temple|monastery|order|society|household|family|rpg|simulator|scenario|adventure|chronicles?)\b/i;
export const WORLD_RU = /(?<![\p{L}])(академи[яиюей]|школ[аыеуой]|колледж[аеу]?|университет[аеу]?|институт[аеу]?|особняк[аеу]?|поместь[еяю]|замок|замка|замке|дворец|дворца|дворце|башн[яиею]|компани[яию]|агентств[оае]|гильди[яию]|клуб[ае]?|отел[ьяе]|гостиниц[аые]|таверн[аые]|трактир[ае]?|кафе|королевств[оае]|импери[яию]|мир|мире|город[ае]?|деревн[яие]|остров[ае]?|станци[яи]|больниц[аые]|клиник[аие]|тюрьм[аые]|приют[ае]?|храм[ае]?|монастыр[ьяе]|орден[ае]?|обществ[оае]|семейств[оае]|сценари[йя]|приключени[ея]|хроник[аи])(?![\p{L}])/iu;
export function isWorldCard(name) {
    const n = String(name || '').trim();
    if (!n) return false;
    // the name itself, without its subtitle: "Sam (Yandere)" and "Sam - your neighbour" are still Sam
    const main = n.split(/\s[-–—:|]\s|[(\[]/)[0].trim();
    if (/&/.test(main)) return true;                                   // "Manor & Atelier": two things, not a person
    // "Ren the Hotel Manager" is a person: a word for someone in the name keeps it a person
    if (main.toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}-]+/u).some(w => PERSON_NOUNS.has(w) || /^(manager|owner|keeper|master|mistress|headmaster|director|principal|maid|butler|управляющ\p{L}*|хозя\p{L}*|директор\p{L}*)$/u.test(w))) return false;
    if (WORLD_EN.test(main) || WORLD_RU.test(main)) return true;
    const words = main.split(/\s+/).filter(w => !SMALL_WORDS.has(w.toLowerCase()));
    return words.length >= 4;                                          // a title, not a name
}
/* A card that is a world, not a person ("Академия Красный Завет", a narrator card): its name is
   never written in the story, and a small model hands it every piece of the reply, then reports
   the real speaker as "how the card is written" — forms: { "Академия…": ["the student", "Ilya"] }.
   When the card's name stands nowhere in this reply or the messages before it, the pieces given
   to it go to the person the model named for it (a name that is really in the reply, not a label
   like "the student"), and that name is not learned as the card's alias. */
export function worldCardFix(raw, forms, text, messageId) {
    try {
        if (!forms || typeof forms !== 'object' || Array.isArray(forms)) return forms;
        const ctx = getContext();
        const cards = faceCandidates().filter(c => c.kind === 'card');
        const around = (ctx.chat || []).slice(Math.max(0, messageId - 10), messageId).map(m => (m && m.mes) || '').join(' ') + ' ' + text;
        const low = String(text || '').toLowerCase();
        const me = String(ctx.name1 || name1 || '').toLowerCase();
        const out = Object.assign({}, forms);
        Object.keys(forms).forEach(key => {
            const c = cards.find(x => x.name.toLowerCase() === String(key).trim().toLowerCase());
            if (!c || !raw.some(w => String(w || '').trim().toLowerCase() === c.name.toLowerCase())) return;
            if (namesIn(around, [c]).length) return;                   // the card's name is in the story: a person after all
            const list = (Array.isArray(forms[key]) ? forms[key] : [forms[key]]).map(x => String(x || '').trim());
            const person = list.find(f => {
                const first = f.split(/\s+/)[0] || '';
                return first.length >= 2 && /^\p{Lu}/u.test(first) && !SMALL_WORDS.has(first.toLowerCase()) && !PERSON_WORDS.test(first) && !YOU_WORDS.test(first)
                    && first.toLowerCase() !== me && new RegExp(`(?<![\\p{L}])${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'iu').test(low);
            });
            // a world card has no name of its own to fall back on: the model's label for the person
            // ("the student", «камердинер»), when the reply really says it, is better than the card
            const label = !person && isWorldCard(c.name) ? list.find(f => {
                const word = (f.toLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(x => !SMALL_WORDS.has(x)).pop() || '');
                return f.length >= 3 && f.length <= 40 && word.length >= 3 && low.replace(/ё/g, 'е').includes(nameStem(word));
            }) : null;
            if (label) {
                for (let i = 0; i < raw.length; i++) if (String(raw[i] || '').trim().toLowerCase() === c.name.toLowerCase()) raw[i] = label;
                delete out[key];
                console.log(`[Living Scene] roles: "${c.name}" is a place, not a person — its pieces go to "${label}", as the model called them`);
                return;
            }
            if (!person) return;
            for (let i = 0; i < raw.length; i++) if (String(raw[i] || '').trim().toLowerCase() === c.name.toLowerCase()) raw[i] = person;
            delete out[key];
            console.log(`[Living Scene] roles: "${c.name}" is never named in the story — its pieces go to ${person}, as the model named them`);
        });
        return out;
    } catch (e) { return forms; }
}
export function learnForms(forms, text) {
    if (!forms || typeof forms !== 'object' || Array.isArray(forms)) return;
    const cands = faceCandidates();
    const st = sceneState();
    const low = String(text || '').toLowerCase();
    let changed = false;
    Object.keys(forms).forEach(key => {
        const c = cands.find(x => x.name.toLowerCase() === String(key).trim().toLowerCase());
        if (!c || c.kind === 'user') return;
        const list = (Array.isArray(forms[key]) ? forms[key] : [forms[key]]).map(x => String(x || '').trim()).filter(x => x.length >= 3 && x.length <= 40);
        list.forEach(f => {
            const first = f.split(/\s+/)[0];
            if (!first || first.length < 3 || !low.includes(first.toLowerCase())) return;   // only what is really written there
            if (aliasNamesOf(c.name).some(a => a.toLowerCase() === f.toLowerCase())) return;
            const meta = st.meta[c.name] || (st.meta[c.name] = {});
            meta.auto = (Array.isArray(meta.auto) ? meta.auto : []).concat(f).slice(-6);
            changed = true;
        });
    });
    if (changed) { uiState.candCache = null; saveScene(); }
}

export const SCENE_STARTS = new Set(['it', 'there', 'this', 'that', 'then', 'suddenly', 'somewhere', 'outside', 'inside', 'behind', 'above', 'below', 'nearby', 'silence', 'вдруг', 'где-то', 'снаружи', 'внутри', 'там', 'тут', 'это', 'затем', 'потом', 'за', 'под', 'над', 'тишина', 'издалека', 'снова']);
export const PERSON_WORDS = /(?<![\p{L}])(he|she|him|her|his|hers|they|them|their|i|me|my|we|us|our|он|она|его|её|ее|ему|ей|им|ими|они|их|я|мне|меня|мой|моя|мы|нас)(?![\p{L}])/iu;
export const YOU_WORDS = /(?<![\p{L}])(you|your|yours|ты|тебя|тебе|тобой|твой|твоя|твоё|вы|вас|вам|ваш)(?![\p{L}])/iu;
/* ---- reading the reply by its own signs (no model) ----
   Each piece gets a name and how sure that is, or nothing. Sure means the text says it:
   - a sentence that opens with someone's name ("Sam's eyes widen…", "Алекс даже не поднял…");
   - "you…" / «вы…» opening it: the player;
   - "he/she…" opening it: the person last named in this or the paragraph before, if that person
     has not been called the other "he/she" in this reply;
   - a line with its tag in the same paragraph ("…," he murmurs / «…», — сказал он), or an action
     beat right before it ("Sam folded his arms. 'Fine.'"); lines one after another in a paragraph;
   - only one character of the chat in the scene and nobody else named: every line is theirs;
   - a sentence about a thing or a place with no person in it: narration.
   Anything else is left for the model. */
export const PRON_M = /^(he|him|his|он|его|ему|им)$/i, PRON_F = /^(she|her|hers|она|её|ее|ей)$/i;
// words for "somebody" that say nothing about who: never made into a label by rule
export const VAGUE_PEOPLE = new Set(['figure', 'voice', 'someone', 'somebody', 'crowd', 'people', 'men', 'women', 'shape', 'silhouette', 'фигура', 'голос', 'кто-то', 'толпа', 'люди', 'силуэт']);
// people a sentence can open with when nobody is named ("A maid…", «Незнакомец…»): never narration by rule
export const PERSON_NOUNS = new Set(('man woman girl boy child kid maid servant guard figure stranger lady gentleman butler valet footman soldier knight priest doctor nurse '
    + 'waiter waitress merchant driver coachman voice someone somebody crowd people men women officer clerk student master mistress king queen prince princess '
    + 'lord duke duchess count countess captain sailor maiden youth elder hunter thief assassin mage wizard witch healer cook housekeeper governess nanny boss '
    + 'teacher professor instructor tutor pupil classmate janitor librarian curator director headmaster headmistress principal guardsman bartender innkeeper '
    + 'учитель учительница преподаватель профессор ученик ученица студентка директор библиотекарь смотритель смотрительница уборщик бармен трактирщик '
    + 'мужчина женщина девушка парень служанка слуга стражник стража фигура незнакомец незнакомка ребенок дама господин госпожа дворецкий камердинер лакей '
    + 'солдат рыцарь священник доктор врач медсестра официант официантка торговец кучер голос кто-то толпа люди офицер студент хозяин хозяйка король королева '
    + 'принц принцесса горничная мальчик девочка старик старуха юноша капитан матрос охотник вор маг ведьма лекарь повар экономка гувернантка няня').split(' '));
/* "The teacher's mug clinks…" / "A maid curtsied…" / «Незнакомец шагнул…»: the label "the teacher",
   "the maid", «незнакомец» — unless a character of the chat is called that (their name or aliases). */
export function strangerAtStart(raw, cands) {
    const orig = String(raw || '').replace(/^[\s*_"«“„—–-]+/, '').split(/[^\p{L}'’-]+/u).filter(Boolean).slice(0, 5);
    const words = orig.map(w => w.toLowerCase().replace(/ё/g, 'е')).slice(0, 4);
    if (!words.length) return null;
    const art = /^(the|a|an)$/.test(words[0]);
    const from = art ? 1 : 0;
    for (let k = from; k < Math.min(words.length, from + 3); k++) {
        const w = words[k].replace(/['’]s$/, '');
        const isP = x => PERSON_NOUNS.has(x) && !VAGUE_PEOPLE.has(x);
        const base = isP(w) ? w : isP(w.replace(/s$/, '')) ? w.replace(/s$/, '') : null;
        if (!base && (VAGUE_PEOPLE.has(w) || VAGUE_PEOPLE.has(w.replace(/s$/, '')))) return null;   // "A figure…" — who it is comes later
        if (!base) { if (!art) return null; continue; }   // Russian: the person word comes first; English: adjectives may stand before it
        if (cands.some(c => aliasNamesOf(c.name).some(a => String(a).toLowerCase().replace(/ё/g, 'е').split(/\s+/).includes(base)))) return null;
        if (orig[k + 1] && /^\p{Lu}/u.test(orig[k + 1])) return null;     // "Teacher Park…", «Профессор Грей…»: a name follows — not a stranger
        return art ? `the ${base}` : base;
    }
    return null;
}
/* "The teacher" of this reply is the "Mr. Park, the computer science teacher" of the one before:
   a label is given the name the story tied it to — "Name, the … teacher", "the teacher, Name",
   "teacher Name", «Илья, учитель информатики», «учитель Пак» — in the narration of this reply or the
   six before it (never inside spoken lines, where people are only addressed). */
export const NAME_RE = String.raw`((?:(?:Mr|Mrs|Ms|Miss|Dr|Prof|Professor|Sir|Lady|Lord|Master|Madam|Madame|Mister)\.?\s+)?\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+)?)`;
export function labelName(label, messageId, text) {
    try {
        const base = String(label || '').toLowerCase().split(/\s+/).pop();
        if (!base || base.length < 3) return null;
        const ctx = getContext();
        const me = String(ctx.name1 || name1 || '').toLowerCase();
        const noQuotes = x => blankThinking(String(x || '')).replace(/["“«„][^"”»\n]*["”»]/g, m => ' '.repeat(m.length)).replace(/(^|\n)\s*[—–][^\n]*/g, m => ' '.repeat(m.length));
        const stem = /[а-яё]/i.test(base) ? nameStem(base).replace(/ё/g, 'е') : base;
        const noun = /[а-яё]/i.test(base) ? `${stem}\\p{L}*` : `${base}s?`;
        const pats = [
            new RegExp(`${NAME_RE},\\s+(?:(?:the|a|an|his|her|their|our)\\s+)?(?:[\\p{L}-]+\\s+){0,3}${noun}(?![\\p{L}])`, 'gu'),
            new RegExp(`(?<![\\p{L}])(?:the\\s+)?(?:[\\p{L}-]+\\s+){0,2}${noun},\\s+${NAME_RE}`, 'giu'),
            new RegExp(`(?<![\\p{L}])${noun}\\s+${NAME_RE}`, 'giu'),
        ];
        const ok = n => {
            const first = n.replace(/^(?:Mr|Mrs|Ms|Miss|Dr|Prof|Professor|Sir|Lady|Lord|Master|Madam|Madame|Mister)\.?\s+/, '').split(/\s+/)[0].toLowerCase().replace(/ё/g, 'е');
            return first.length >= 2 && !SMALL_WORDS.has(first) && !OPENER_WORDS.has(first) && !SCENE_STARTS.has(first) && !PRON_M.test(first) && !PRON_F.test(first) && !YOU_WORDS.test(first) && first !== me && !(me && n.toLowerCase().includes(me));
        };
        const chat = ctx.chat || [];
        const texts = [text].concat(chat.slice(Math.max(0, messageId - 6), messageId).reverse().filter(m => m && !m.is_system).map(m => m.mes));
        for (const tx of texts) {
            const hay = noQuotes(tx);
            for (const re of pats) {
                re.lastIndex = 0;
                let m;
                while ((m = re.exec(hay))) {
                    // in the second and third shapes the name may be followed by a small word picked up by the
                    // case-blind match ("teacher Han and"): keep only the capitalised words
                    const n = String(m[1]).split(/\s+/).filter((w, i) => i === 0 || /^\p{Lu}/u.test(w)).join(' ');
                    if (/^\p{Lu}/u.test(n) && ok(n)) return n;
                }
            }
        }
    } catch (e) { /* no name for it */ }
    return null;
}
/* People the story names who are in no list (Felix, Ilya): a capitalised word that opens a sentence
   with a verb after it and comes back at least twice in the reply or the two before it, or that the
   Scene Card lists as present. Used only by the text's own reading below. */
// a name in Latin letters, the way it sounds: «Алиса» → "alisa", "Alice" → "alice"

export const OPENER_WORDS = new Set(('not never nothing nobody none instead yet still again once twice finally almost already always perhaps maybe probably surely really well okay ok oh ah hmm uh um good fine right sorry thanks please funny strange lost silence however meanwhile somewhere someone something everyone everything anyone anything another other each every both all most some many few one two three first last next later soon too also either neither whatever whoever outside inside across around between beyond under over through toward towards against along beside besides despite until unless though although because since whether once '
    + 'не нет ни ничего никто ничто вместо всё все весь вся снова опять наконец почти уже всегда наверное конечно ладно хорошо спасибо пожалуйста странно тишина однако кто-то что-то кто-нибудь где-то никогда каждый другой один одна два три сначала потом позже скоро тоже также или хотя потому пока сквозь через между над под вокруг рядом против').split(/\s+/));
export function namesFromText(text, messageId, cands) {
    try {
        const ctx = getContext();
        const around = blankThinking(((ctx.chat || []).slice(Math.max(0, messageId - 2), messageId).map(m => (m && m.mes) || '').join('\n\n')) + '\n\n' + text);   // (each reply its own paragraphs)
        const known = cands.flatMap(c => c.probes);
        // a cast member written in another alphabet («Алекс» for Alex) is someone we know, not a new person
        const cyr = x => /[а-яё]/i.test(x);
        const castFirst = cands.flatMap(c => [c.name].concat(aliasNamesOf(c.name))).map(n => String(n).split(/\s+/)[0]);
        const isKnown = w => known.some(pr => w.toLowerCase().replace(/ё/g, 'е').startsWith(pr.slice(0, Math.max(3, pr.length - 1))))
            || castFirst.some(n => cyr(n) !== cyr(w) && sameSound(latinOf(w), latinOf(n)));
        const count = new Map(), personLike = new Set();
        const re = /(?:^|[.!?…]\s+|\n\s*|[*_]\s*|["«“]\s*)(\p{Lu}[\p{Ll}'’]{2,})(?:['’]s)?\s+\p{Ll}/gu;
        let m;
        while ((m = re.exec(around))) {
            const w = m[1];
            const low = w.toLowerCase().replace(/ё/g, 'е');
            if (SMALL_WORDS.has(low) || SCENE_STARTS.has(low) || PRON_M.test(low) || PRON_F.test(low) || PERSON_NOUNS.has(low) || /^(i|you|your|we|they|this|that|these|those|there|here|what|when|where|why|how|yes|no|but|and|then|still|even|just|only|now|so|if|as|for|with|without|after|before|while|maybe|perhaps|вы|ты|мы|они|это|эта|этот|когда|где|как|что|почему|да|нет|но|и|а|вдруг|похоже|кажется|может|только|даже|теперь|потом|затем|здесь|там|тут|если|пока|уже|еще|ещё|время|время)$/.test(low)) continue;
            if (isKnown(w)) continue;
            // a word that opens sentences but is not a name ("Not yet.", "Instead, he…", «Тихо стало»):
            // the list below, an English adverb in -ly, or the same word written small somewhere around
            if (OPENER_WORDS.has(low) || /^\p{L}{3,}ly$/u.test(low) || new RegExp(`(?<![\\p{L}])${low}(?![\\p{L}])`, 'u').test(around)) continue;
            count.set(w, (count.get(w) || 0) + 1);
            // a person, not the rain: the rest of the paragraph says "he"/"she" or has a spoken line in it
            const rest = around.slice(m.index + m[0].length, (around.indexOf('\n\n', m.index + m[0].length) + 1 || around.length + 1) - 1);
            if (/(?<![\p{L}])(he|she|his|her|him|он|она|его|её|ее|ему|ей|им)(?![\p{L}])/iu.test(rest) || /["«“”]|(^|\n)\s*[—–]/.test(rest)) personLike.add(w);
        }
        const present = new Set(presentNowFor(messageId).map(x => String(x).toLowerCase()));
        // twice opening a sentence, or once opening one and once more anywhere ("Felix turned…" … "Felix, stop")
        const anywhere = w => (around.match(new RegExp(`(?<![\\p{L}])${w}(?![\\p{L}])`, 'gu')) || []).length;
        const found = [...count.entries()].filter(([w, n]) => present.has(w.toLowerCase()) || ((n >= 2 || anywhere(w) >= 2) && personLike.has(w))).map(([w]) => w);
        // someone the story introduces: "It is Mr. Park, the computer science teacher", «Это был Илья, староста»,
        // "Ilya, the student…" — a name next to a word for a person is a person, even said once
        const intro = new RegExp(`${NAME_RE},\\s+(?:(?:the|a|an|his|her|their|our)\\s+)?(?:[\\p{L}-]+\\s+){0,3}([\\p{L}-]+)`, 'gu');
        const plain = around.replace(/["“«„][^"”»\n]*["”»]/g, m => ' '.repeat(m.length));
        let k;
        while ((k = intro.exec(plain))) {
            const n = k[1], noun = k[2].toLowerCase().replace(/ё/g, 'е');
            const isPerson = PERSON_NOUNS.has(noun) || PERSON_NOUNS.has(noun.replace(/(s|es|ы|и|а|у|ом|ой|ей)$/, ''));
            const first = n.replace(/^(?:Mr|Mrs|Ms|Miss|Dr|Prof|Professor|Sir|Lady|Lord|Master|Madam|Madame|Mister)\.?\s+/, '').split(/\s+/)[0];
            const low = first.toLowerCase().replace(/ё/g, 'е');
            if (!isPerson || OPENER_WORDS.has(low) || SMALL_WORDS.has(low) || SCENE_STARTS.has(low) || isKnown(first) || found.includes(n)) continue;
            found.push(n);
        }
        return found.map(w => ({ name: w, pic: '', kind: 'text', probes: probesFor(w) }));
    } catch (e) { return []; }
}
export function localWho(pieces, text, messageId) {
    try {
        const ctx = getContext();
        const me = String(ctx.name1 || name1 || '');
        const cands0 = faceCandidates().filter(c => !(c.kind === 'card' && isWorldCard(c.name)));
        const fromText = namesFromText(text, messageId, cands0);
        // the people this chat already met (a proper name, not a label like "the valet"): known by name
        const met = chatPeople().people.filter(n => /^\p{Lu}/u.test(n) && !castTwin(n, cands0) && !cands0.concat(fromText).some(c => c.name.toLowerCase() === n.toLowerCase()))
            // (only as written: «Марк» remembered from one reply does not claim "Mark" of another)
            .map(n => ({ name: n, pic: '', kind: 'text', probes: probesFor(n).filter(pr => /[а-яё]/i.test(pr) === /[а-яё]/i.test(n)) })).filter(c => c.probes.length);
        const cands = cands0.concat(fromText, met);
        const cast = cands.filter(c => c.kind !== 'user');
        const strip = x => String(x || '').replace(/^[\s*_"«“„—–-]+/, '');
        const para = pc => (text.slice(0, pc.s).match(/\n\s*\n/g) || []).length;
        const out = pieces.map(() => null);
        const gender = {};                 // name -> 'm' | 'f', as this reply calls them
        let lastName = null, lastPara = -1;
        const firstWord = x => (strip(x).match(/^[\p{L}'’-]+/u) || [''])[0];
        const nameAtStart = x => { const h = namesIn(strip(x).slice(0, 40), cands).find(z => z.at === 0); return h ? h.c.name : null; };
        // capitalised words inside sentences that are nobody we know: someone else may be speaking
        const strangers = (() => {
            const known = cands.flatMap(c => c.probes);
            const found = [];
            const re = /(?<![.!?…"«“—–]\s)(?<!^)(?<=\s)(\p{Lu}[\p{Ll}]{2,})/gmu;   // a dash line's first word opens a sentence too
            const body = blankThinking(text);
            let m;
            while ((m = re.exec(body))) {
                const w = m[1].toLowerCase();
                if (SMALL_WORDS.has(w) || SCENE_STARTS.has(w) || PRON_M.test(w) || PRON_F.test(w) || /^(i|you|your|вы|ты)$/.test(w)) continue;
                if (known.some(pr => w.startsWith(pr.slice(0, Math.max(3, pr.length - 1))))) continue;
                found.push(m[1]);
            }
            return found;
        })();
        // actions first
        pieces.forEach((pc, i) => {
            if (pc.kind === 'say') return;
            const raw = text.slice(pc.s, pc.e);
            const pp = para(pc);
            const nm = nameAtStart(raw);
            const fw = firstWord(raw).toLowerCase();
            if (nm) { out[i] = { w: nm, c: 0.95 }; lastName = nm; lastPara = pp; return; }
            // "It is Mr. Park, the teacher…", «Это был Илья…»: the one just revealed — and the "A figure steps
            // inside" right before it in the same paragraph was them too
            const reveal = strip(raw).match(/^(?:it|this|that)\s+(?:is|was)\s+|^это\s+(?:был[аио]?\s+)?/i);
            const rn = reveal ? nameAtStart(strip(raw).slice(reveal[0].length)) : null;
            if (rn) {
                out[i] = { w: rn, c: 0.9 }; lastName = rn; lastPara = pp;
                const pv = pieces[i - 1];
                if (pv && pv.kind !== 'say' && para(pv) === pp && (!out[i - 1] || out[i - 1].c < 0.85)) {
                    const lw = strip(text.slice(pv.s, pv.e)).toLowerCase().split(/[^\p{L}-]+/u).slice(0, 3);
                    if (lw.some(w => VAGUE_PEOPLE.has(w))) out[i - 1] = { w: rn, c: 0.85 };
                }
                return;
            }
            if (YOU_WORDS.test(fw) && fw === (fw.match(YOU_WORDS) || [''])[0].toLowerCase()) { out[i] = { w: me, c: 0.9 }; return; }
            // someone the text calls by what they are ("The teacher's mug…", «Учитель отставил…»): that person,
            // under the text's own word — not a character of the chat the model might pin it on
            const lab = strangerAtStart(raw, cands);
            const who = lab ? (labelName(lab, messageId, text) || lab) : null;
            if (who) { out[i] = { w: who, c: 0.85 }; lastName = who; lastPara = pp; return; }
            const fw2 = (strip(raw).match(/^[\p{L}'’-]+,\s+([\p{L}'’-]+)/u) || [])[1] || '';
            const pw = PRON_M.test(fw) || PRON_F.test(fw) ? fw : fw2.toLowerCase();
            const g = /^(he|she|он|она)$/i.test(pw) || PRON_M.test(fw) || PRON_F.test(fw) ? (PRON_M.test(pw) ? 'm' : PRON_F.test(pw) ? 'f' : null) : null;
            if (g && lastName && pp - lastPara <= 1 && (!gender[lastName] || gender[lastName] === g)) {
                gender[lastName] = g;
                out[i] = { w: lastName, c: 0.85 }; lastPara = pp; return;
            }
            const body = strip(raw);
            // "The squeak of his polished shoes…": no name, no "you", and only his (or only her) — the man (or
            // the woman) just named, when this reply has already called them so
            if (lastName && pp - lastPara <= 1 && !namesIn(body, cands).length && !YOU_WORDS.test(body) && !SCENE_STARTS.has(fw)) {
                const pr = (body.match(/(?<![\p{L}])(he|him|his|she|her|hers|they|them|their|i|me|my|we|us|our|он|его|ему|им|она|её|ее|ей|они|их|я|мы)(?![\p{L}])/giu) || []).map(x => x.toLowerCase());
                const gs = new Set(pr.map(x => PRON_M.test(x) ? 'm' : PRON_F.test(x) ? 'f' : 'x'));
                if (gs.size === 1 && !gs.has('x') && gender[lastName] === [...gs][0]) { out[i] = { w: lastName, c: 0.85 }; lastPara = pp; return; }
            }
            // a thing or a place doing something, with nobody in it: narration. "The rain taps…" yes;
            // "A maid curtsied…" no — a person noun near the start leaves it to the model
            const lead = body.toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}-]+/u).slice(0, 4);
            const someone = lead.some(w => PERSON_NOUNS.has(w) || PERSON_NOUNS.has(w.replace(/(s|es|ы|и|а|у|ом|ой|ей)$/, '')));
            if (!someone && !PERSON_WORDS.test(body) && !YOU_WORDS.test(body) && !namesIn(body, cands).length) {
                if (SCENE_STARTS.has(fw)) { out[i] = { w: '-', c: 0.85 }; return; }
                if (SMALL_WORDS.has(fw)) { out[i] = { w: '-', c: 0.8 }; return; }
            }
            // "Behind him, the lights hum": a place word first, and the person only as an object — still the room
            if (!someone && SCENE_STARTS.has(fw) && !YOU_WORDS.test(body) && !namesIn(body, cands).length && !/(?<![\p{L}])(he|she|they|i|we|он|она|они|я|мы)(?![\p{L}])/iu.test(body)) { out[i] = { w: '-', c: 0.85 }; return; }
            // a short fragment right after someone's action in the same paragraph ("He doesn't ask. Not yet."): still them
            const prevA = pieces[i - 1];
            if (prevA && prevA.kind !== 'say' && para(prevA) === pp && out[i - 1] && out[i - 1].w !== '-' && body.split(/\s+/).filter(Boolean).length <= 3 && !namesIn(body, cands).length && !PERSON_WORDS.test(body) && !YOU_WORDS.test(body)) { out[i] = { w: out[i - 1].w, c: 0.85 }; return; }
        });
        // then the lines
        const voices = new Set();
        const meBeat = new Set();
        pieces.forEach((pc, i) => {
            if (pc.kind !== 'say') return;
            const pp = para(pc);
            const next = pieces[i + 1], prev = pieces[i - 1];
            const nextTxt = next ? strip(text.slice(next.s, next.e)) : '';
            // its tag: the bit right after it, starting small ("he murmurs", "— сказал он")
            if (next && next.kind !== 'say' && para(next) === pp && /^[\p{Ll},]/u.test(nextTxt.replace(/^[,\s]+/, '').charAt(0) || '') ) {
                const tagNm = namesIn(nextTxt.slice(0, 50), cands)[0];
                if (tagNm) { out[i] = { w: tagNm.c.name, c: 0.9 }; voices.add(tagNm.c.name); return; }
                if (out[i + 1] && out[i + 1].w !== '-' && out[i + 1].w !== me) { out[i] = { w: out[i + 1].w, c: Math.min(0.9, out[i + 1].c) }; voices.add(out[i + 1].w); return; }
            }
            // an action beat of someone right before it, in the same paragraph
            if (prev && prev.kind !== 'say' && para(prev) === pp && out[i - 1] && out[i - 1].w !== '-' && out[i - 1].w !== me) { out[i] = { w: out[i - 1].w, c: 0.85 }; voices.add(out[i - 1].w); return; }
            // an action beat of someone right after it, in the same paragraph ("Lost it, huh?" *His tone…*)
            if (next && next.kind !== 'say' && para(next) === pp && out[i + 1] && out[i + 1].w !== '-' && out[i + 1].w !== me && !(prev && prev.kind !== 'say' && para(prev) === pp && out[i - 1] && out[i - 1].w === me)) { out[i] = { w: out[i + 1].w, c: 0.85 }; voices.add(out[i + 1].w); return; }
            // right after the player's own action: it may be the player speaking — the model decides
            if (prev && prev.kind !== 'say' && para(prev) === pp && out[i - 1] && out[i - 1].w === me) meBeat.add(i);
        });
        // lines next to a settled line of the same paragraph; then the single voice of the scene
        for (let pass = 0; pass < 2; pass++) pieces.forEach((pc, i) => {
            if (pc.kind !== 'say' || out[i] || meBeat.has(i)) return;
            const pp = para(pc);
            for (const k of [i - 1, i + 1, i - 2, i + 2]) {
                const o = pieces[k];
                if (o && o.kind === 'say' && para(o) === pp && out[k] && out[k].w !== me) { out[i] = { w: out[k].w, c: 0.85 }; return; }
            }
        });
        const author = String((ctx.chat[messageId] && ctx.chat[messageId].name) || '');
        const castNames = cast.filter(c => c.kind !== 'text').map(c => c.name);
        const single = voices.size <= 1 && !strangers.length && (voices.size === 1 ? [...voices][0] : (castNames.length === 1 ? castNames[0] : (castNames.includes(author) && cast.length === 1 ? author : null)));
        if (single) pieces.forEach((pc, i) => { if (pc.kind === 'say' && !out[i] && !meBeat.has(i)) out[i] = { w: single, c: 0.8 }; });
        return out;
    } catch (e) { console.warn('[Living Scene] roles: reading by the text failed', e); return null; }
}

export const partsBusy = new Set();
export async function askParts(messageId, manual = false, again = false) {
    const ctx = getContext();
    const myChat = ctx.chatId;
    const msg = ctx.chat[messageId];
    if (!msg || msg.is_user || msg.is_system) return;
    if (!settings.enabled || settings.lineFaces === false) return;
    const swipeId = msg.swipe_id ?? 0;
    const key = `${myChat}#${messageId}#${swipeId}`;
    if (partsBusy.has(key)) return;
    const mes0 = String(msg.mes || '');     // the text as it was asked about (another extension may rewrite it meanwhile)
    const { text, pieces } = splitPieces(mes0);
    if (pieces.length < 2) { if (manual) toastr.info(t('parts_one')); return; }
    /* The text's own signs first — a name opening a sentence, "he said" after a line, an action
       beat before it, "you…" for the player, a room with nobody in it. What they settle for sure is
       not asked; when they settle all of it, the model is not called at all. */
    const local = settings.partsCodeFirst !== false ? localWho(pieces, text, messageId) : null;
    const sure = local ? local.map(x => (x && x.c >= 0.85 ? x.w : null)) : null;
    const allSure = !!(local && local.every(x => x && x.c >= 0.8));
    if (!allSure && !apiKey()) { if (manual) toastr.warning(t('gen_nokey')); return; }
    partsBusy.add(key);
    markPartsBusy(messageId, true);
    /* A model answer that fails, or that gives the whole reply to one person when the text clearly
       has more than one in it, is asked once more by itself — as pressing the button again did.
       The text's own reading (no model) is never asked again: it would say the same. */
    let retry = false;
    const mayRetry = !again && !allSure;
    try {
        let res;
        if (allSure) {
            res = { who: Object.fromEntries(local.map((x, i) => [i, x.w])) };
            console.log(`[Living Scene] roles: the text settled all ${pieces.length} pieces — the model was not asked`);
        } else try {
            if (sure) console.log(`[Living Scene] roles: the text settled ${sure.filter(Boolean).length} of ${pieces.length} pieces; the model is asked about the rest`);
            res = await callAI(partsSys({ playerName: getContext().name1 || name1 || 'User', labels: spriteLabels(), cgOn: !!hooks.isCgAsk?.() }), partsUser(messageId, pieces, text, sure), waitFor(60000));
        }
        catch (e) {
            // a model on your own computer sometimes breaks its JSON with a stray line in the middle;
            // the numbered answers themselves are still there and are read one by one
            res = e && e.raw ? salvageParts(e.raw, pieces.length) : null;
            if (!res) throw e;
            console.warn('[Living Scene] roles: the answer was not clean JSON — read line by line');
        }
        if (getContext().chatId !== myChat) return;
        const now = getContext().chat[messageId];
        if (!now || (now.swipe_id ?? 0) !== swipeId) return;   // another swipe now: its own split comes with it
        // the reply was rewritten meanwhile (an extension tidying it, a continue): the answer was about the
        // old text — the new text is read once more instead of the split being dropped without a word
        if (String(now.mes || '') !== mes0) { if (!again) { console.log('[Living Scene] roles: the reply changed while it was read — reading the new text'); retry = true; } return; }
        // numbered answers: a skipped or merged piece can no longer shift every name after it
        let raw = null;
        const w0 = res && (res.who ?? res);
        if (Array.isArray(w0)) raw = w0.length === pieces.length ? w0 : null;   // a list is trusted only when it has them all
        else if (w0 && typeof w0 === 'object') raw = pieces.map((_, i) => w0[i] ?? w0[String(i)] ?? '?');
        if (!raw) { console.warn('[Living Scene] roles: no "who" in', res); if (mayRetry) { retry = true; return; } if (manual) toastr.warning(t('parts_failed')); return; }
        // what the text settled for sure stands, whatever the model said about it
        if (sure) sure.forEach((w, i) => { if (w) raw[i] = w; });
        const forms0 = worldCardFix(raw, res && res.forms, text, messageId);
        learnForms(forms0, text);
        const who = partsClean(raw, pieces, text, messageId);
        // where the model could not tell, the text's own weaker reading is better than "?"
        if (local) who.forEach((w, i) => { if (w === '?' && local[i] && local[i].w) who[i] = local[i].w; });
        if (!now.extra) now.extra = {};
        if (!now.extra.rls_parts || typeof now.extra.rls_parts !== 'object') now.extra.rls_parts = {};
        now.extra.rls_parts[swipeId] = { h: partsHash(mes0), p: pieces.map(x => [x.s, x.e, x.kind === 'say' ? 's' : 'a']), w: who, f: partsFeel(res && res.feel, pieces.length) };
        rememberPeople(who);
        saveScene();
        if (res && typeof res.cg === 'string' && res.cg.trim()) hooks.onCgOrder?.(messageId, res.cg);
        if (mayRetry) {
            const v = partsView(messageId);
            const people = new Set((v ? v.blocks : []).map(b => b.w).filter(w => w && w !== '-' && w !== '?'));
            const textSaw = new Set((local || []).filter(x => x && x.w && x.w !== '-' && x.w !== '?').map(x => x.w));
            const given = new Set(raw.map(w => String(w || '').trim()).filter(w => w && w !== '-' && w !== '?'));
            const dumped = given.size === 1 && !raw.some(w => String(w || '').trim() === '-') && pieces.some(x => x.kind === 'say') && pieces.some(x => x.kind !== 'say');
            if (people.size <= 1 && (textSaw.size >= 2 || (dumped && (!people.size || people.has([...given][0]))))) {
                console.log('[Living Scene] roles: the answer gave the whole reply to one person — asking once more');
                retry = true; return;
            }
        }
        partsJustSplit.add(`${messageId}#${swipeId}`);   // its words may come in one by one — once, now
        renderParts(messageId);
        if (uiState.novel && uiState.novel.refresh) uiState.novel.refresh(null);
        if (manual && !document.querySelector(`#chat .mes[mesid="${messageId}"] .rls-parts`)) toastr.info(t('parts_one'));
    } catch (e) {
        console.warn('[Living Scene] roles', e);
        if (mayRetry && getContext().chatId === myChat) retry = true;
        else if (manual) toastr.warning(t('parts_failed'));
    } finally {
        partsBusy.delete(key);
        markPartsBusy(messageId, false);
        // (the second ask puts the ring back in the same moment: nothing blinks)
        if (retry) askParts(messageId, manual, true);
    }
}
// the numbered pairs of a broken answer: "who" (and "feel") read as "N": "text" lines; most of the numbers must be there
export function salvageParts(raw, count) {
    const section = (name, stops) => {
        const at = raw.search(new RegExp(`"${name}"\\s*:\\s*\\{`));
        if (at < 0) return '';
        let end = raw.length;
        stops.forEach(st => { const k = raw.indexOf(`"${st}"`, at + 4); if (k > at && k < end) end = k; });
        return raw.slice(at, end);
    };
    const pairs = txt => { const o = {}; const re = /"(\d+)"\s*:\s*"([^"\n]*)"/g; let m; while ((m = re.exec(txt))) if (!(m[1] in o)) o[m[1]] = m[2]; return o; };
    const who = pairs(section('who', ['forms', 'feel']));
    const got = Object.keys(who).filter(k => Number(k) < count).length;
    if (!count || got < Math.ceil(count * 0.8)) return null;
    return { who, feel: pairs(section('feel', ['who', 'forms'])) };
}
export function markPartsBusy(messageId, on) {
    btnBusy(document.querySelector(`#chat .mes[mesid="${messageId}"] .rls-split-btn`), on);
}
/* A button that waits: its icon stays (invisible, so nothing in the row moves) and a round ring turns
   over it — a perfect circle has no edge to wobble left and right the way a turned glyph does. */
export function btnBusy(el, on) {
    if (!el) return;
    el.classList.toggle('busy', !!on);
    let ring = el.querySelector(':scope > .rls-ring');
    if (on && !ring) { ring = document.createElement('span'); ring.className = 'rls-ring'; ring.setAttribute('aria-hidden', 'true'); el.appendChild(ring); }
    if (!on && ring) ring.remove();
}
/* What the model left open is settled from the text itself, so a block never starts in the
   middle of a sentence and a spoken line never drops out between two blocks of its speaker:
   '"What the fuck," | he began, …' — the line and its tag are one person. */
export function settleParts(items, text) {
    const said = it => /^[«"“„—–]/.test(text.slice(it.s, it.e).trim());
    const open = w => !w || w === '?' || w === '-';
    const para = it => (text.slice(0, it.s).match(/\n/g) || []).length;
    // the kind is kept with the split; older splits fall back to the first character
    items.forEach(it => { it.say = it.k ? it.k === 's' : said(it); it.p = para(it); if (it.say && it.w === '-') it.w = '?'; });
    // narration that opens with someone's name is about them ("Mira, however, was already gone…"),
    // whoever's paragraph it stands in
    const cands = faceCandidates();
    items.forEach(it => {
        if (it.say) return;
        const piece = text.slice(it.s, it.e).replace(/^[\s*_"«“]+/, '');
        const first = namesIn(piece.slice(0, 40), cands).find(h => h.at === 0);
        if (first && first.c.name !== it.w) {
            const two = namesIn(piece, cands).filter(h => h.c.name !== first.c.name);
            if (!two.length || two[0].at > 25) { it.w = first.c.name; it.subj = true; }
        }
    });
    // narration that names nobody and points at nobody ("The hallway door clicks open") is nobody's,
    // unless it sits inside a run of one person's pieces in the same paragraph
    items.forEach((it, i) => {
        if (it.say || it.subj || it.w === '-' || it.w === '?') return;
        const piece = text.slice(it.s, it.e);
        // only a sentence that opens on a thing or a place ("The door…", "Somewhere…") — one that opens on
        // a capital word may well be a name the scene has not learned yet ("Алекс даже не поднял…")
        const first = (piece.replace(/^[\s*_"«“]+/, '').match(/^[\p{L}-]+/u) || [''])[0].toLowerCase();
        if (!SMALL_WORDS.has(first) && !SCENE_STARTS.has(first)) return;
        const isMe = String(it.w).toLowerCase() === String(getContext().name1 || name1 || '').toLowerCase();
        if (namesIn(piece, cands).length || PERSON_WORDS.test(piece) || (isMe && YOU_WORDS.test(piece)) || piece.toLowerCase().includes(String(it.w).toLowerCase().split(/\s+/).pop())) return;
        const prev = items[i - 1], next = items[i + 1];
        const inRun = (prev && prev.p === it.p && prev.w === it.w) || (next && next.p === it.p && next.w === it.w);
        if (!inRun) it.w = '-';
    });
    // "He pushed himself off the wall." right after a sentence that opened with a name is still that person
    items.forEach((it, i) => {
        const prev = items[i - 1];
        if (it.say || it.subj || !prev || !prev.subj || prev.p !== it.p) return;
        if (/^[\s*_]*(he|she|they|his|her|their|him|он|она|они|его|её|ее|их)(?=[\s,.!?…])/iu.test(text.slice(it.s, it.e))) { it.w = prev.w; it.subj = true; }
    });
    /* A spoken line nobody was named for is never guessed onto the player: in a character's reply
       the player's pieces are "you"-narration, and a stranger's lines between two of them
       (an unnamed valet dressing you) went into the player's block. The player gets a line only
       when the model names them for it. */
    const me = String(getContext().name1 || name1 || '').toLowerCase();
    const voice = w => !open(w) && String(w).toLowerCase() !== me;
    for (let pass = 0; pass < 2; pass++) {
        items.forEach((it, i) => {
            const prev = items[i - 1], next = items[i + 1];
            const piece = text.slice(it.s, it.e).trim();
            // a piece that starts small ("he began, …") goes on the sentence before it
            if (prev && prev.p === it.p && /^[\p{Ll},;:)]/u.test(piece)) {
                if (open(prev.w) && !open(it.w)) prev.w = it.w;
                else if (open(it.w) && !open(prev.w)) it.w = prev.w;
            }
            if (!it.say || !open(it.w)) return;
            // a line that runs on into its tag ("…," he said) is the tag's person
            if (next && next.p === it.p && voice(next.w) && /[,—–-]\s*["»”“]?$/.test(piece)) { it.w = next.w; return; }
            // otherwise the nearest known voice in the same paragraph
            let k = 1;
            while (i - k >= 0 || i + k < items.length) {
                const a0 = items[i - k], b0 = items[i + k];
                if (a0 && a0.p === it.p && voice(a0.w)) { it.w = a0.w; return; }
                if (b0 && b0.p === it.p && voice(b0.w)) { it.w = b0.w; return; }
                k++;
            }
            // a line on its own between two blocks of one person is theirs
            let a1 = i - 1; while (a1 >= 0 && open(items[a1].w)) a1--;
            let b1 = i + 1; while (b1 < items.length && open(items[b1].w)) b1++;
            if (a1 >= 0 && b1 < items.length && items[a1].w === items[b1].w && voice(items[a1].w)) it.w = items[a1].w;
        });
    }
    items.forEach(it => { if (open(it.w)) it.w = '-'; });
    return items;
}
export const partsShowText = new Set();   // messages switched back to plain text, this session

/* "Whose is this?" — the people of the scene, the names this reply already has, narration, or
   someone else by name. The choice is written into the reply's kept split (and remembered as set
   by hand, so no guess ever moves it); asking the model again starts over. */
export function closeFixMenu() { document.getElementById('rls-fixmenu')?.remove(); document.removeEventListener('pointerdown', fixOutside, true); document.removeEventListener('keydown', fixKey, true); }
export function fixOutside(e) { if (!e.target.closest('#rls-fixmenu')) closeFixMenu(); }
export let fixArgs = null;
export function fixKey(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    // Esc in the rename field: back to the list; anywhere else: the menu closes
    const back = e.target && e.target.closest && e.target.closest('.rls-fix-rename') && fixArgs;
    closeFixMenu();
    if (back) openFixMenu(...fixArgs);
}
export function openFixMenu(messageId, blk, x, y) {
    closeFixMenu();
    fixArgs = [messageId, blk, x, y];
    const msg = getContext().chat[messageId];
    const saved = msg && msg.extra && msg.extra.rls_parts && msg.extra.rls_parts[msg.swipe_id ?? 0];
    if (!saved || !Array.isArray(saved.w)) return;
    const idx = String(blk.dataset.pieces || '').split(',').map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < saved.w.length);
    if (!idx.length) return;
    const me = getContext().name1 || name1;
    const names = [];
    const add = n => { const v = String(n || '').trim(); if (v && v !== '-' && v !== '?' && !names.includes(v)) names.push(v); };
    const castSet = new Set(faceCandidates().map(c => c.name));
    faceCandidates().filter(c => c.kind !== 'user').forEach(c => add(c.name));
    const ppl = chatPeople();
    ppl.people.forEach(add);
    saved.w.forEach(add);
    add(me);
    const cur = saved.w[idx[0]];
    // the chat's own people can be renamed (everywhere) and removed from the list; cards, roster and you cannot here
    const own = n => !castSet.has(n) && n !== me;
    const row = n => `<div class="rls-fix-row" data-w="${escapeHtml(n)}"><button type="button" role="menuitem" class="rls-fix-item${n === cur ? ' on' : ''}" data-w="${escapeHtml(n)}">${partFace(n).html}<span>${escapeHtml(n)}</span></button>${own(n) ? `<button type="button" class="rls-fix-ed" title="${escapeHtml(t('fix_rename'))}" aria-label="${escapeHtml(t('fix_rename'))}"><i class="fa-solid fa-pen"></i></button>${saved.w.includes(n) ? '' : `<button type="button" class="rls-fix-rm" title="${escapeHtml(t('fix_forget'))}" aria-label="${escapeHtml(t('fix_forget'))}"><i class="fa-solid fa-xmark"></i></button>`}` : ''}</div>`;
    const menu = document.createElement('div');
    menu.id = 'rls-fixmenu';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = `<div class="rls-fix-title">${escapeHtml(t('fix_title'))}</div>
        ${names.map(row).join('')}
        <button type="button" role="menuitem" class="rls-fix-item${cur === '-' ? ' on' : ''}" data-w="-"><span class="rls-fix-narr">¶</span><span>${escapeHtml(t('fix_narr'))}</span></button>
        <form class="rls-fix-new"><input type="text" maxlength="40" placeholder="${escapeHtml(t('fix_new'))}" aria-label="${escapeHtml(t('fix_new'))}"><button type="submit">${escapeHtml(t('fix_ok'))}</button></form>`;
    document.body.appendChild(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(window.innerWidth - r.width - 8, x)) + 'px';
    menu.style.top = Math.max(8, Math.min(window.innerHeight - r.height - 8, y)) + 'px';
    const apply = w => {
        const v = String(w || '').replace(/\s+/g, ' ').trim().slice(0, 40);
        if (!v) return;
        const m2 = getContext().chat[messageId];
        const sv = m2 && m2.extra && m2.extra.rls_parts && m2.extra.rls_parts[m2.swipe_id ?? 0];
        if (!sv || sv !== saved) { closeFixMenu(); return; }        // the reply changed meanwhile
        const fixed = new Set(Array.isArray(sv.m) ? sv.m : []);
        idx.forEach(i => { sv.w[i] = v; fixed.add(i); });
        sv.m = [...fixed].sort((a, b) => a - b);
        if (v !== '-') rememberPeople([v], true);
        saveScene();
        closeFixMenu();
        renderParts(messageId);
        if (uiState.novel && uiState.novel.refresh) uiState.novel.refresh(null);
    };
    menu.querySelectorAll('.rls-fix-item').forEach(b => b.addEventListener('click', () => apply(b.dataset.w)));
    // ✎ — the name in place becomes a field; Enter renames it in every reply of this chat
    menu.querySelectorAll('.rls-fix-ed').forEach(b => b.addEventListener('click', e => {
        e.stopPropagation();
        const r = b.closest('.rls-fix-row'), old = r.dataset.w;
        r.innerHTML = `<form class="rls-fix-rename"><input type="text" maxlength="40" value="${escapeHtml(old)}" aria-label="${escapeHtml(t('fix_rename'))}"><button type="submit">${escapeHtml(t('fix_ok'))}</button></form>`;
        const inp = r.querySelector('input');
        inp.focus(); inp.select();
        r.querySelector('form').addEventListener('submit', ev => {
            ev.preventDefault();
            const nw = cleanPersonName(inp.value);
            if (nw && nw !== old) {
                const n = renamePerson(old, nw);
                console.log(`[Living Scene] roles: "${old}" is now "${nw}" in ${n} piece(s) of this chat`);
                renderAllParts();
                if (uiState.novel && uiState.novel.refresh) uiState.novel.refresh(null);
            }
            closeFixMenu();
            openFixMenu(messageId, blk, x, y);
        });
    }));
    // ✕ — off the list (the blocks keep their names; a block still called so shows it again)
    menu.querySelectorAll('.rls-fix-rm').forEach(b => b.addEventListener('click', e => {
        e.stopPropagation();
        forgetPerson(b.closest('.rls-fix-row').dataset.w);
        closeFixMenu();
        openFixMenu(messageId, blk, x, y);
    }));
    menu.querySelector('.rls-fix-new').addEventListener('submit', e => { e.preventDefault(); apply(menu.querySelector('.rls-fix-new input').value); });
    (menu.querySelector('.rls-fix-item.on') || menu.querySelector('.rls-fix-item'))?.focus();
    setTimeout(() => { document.addEventListener('pointerdown', fixOutside, true); document.addEventListener('keydown', fixKey, true); }, 0);
}
/* A face for someone with no card, no diary portrait and no card of the same name — the people
   who live inside one card. Their sprite (neutral first) is the face, as Character Expressions
   shows them. Looked up once per chat in the background; the replies are redrawn when it comes. */
export const spriteFaces = new Map();   // chatId|name -> sprite path ('' while looking, or none)
export let spriteFaceT = null;
export function spriteFace(name) {
    const n = String(name || '').trim();
    if (!n || n === '-') return '';
    const key = `${getContext().chatId}|${n}`;
    if (spriteFaces.has(key)) return spriteFaces.get(key);
    spriteFaces.set(key, '');
    spritesOf(n).then(list => {
        const path = pickSprite(list, 'neutral');
        if (!path) return;
        spriteFaces.set(key, path);
        clearTimeout(spriteFaceT);
        spriteFaceT = setTimeout(() => { uiState.candCache = null; if (document.querySelector('#chat .rls-parts')) renderAllParts(); }, 80);
    }).catch(() => {});
    return '';
}
export function partFace(name) {
    let c = faceCandidates().find(x => x.name === name);
    if (!c || !c.pic) {
        // someone the scene met only now ("Jun") may be in the diary under a fuller or Russian name («Пак Джун»)
        const me = { probes: probesFor(name) };
        const pics = diaryNpcs().filter(n => typeof n.portrait === 'string' && n.portrait);
        const d = pics.find(n => String(n.name).trim().toLowerCase() === String(name).trim().toLowerCase())
            || onlyOne(pics.filter(n => namesIn(n.name, [me]).length && namesIn(name, [{ probes: probesFor(n.name) }]).length).map(n => ({ c: n })));
        if (d) c = { name, pic: d.portrait, kind: (c && c.kind) || 'npc' };
    }
    // not among the people of this chat: a card of that very person from the library
    if ((!c || !c.pic) && !(c && c.kind === 'user')) { const cp = libraryCardFace(name); if (cp) c = { name, pic: cp, kind: (c && c.kind) || 'npc' }; }
    // no portrait and no card anywhere (someone living inside a card): their own sprite, the last resort
    if ((!c || !c.pic) && !(c && c.kind === 'user')) { const sp = spriteFace(name); if (sp) c = { name, pic: sp, kind: (c && c.kind) || 'npc' }; }
    let hue = 0; for (const ch of String(name)) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
    const ini = escapeHtml(String(name).trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase());
    const pic = safeImg(c && c.pic);
    return { hue, pic, html: pic ? `<img src="${escapeHtml(pic)}" alt="" draggable="false" loading="lazy">` : `<span class="rls-part-ini">${ini}</span>`, me: !!(c && c.kind === 'user') };
}
// the stored split of a reply, settled and grouped into blocks — what the chat draws and the novel plays
export function partsView(messageId) {
    const msg = getContext().chat[messageId];
    if (!msg || msg.is_user || msg.is_system) return null;
    const saved = msg.extra && msg.extra.rls_parts && msg.extra.rls_parts[msg.swipe_id ?? 0];
    if (!saved || saved.h !== partsHash(msg.mes) || !Array.isArray(saved.p) || !Array.isArray(saved.w)) return null;
    const text = String(msg.mes || '').replace(/\r\n?/g, '\n');
    // pieces of one person in a row are one block; a short bit of narration between two pieces of the same person stays inside
    const items = settleParts(saved.p.map((x, i) => ({ s: x[0], e: x[1], k: x[2], w: saved.w[i], i })), text);
    if (soloReply(messageId)) items.forEach(it => { if (it.w === msg.name) it.w = '-'; });   // exploring alone: the card wrote as the game master
    for (let i = 1; i < items.length - 1; i++) if (items[i].w === '-' && items[i - 1].w !== '-' && items[i - 1].w === items[i + 1].w && items[i].e - items[i].s < 140 && !text.slice(items[i - 1].e, items[i + 1].s).includes('\n\n')) items[i].w = items[i - 1].w;
    // what the player set by hand stands over every guess above
    const fixed = Array.isArray(saved.m) ? new Set(saved.m) : null;
    if (fixed) items.forEach(it => { if (fixed.has(it.i)) it.w = saved.w[it.i]; });
    const blocks = [];
    items.forEach(it => {
        const b = blocks[blocks.length - 1];
        if (b && b.w === it.w) b.items.push(it); else blocks.push({ w: it.w, items: [it] });
    });
    const me = getContext().name1 || name1;
    const order = [];
    blocks.forEach(b => { if (b.w !== '-' && b.w !== me && !order.includes(b.w)) order.push(b.w); });
    return { messageId, text, blocks, me, order, saved, feel: (saved.f && typeof saved.f === 'object') ? saved.f : {}, fmt: piecesFormatter(msg, messageId) };
}
// each piece formatted on its own (a piece never cuts through *…*), so actions and lines can be told apart
export function piecesFormatter(msg, messageId) {
    return x => {
        let h;
        try { h = ST.messageFormatting(String(x).trim(), msg.name, false, false, messageId); } catch (e) { h = escapeHtml(x); }
        return String(h).trim().replace(/^<p>([\s\S]*)<\/p>$/i, '$1');
    };
}
export function renderParts(messageId) {
    try {
        const mesEl = document.querySelector(`#chat .mes[mesid="${messageId}"]`);
        if (!mesEl) return;
        const mesText = mesEl.querySelector('.mes_text');
        const old = mesEl.querySelector('.rls-parts');
        if (old) old.remove();
        mesEl.querySelector('.rls-parts-fold')?.remove();
        if (mesText) mesText.classList.remove('rls-hidden');
        const msg = getContext().chat[messageId];
        if (!msg || msg.is_user || msg.is_system || !mesText) return;
        hooks.onAddSplitButton?.(mesEl, messageId);
        hooks.onAddNovelButton?.(mesEl, messageId);
        if (!settings.enabled || settings.lineFaces === false || partsShowText.has(messageId)) return;
        if (mesEl.classList.contains('editing') || mesText.querySelector('textarea')) return;
        const v = partsView(messageId);
        if (!v) return;
        const { text, blocks, me, order, fmt, saved } = v;
        // nobody identified, or the whole reply is one block of one person (all of it Jun's):
        // there is nothing to tell apart, the plain text is better. One person with narration around
        // them (the hallway, then Alex) is told apart, and can be played as a scene
        // one block of one person: plain text, unless asked to show it as a block too
        if (!blocks.some(b => b.w !== '-') || (blocks.length < 2 && !(settings.partsSolo === true && blocks[0].w !== me && blocks[0].w !== '?'))) return;
        /* an older reply: its own plain text, and one small button under it that draws the blocks.
           Dozens of split replies in a long chat were hundreds of blocks in the page. */
        if (partsFolded(messageId, msg)) {
            const strip = document.createElement('div');
            strip.className = 'rls-parts-fold';
            strip.innerHTML = `<button type="button" class="rls-unfold" title="${escapeHtml(t('parts_unfold'))}"><i class="fa-solid fa-people-arrows"></i> ${escapeHtml(t('parts_unfold'))}</button>`;
            strip.querySelector('button').addEventListener('click', e => { e.stopPropagation(); uiState.partsUnfolded.add(`${getContext().chatId}#${messageId}#${msg.swipe_id ?? 0}`); renderParts(messageId); });
            mesText.after(strip);
            return;
        }
        const piecesHtml = list => list.map((it, k) => {
            const gap = k ? text.slice(list[k - 1].e, it.s) : '';
            const sep = k ? (gap.includes('\n') ? '<br>' : ' ') : '';
            return `${sep}<span class="rls-pp ${it.say ? 'say' : 'act'}">${fmt(pieceText(text, it.s, it.e))}</span>`;
        }).join('');
        const key = `${messageId}#${msg.swipe_id ?? 0}#${saved.h}`;
        const fresh = !partsAnimated.has(key);
        partsAnimated.add(key);
        let n = 0;
        const html = blocks.map(b => {
            const body = piecesHtml(b.items);
            if (!body.trim()) return '';
            const dl = fresh ? `${(n++ * 0.09).toFixed(2)}s` : '';
            const delay = dl ? ` style="animation-delay:${dl}"` : '';
            if (b.w === '-') {
                const len = b.items.reduce((a0, it) => a0 + it.e - it.s, 0);
                return `<div class="rls-part narr${len < 170 ? ' short' : ''}"${delay} data-pieces="${b.items.map(it => it.i).join(',')}"><span class="rls-narr-line"></span><span class="rls-narr-text">${body}</span><span class="rls-narr-line"></span></div>`;
            }
            const f = partFace(b.w);
            const side = b.w === me ? 'r' : (order.indexOf(b.w) % 2 ? 'r' : 'l');
            const nosay = !b.items.some(it => it.say);
            return `<div class="rls-part who ${side} hand${f.hue % 4}${f.me ? ' me' : ''}${nosay ? ' nosay' : ''}" style="--rls-hue:${f.hue}${dl ? `;animation-delay:${dl}` : ''}" data-dl="${dl ? parseFloat(dl) : 0}" data-pieces="${b.items.map(it => it.i).join(',')}">
                <div class="rls-part-ava" title="${escapeHtml(b.w)}">${f.html}</div>
                <div class="rls-part-box"><div class="rls-part-name"><span class="rls-part-mini">${f.html}</span><span>${escapeHtml(b.w)}</span></div><div class="rls-part-text">${body}</div></div>
            </div>`;
        }).join('');
        const wrap = document.createElement('div');
        wrap.className = `rls-parts st-${settings.partsStyle || 'glass'}${settings.partsFonts !== false ? ' fonts' : ''}${fresh ? ' anim' : ''}${settings.partsCompact ? ' compact' : ''}`;
        wrap.innerHTML = html + `<div class="rls-parts-tools">
            <button type="button" class="rls-parts-compact${settings.partsCompact ? ' on' : ''}" title="${escapeHtml(t(settings.partsCompact ? 'parts_full' : 'parts_compact'))}" aria-label="${escapeHtml(t(settings.partsCompact ? 'parts_full' : 'parts_compact'))}"><i class="fa-solid fa-comment-dots"></i></button>
            <button type="button" class="rls-parts-plain" title="${escapeHtml(t('parts_plain'))}" aria-label="${escapeHtml(t('parts_plain'))}">¶</button>
        </div>`;
        wrap.querySelector('.rls-parts-plain').addEventListener('click', e => { e.stopPropagation(); partsShowText.add(messageId); renderParts(messageId); });
        wrap.querySelector('.rls-parts-compact').addEventListener('click', e => {
            e.stopPropagation();
            settings.partsCompact = !settings.partsCompact;
            saveSettings();
            renderAllParts();
        });
        // right-click, or a long press on a touch screen: "whose is this?"
        wrap.addEventListener('contextmenu', e => {
            const blk = e.target.closest('.rls-part');
            if (!blk || !blk.dataset.pieces) return;
            e.preventDefault();
            openFixMenu(messageId, blk, e.clientX, e.clientY);
        });
        let pressT = 0, pressAt = null;
        wrap.addEventListener('pointerdown', e => {
            if (e.pointerType !== 'touch') return;
            const blk = e.target.closest('.rls-part');
            if (!blk || !blk.dataset.pieces) return;
            pressAt = { x: e.clientX, y: e.clientY };
            clearTimeout(pressT);
            pressT = setTimeout(() => { pressAt = null; openFixMenu(messageId, blk, e.clientX, e.clientY); }, 550);
        });
        wrap.addEventListener('pointermove', e => { if (pressAt && Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) > 8) { clearTimeout(pressT); pressAt = null; } });
        ['pointerup', 'pointercancel'].forEach(k => wrap.addEventListener(k, () => { clearTimeout(pressT); pressAt = null; }));
        // a click on someone's block quiets the others; again, and everyone is back
        wrap.addEventListener('click', e => {
            const blk = e.target.closest('.rls-part.who');
            if (!blk || e.target.closest('a, button')) return;
            const sel = window.getSelection && window.getSelection();
            if (sel && String(sel).trim()) return;   // selecting text is not a click
            const was = blk.classList.contains('focus');
            wrap.querySelectorAll('.rls-part.focus').forEach(x => x.classList.remove('focus'));
            if (!was) blk.classList.add('focus');
            wrap.classList.toggle('has-focus', !was);
        });
        // the words come in one by one only for a reply split just now — never for the whole history
        // drawn when a chat opens (hundreds of animated words at once made the page heavy)
        const just = `${messageId}#${msg.swipe_id ?? 0}`;
        if (partsJustSplit.has(just)) {
            partsJustSplit.delete(just);
            if (fresh && settings.partsAnim && settings.partsAnim !== 'none') inkWords(wrap, settings.partsAnim);
        }
        mesText.classList.add('rls-hidden');
        // before the text: what other extensions keep inside the text (RPG Map's choices) stays visible below the blocks
        mesText.before(wrap);
    } catch (e) { console.warn('[Living Scene] roles: draw', e); }
}
export const partsAnimated = new Set();   // a block slides in once, not on every redraw
export const partsJustSplit = new Set();  // replies split a moment ago (their words may come in one by one)
// a new block's words appear one after another (once, never on a redraw); the markup inside is kept
export function inkWords(wrap, mode) {
    const step = mode === 'type' ? 0.045 : 0.028;
    wrap.classList.add('ink-' + mode);
    let longest = 0;
    wrap.querySelectorAll('.rls-part').forEach(blk => {
        const base = Number(blk.dataset.dl || blk.style.animationDelay.replace('s', '') || 0) + 0.15;
        const box = blk.querySelector('.rls-part-text, .rls-narr-text');
        if (!box) return;
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) if (walker.currentNode.nodeValue.trim()) nodes.push(walker.currentNode);
        let k = 0;
        nodes.forEach(node => {
            const frag = document.createDocumentFragment();
            node.nodeValue.split(/(\s+)/).forEach(w => {
                if (!w) return;
                if (/^\s+$/.test(w)) { frag.appendChild(document.createTextNode(w)); return; }
                const sp = document.createElement('span');
                sp.className = 'rls-w';
                const d = base + Math.min(k, 120) * step;
                if (d > longest) longest = d;
                sp.style.animationDelay = `${d.toFixed(3)}s`;
                sp.textContent = w;
                frag.appendChild(sp);
                k++;
            });
            node.parentNode.replaceChild(frag, node);
        });
    });
    setTimeout(() => wrap.classList.remove('ink-' + mode), (longest + 0.6) * 1000);
}


export const PARTS_OPEN_LAST = 3;                 // the newest replies always in blocks
export function recentReplies() {
    const chat = getContext().chat || [];
    const out = new Set();
    for (let i = chat.length - 1; i >= 0 && out.size < PARTS_OPEN_LAST; i--) { const m = chat[i]; if (m && !m.is_user && !m.is_system) out.add(i); }
    return out;
}
export function partsFolded(messageId, msg) {
    if (settings.partsFold === false || uiState.novel) return false;
    if (recentReplies().has(messageId)) return false;
    return !uiState.partsUnfolded.has(`${getContext().chatId}#${messageId}#${(msg && msg.swipe_id) ?? 0}`);
}
// a new reply came: the ones now past the last few fold (drawn blocks of replies opened by hand stay)
export let refoldTimer = 0;
export function refoldParts() {
    clearTimeout(refoldTimer);
    refoldTimer = setTimeout(() => {
        if (settings.partsFold === false) return;
        const chat = getContext().chat || [];
        document.querySelectorAll('#chat .mes[mesid] .rls-parts').forEach(w => {
            const id = Number(w.closest('.mes').getAttribute('mesid'));
            if (partsFolded(id, chat[id])) renderParts(id);
        });
    }, 120);
}
export function renderAllParts() {
    const chat = getContext().chat || [];
    document.querySelectorAll('#chat .mes[mesid]').forEach(el => { const id = Number(el.getAttribute('mesid')); if (chat[id] && !chat[id].is_user) renderParts(id); });
}
// Cyrillic ⇄ Latin, so a card named in Russian is found in an English reply (Мира / Mira)
