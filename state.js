import { getContext, extension_settings } from '../../../extensions.js';

import { saveChatDebounced, saveSettingsDebounced, characters } from '../../../../script.js';

import { selected_group, groups, editGroup } from '../../../group-chats.js';



export const MODULE_NAME = 'rpg_living_scene';
export const PROMPT_KEY = 'rpg_living_scene_injection';

export const settings = {};

export const uiState = {
    novel: null,
    sceneOpen: null,
    candCache: null,
    briefBusy: new Map(),
    partsUnfolded: new Set(),
    turnChain: 0,
    turnBusy: false,
    generating: false,
    turnWarned: false,
    turnNoteFor: '',
    turnHandled: new Set(),
    turnQueued: null,
    sentFromBox: { text: '', at: 0 }
};

export const hooks = {
    onSanitizeVoices: null,
    onVoiceDedupe: null,
    onRenderBarks: null,
    onUpdateInjection: null,
    onCloseScene: null,
    onCgOrder: null,
    onAddNovelButton: null,
    onAddSplitButton: null,
    onPlayInNovel: null,
    onOpenNovel: null,
    onCloseNovel: null,
    onNovelMenuItem: null,
    isExploring: null,
    onRenderAllParts: null
};

export function loadSettings() {
    if (!extension_settings[MODULE_NAME]) extension_settings[MODULE_NAME] = {};
    const defaults = {
        enabled: false,
        language: 'en',
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: '',
        model: 'google/gemma-4-31b-it',
        temperature: 0.9,
    strictJson: true,
        barkChance: 65,      // % chance that a message stirs AI reactions at all
        maxBarks: 2,         // max AI reactions per message
        cooldown: 3,         // a character stays quiet for N messages after barking
        allowThoughts: true,
        allowChatter: true,     // background whisper exchanges between two present characters
        chatterChance: 35,      // % chance a message sparks such an exchange
        autoPresence: true,
        autoNpc: true,      // diary NPCs auto-join the scene when mentioned
        injectBarks: true,  // the main model gets to KNOW what the scene said
        injectDepth: 1,
        inChat: false,      // off: the scene's lines go to the top of the prompt, as always; on: into the chat at the depth (a local model then re-reads only the end)
        quoteReply: true,   // replying via 💬 quotes the bubble into the chat first
        allowActions: false, // bubbles may carry a tiny *action* beat
        reactToUser: true,   // the scene may react to the PLAYER's messages too
        userBarkChance: 40,  // …with its own, lower chance
        /* THE TURN
           Bubbles say who is alive in the scene; this says who speaks next. The
           roster, the aliases and the side model are already here, so the decision
           costs nothing extra — and silence stays the default answer. */
        passEnabled: false,      // hand the turn to whoever is being addressed
        passAfterUser: true,     // …after the player writes
        passBetween: false,      // …and let characters answer each other
        passChain: 1,            // replies in a row without the player
        passConfidence: 0.7,     // below this the turn goes back to the player
        passNoRepeat: true,      // never the same character twice running
        passAskModel: true,      // one short side call when the text is unclear
        passSoloVoice: true,     // ask the one who answers not to voice the others
        passContinue: true,      // nobody new addressed → the current partner answers
        passFallbackRandom: false, // still nobody → a random enabled (unmuted) member answers
        offsetLeft: 250,    // px below the message top on the LEFT (clear of the thought bubbles)
        offsetRight: 8,     // px below the message top on the RIGHT
        lineFaces: true,    // a reply is cut into blocks by who speaks and acts (one side call per reply)
        partsCompact: false, // the blocks show only the spoken lines
        novel: false,        // the chat is played as a visual novel (kept between chats and reloads)
        cgAuto: true,        // (1.9.0) in the novel, a turning point is drawn as a full-screen CG by Character Lens
        cgLastAt: 0,
        mapPresence: true,   // RPG Map's "Who is where" decides who is present (your switch still wins)
        partsAuto: true,     // every new reply is split by itself (off: only with the button, or while the novel is open)
        partsFold: true,     // older replies show their plain text with a "by roles" button; the last few stay in blocks
        partsCodeFirst: true, // the text's own signs settle what they can; the model is asked only about the rest
        partsSolo: false,     // a reply where one character does everything: shown as one block too
        partsStyle: 'glass', // the blocks' look: glass | ink | classic
        partsAnim: 'fade',   // the text of a new block: none | fade | type
        partsFonts: true,    // each person their own colour and lettering
        novelBtn: true,      // a ▶ on each reply opens it in the novel
        novelBox: 'parchment', // the text box: parchment | glass | dark
        novelSprite: 'large',  // the cast's size: large | medium | waist
        novelFace: 'nosprite', // the speaker's portrait in the box: always | nosprite | never
        novelHud: true,        // buttons for RPG Map, the Diary, RPG Life over the novel
        novelPlace: true,      // the place's name, and a change of place played as a passage
        novelAtmo: true,       // light by time of day, rain, snow, fog from the Scene Card
        novelInfo: { time: true, date: true, place: true, weather: true },   // the small plate in the corner (from the Scene Card and the Map)
        novelFight: 'combat',  // RPG Vitals' bars over the novel: combat | always | off
        novelFightShow: { hp: true, food: false, fatigue: false, mana: false },
        passToast: false,    // a notice saying who gets the turn
        compress: true,      // long cards are condensed once before they go to the side model
        compressOver: 400,   // …longer than this many tokens
        briefs: {},          // the condensed cards, kept by card and text
        /* (1.10.0) THE VOICE: Gemini TTS reads the novel — each character in their own voice, the author's
           text in the narrator's. A voice belongs to the character, in every chat. */
        voiceOn: false, voiceKey: '', voiceModel: 'gemini-3.8-flash-tts', voiceAuto: false,
        voiceNarr: 'narrator', voiceVol: 0.9, voicePick: true, voices: {}, voiceShape: '',
        voiceJa: false, voiceJaNarr: false,  // (1.10.1) the lines voiced in Japanese
        /* (1.10.2) where the voice comes from: 'google' (a Google AI Studio key), 'scene' (the scene's own
           connection above — NagaAI, OpenRouter…, its /audio/speech) or 'own' (any OpenAI-style address and key) */
        voiceSrc: 'google', voiceUrl: '', voiceKey2: '', voiceModelOai: 'gpt-4o-mini-tts'
    };
    Object.keys(settings).forEach(k => delete settings[k]);
    Object.assign(settings, defaults, extension_settings[MODULE_NAME]);
    // heal NaN/garbage from empty number inputs
    if (!Number.isFinite(settings.barkChance)) settings.barkChance = defaults.barkChance;
    if (!Number.isFinite(settings.maxBarks)) settings.maxBarks = defaults.maxBarks;
    if (!Number.isFinite(settings.cooldown)) settings.cooldown = defaults.cooldown;
    if (!Number.isFinite(settings.chatterChance)) settings.chatterChance = defaults.chatterChance;
    if (!Number.isFinite(settings.userBarkChance)) settings.userBarkChance = defaults.userBarkChance;
    if (!Number.isFinite(settings.injectDepth)) settings.injectDepth = defaults.injectDepth;
    if (!Number.isFinite(settings.offsetLeft)) settings.offsetLeft = defaults.offsetLeft;
    if (!Number.isFinite(settings.offsetRight)) settings.offsetRight = defaults.offsetRight;
    if (!['glass', 'ink', 'classic'].includes(settings.partsStyle)) settings.partsStyle = defaults.partsStyle;
    if (!['none', 'fade', 'type'].includes(settings.partsAnim)) settings.partsAnim = defaults.partsAnim;
    if (!Number.isFinite(settings.compressOver)) settings.compressOver = defaults.compressOver;
    if (settings.novelBox === 'dark') settings.novelBox = 'twilight';   // "Dark — as before" was a twin of the others; Twilight is the dark one now
    if (!['parchment', 'glass', 'grimoire', 'ribbon', 'twilight'].includes(settings.novelBox)) settings.novelBox = defaults.novelBox;
    if (!settings.novelInfo || typeof settings.novelInfo !== 'object') settings.novelInfo = Object.assign({}, defaults.novelInfo);
    if (!['combat', 'always', 'off'].includes(settings.novelFight)) settings.novelFight = defaults.novelFight;
    if (!settings.novelFightShow || typeof settings.novelFightShow !== 'object') settings.novelFightShow = Object.assign({}, defaults.novelFightShow);
    delete settings.novelFightPos;   // the bars stand at the top only now
    if (!['large', 'medium', 'waist'].includes(settings.novelSprite)) settings.novelSprite = defaults.novelSprite;
    if (!['always', 'nosprite', 'never'].includes(settings.novelFace)) settings.novelFace = defaults.novelFace;
    if (!settings.briefs || typeof settings.briefs !== 'object') settings.briefs = {};
    if (!Number.isFinite(settings.temperature)) settings.temperature = defaults.temperature;
    if (!Number.isFinite(settings.passChain)) settings.passChain = defaults.passChain;
    if (!Number.isFinite(settings.passConfidence)) settings.passConfidence = defaults.passConfidence;
    if (!settings.voices || typeof settings.voices !== 'object' || Array.isArray(settings.voices)) settings.voices = {};
    hooks.onSanitizeVoices?.(defaults.voiceNarr);
    if (!['google', 'scene', 'own'].includes(settings.voiceSrc)) settings.voiceSrc = defaults.voiceSrc;
    if (!settings.voiceNames || typeof settings.voiceNames !== 'object' || Array.isArray(settings.voiceNames)) settings.voiceNames = {};
    for (const k of Object.keys(settings.voiceNames)) if (k === '__proto__' || k === 'constructor' || k === 'prototype' || typeof settings.voiceNames[k] !== 'string') delete settings.voiceNames[k];
    if (typeof settings.voiceModelOai !== 'string' || !/^[\w.\-\/:]{2,100}$/.test(settings.voiceModelOai.trim())) settings.voiceModelOai = defaults.voiceModelOai;
    if (!Number.isFinite(settings.voiceVol)) settings.voiceVol = defaults.voiceVol;
    settings.voiceVol = Math.max(0, Math.min(1, settings.voiceVol));
    if (typeof settings.voiceModel !== 'string' || !/^[\w.\-]{3,80}$/.test(settings.voiceModel.trim())) settings.voiceModel = defaults.voiceModel;
    hooks.onVoiceDedupe?.();
}
export function saveSettings() {
    extension_settings[MODULE_NAME] = settings;
    if (typeof saveSettingsDebounced === 'function') saveSettingsDebounced();
}

export function sceneState() {
    const md = getContext().chatMetadata;
    if (!md) return { present: {}, npcs: [], lastBark: {} };
    if (!md.rpg_living_scene) md.rpg_living_scene = { present: {}, npcs: [], lastBark: {} };
    const st = md.rpg_living_scene;
    if (!st.present) st.present = {};
    if (!Array.isArray(st.npcs)) st.npcs = [];
    if (!st.lastBark) st.lastBark = {};
    if (!st.meta) st.meta = {};   // per-name { aliases, note } authored in the roster
    return st;
}
export function saveScene() { saveChatDebounced(); }

/* ---- the people of this chat, remembered for the "Whose is this?" menu ----
   Everyone the split has named who is not a card, a roster NPC or the player (Джулиан, «Леди Вэнс»,
   "the valet") and everyone typed in by hand. Kept with the chat; renamed everywhere at once;
   a name removed from the list is not brought back by itself. */
export function chatPeople() {
    const st = sceneState();
    if (!Array.isArray(st.people)) st.people = [];
    if (!Array.isArray(st.peopleOff)) st.peopleOff = [];
    return st;
}

export function cleanPersonName(n) { return String(n || '').replace(/\s+/g, ' ').trim().slice(0, 40); }

export function forgetPerson(name) {
    const st = chatPeople();
    const v = cleanPersonName(name);
    st.people = st.people.filter(x => x !== v);
    if (!st.peopleOff.includes(v)) st.peopleOff.push(v);
    saveScene();
}

// NPC dossiers kept by the RPG Diary extension: {name, role, look, note, trust}
export function diaryNpcs() {
    try {
        const chatId = getContext().chatId;
        const st = extension_settings['rpg_diary']?.chatStates?.[chatId];
        return Array.isArray(st?.npcs) ? st.npcs.filter(n => n && n.name) : [];
    } catch (e) { return []; }
}
export function diaryPersona(n) {
    return [n.role, n.note, n.look].filter(Boolean).join('; ').replace(/\s+/g, ' ').slice(0, 220);
}

export function groupMembers() {
    const out = [];
    if (selected_group) {
        const g = (groups || []).find(x => x.id === selected_group);
        if (g && Array.isArray(g.members)) {
            g.members.forEach(m => {
                const ch = characters.find(c => c.avatar === m) || characters.find(c => c.name === m);
                if (ch && ch.name) out.push({ name: ch.name, avatar: ch.avatar, isNpc: false });
            });
        }
    } else {
        const ctx = getContext();
        if (ctx.characterId !== undefined && characters[ctx.characterId]) {
            const ch = characters[ctx.characterId];
            out.push({ name: ch.name, avatar: ch.avatar, isNpc: false });
        }
    }
    return out;
}

export function curGroup() { return selected_group ? (groups || []).find(x => x && x.id === selected_group) || null : null; }
export function memberAvatar(name) {
    const g = curGroup();
    if (!g || !name) return null;
    return (g.members || []).find(av => { const c = characters.find(x => x && x.avatar === av); return !!c && c.name === name; }) || null;
}
export function memberMuted(avatar) { const g = curGroup(); return !!(g && avatar && (g.disabled_members || []).includes(avatar)); }
export async function setMemberMuted(avatar, muted) {
    const g = curGroup();
    if (!g || !avatar || !(g.members || []).includes(avatar)) return;
    if (!Array.isArray(g.disabled_members)) g.disabled_members = [];
    const i = g.disabled_members.indexOf(avatar);
    if (muted && i < 0) g.disabled_members.push(avatar);
    else if (!muted && i >= 0) g.disabled_members.splice(i, 1);
    else return;
    // the group panel shows the same state at once, the way its own buttons do
    $(`.group_member[data-id="${CSS.escape(avatar)}"]`).toggleClass('disabled', !!muted);
    try { await editGroup(g.id, false, false); } catch (e) { console.warn('[Living Scene] could not save the group', e); }
}
// old "absent" marks on group members came from the second switch that is gone — dropped once per chat
export function dropMemberMarks() {
    try {
        const g = curGroup();
        if (!g) return;
        const st = sceneState();
        let changed = false;
        (g.members || []).forEach(av => { const c = characters.find(x => x && x.avatar === av); if (c && c.name && c.name in st.present) { delete st.present[c.name]; changed = true; } });
        if (changed) { saveScene(); console.log('[Living Scene] the roster now follows the group switches — old marks cleared'); }
    } catch (e) { /* ignore */ }
}

export function injPos() { return settings.inChat ? 1 : 2; }

export function isChatOpen() {
    const c = getContext();
    if (!c) return false;
    if (selected_group) return true;
    return c.characterId !== undefined && c.characterId !== null && !!characters[c.characterId];
}

export function mapStateNow() {
    try { const ms = extension_settings.rpg_map_engine?.mapStates?.[getContext().chatId]; return ms && typeof ms === 'object' ? ms : null; } catch (e) { return null; }
}
export function roomNow() {
    try {
        const m = window.RPG && window.RPG.map;
        if (!m || !m.available || typeof m.getCurrent !== 'function' || (m.isEnabled && !m.isEnabled())) return null;
        const c = m.getCurrent();
        if (!c || !c.room) return null;
        // the building the room is in, for the place's name
        let loc = '';
        const ms = mapStateNow();
        const maps = (ms && Array.isArray(ms.maps)) ? ms.maps : [];
        for (const mp of maps) for (const b of (mp.blocks || [])) {
            if ((b.name || '') !== (c.block || '')) continue;
            for (const l of (b.locations || [])) if ((l.sublocs || []).some(x => x && x.name === c.room)) { loc = l.name || ''; break; }
            if (loc) break;
        }
        return { key: `${c.block || ''}|${loc}|${c.room}`, block: String(c.block || ''), loc: String(loc), room: String(c.room) };
    } catch (e) { return null; }
}
