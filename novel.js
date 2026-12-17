import { getContext } from '../../../extensions.js';
import { eventSource, event_types, saveChatDebounced, saveSettingsDebounced, characters, name1 } from '../../../../script.js';
import { user_avatar } from '../../../personas.js';
import { settings, uiState, sceneState, saveScene, saveSettings, diaryNpcs, isChatOpen, mapStateNow, roomNow } from './state.js';
import { avatarHtml, blankThinking, escapeHtml, miniMd, partsHash, pause, safeImg, translit } from './utils.js';
import { t } from './i18n.js';
import { CG_LINE } from './prompts.js';
import { apiKey, waitFor } from './api.js';
import { mapWhere, presentCast } from './cast.js';
import { isCutaway } from './roster-ui.js';
import { processMessage, updateInjection } from './barks.js';
import { regenOneBark, stBusy } from './turn.js';
import { renderBarks } from './bubbles-ui.js';
import { voiceCanSpeak, voiceSpeak, voiceStop, voiceText } from './voice.js';
import { closeScene, mapShownRoom, sceneBackdrop, sceneSteps, spritesOf, stageTo, stepHtml } from './sprites.js';
import { askParts, btnBusy, partFace, partsBusy, partsFolded, partsShowText, partsView, piecesFormatter, renderParts, splitPieces } from './parts.js';

export function roomMark(id) {
    if (!settings.enabled) return;
    try {
        const m = (getContext().chat || [])[id];
        if (!m || m.is_system || isCutaway(m)) return;          // a cutaway is not in the player's room
        const r = roomNow();
        if (!r) return;
        const st = sceneState();
        if (!st.rooms || typeof st.rooms !== 'object') st.rooms = {};
        const k = String(m.send_date || '');
        if (!k) return;
        st.rooms[k] = r;
        const keys = Object.keys(st.rooms);
        if (keys.length > 400) keys.slice(0, keys.length - 400).forEach(x => delete st.rooms[x]);
        saveScene();
    } catch (e) { /* nothing to note */ }
}
/* The map moved after the newest message was noted (its note "go there", "add this room",
   "I'm already here", or moving by itself): the story is already in the new room, so the newest
   message is noted again with it. Older messages keep their own moment's room. True when it changed. */
export function roomFollow() {
    if (!settings.enabled) return false;
    try {
        const chat = getContext().chat || [];
        let id = chat.length - 1;
        while (id >= 0 && chat[id] && chat[id].is_system) id--;
        const m = chat[id];
        const k = m && String(m.send_date || '');
        if (!k) return false;
        const r = roomNow();
        if (!r) return false;
        const st = sceneState();
        if (!st.rooms || typeof st.rooms !== 'object') st.rooms = {};
        const was = st.rooms[k] || roomOfMid(id);
        if (was && was.key === r.key) return false;
        st.rooms[k] = r;
        saveScene();
        return true;
    } catch (e) { return false; }
}
// the room of a message: its own note, else the nearest one before it
export function roomOfMid(mid) {
    try {
        const st = sceneState();
        if (!st.rooms) return null;
        const chat = getContext().chat || [];
        for (let i = mid; i >= 0 && i >= mid - 60; i--) { const r = chat[i] && st.rooms[String(chat[i].send_date || '')]; if (r) return r; }
    } catch (e) { /* none */ }
    return null;
}
export const roomPicCache = new Map();
export function mapIdbImage(key) {
    return new Promise(resolve => {
        let req;
        try { req = indexedDB.open('rpgMapImages'); } catch (e) { resolve(''); return; }
        req.onupgradeneeded = () => { try { req.transaction.abort(); } catch (e) { /* not ours to create */ } };
        req.onerror = () => resolve(''); req.onblocked = () => resolve('');
        req.onsuccess = () => {
            const db = req.result;
            try {
                if (!db.objectStoreNames.contains('imgs')) { db.close(); resolve(''); return; }
                const rq = db.transaction('imgs', 'readonly').objectStore('imgs').get(key);
                rq.onsuccess = () => { db.close(); resolve(typeof rq.result === 'string' ? rq.result : ''); };
                rq.onerror = () => { db.close(); resolve(''); };
            } catch (e) { try { db.close(); } catch (x) { /* closed */ } resolve(''); }
        };
    });
}
// the picture of a noted room, as RPG Map keeps it (its own picture, or a background file)
export async function roomPicture(r) {
    if (!r) return '';
    if (roomPicCache.has(r.key)) return roomPicCache.get(r.key);
    let url = '';
    try {
        const ms = mapStateNow();
        let sub = null;
        for (const mp of (ms && ms.maps) || []) for (const b of (mp.blocks || [])) {
            if ((b.name || '') !== r.block) continue;
            for (const l of (b.locations || [])) { if (r.loc && (l.name || '') !== r.loc) continue; const x = (l.sublocs || []).find(y => y && y.name === r.room); if (x) { sub = x; break; } }
            if (sub) break;
        }
        if (sub && typeof sub.image === 'string' && sub.image) url = sub.image.startsWith('idb:') ? await mapIdbImage(sub.image.slice(4)) : sub.image;
        if (!url && sub && typeof sub.bgFile === 'string' && sub.bgFile) url = 'backgrounds/' + encodeURIComponent(sub.bgFile);
        if (url && !/^(data:image\/|blob:|https?:|\/|backgrounds\/)/i.test(url)) url = '';
    } catch (e) { url = ''; }
    const css = url ? `url("${url.replace(/"/g, '%22')}")` : '';
    roomPicCache.set(r.key, css);
    if (roomPicCache.size > 40) roomPicCache.delete(roomPicCache.keys().next().value);
    return css;
}
/* ---------- buttons over the novel: the suite's own windows, opened over it ----------
   Each opens through what that extension itself offers (its button, its bridge), only when it is
   installed. While one of them is open the novel steps back under it, and comes forward again after. */
/* (1.9.0) CG through Character Lens (asked for by the author): the scenes are drawn there, with
   its settings; the novel shows them full screen and asks for one at a turning point. */
export function lensOk() { try { return !!(window.RPG && window.RPG.lens && window.RPG.lens.available && window.RPG.lens.isEnabled()); } catch (e) { return false; } }
export function safeCg(url) { const u = String(url || ''); return /^data:image\/(png|jpe?g|webp|gif|avif);/i.test(u) || /^https?:\/\//i.test(u) || (u.startsWith('/') && !u.startsWith('//')) ? u : null; }

export const CG_GAP = 30 * 60000;      // one asked-for CG in half an hour at most, so they stay special
export function cgAsk() { return !!((uiState.novel || settings.novel) && settings.cgAuto !== false && lensOk()); }
export function cgOrder(messageId, hint) {
    const h = String(hint || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    if (!h || !cgAsk()) return;
    const now = Date.now();
    if (now - (Number(settings.cgLastAt) || 0) < CG_GAP) return;
    const msg = getContext().chat?.[messageId];
    if (!msg || (msg.extra && msg.extra.character_lens_cg) || window.RPG.lens.drawing(messageId)) return;
    settings.cgLastAt = now; saveSettings();
    console.log('[Living Scene] a turning point — Character Lens draws it:', h);
    window.RPG.lens.drawScene(messageId, h).catch(() => {});
}
export function extOn(mod) {
    const cfg = (getContext().extensionSettings || {})[mod];
    if (cfg && typeof cfg === 'object' && 'enabled' in cfg) return !!cfg.enabled;
    return true;
}
export const HUD = [
    { id: 'map', icon: 'fa-map-location-dot', key: 'hud_map', ok: () => extOn('rpg_map_engine') && hudBtnOn('rpg-map-btn'), go: () => document.getElementById('rpg-map-btn').click() },
    { id: 'diary', icon: 'fa-book', key: 'hud_diary', ok: () => extOn('rpg_diary') && hudBtnOn('rpg-diary-btn'), go: () => document.getElementById('rpg-diary-btn').click() },
    { id: 'life', icon: 'fa-house-chimney', key: 'hud_life', ok: () => extOn('rpg_life') && !!(window.RPG && window.RPG.life && typeof window.RPG.life.open === 'function' && (typeof window.RPG.life.isEnabled !== 'function' || window.RPG.life.isEnabled())), go: () => window.RPG.life.open() },
    // the rest of the suite, each by its own button (shown only while that extension is on)
    { id: 'pack', icon: 'fa-suitcase', key: 'hud_pack', ok: () => extOn('tavern_rpg_engine') && hudBtnOn('rpg-inventory-btn'), go: () => document.getElementById('rpg-inventory-btn').click() },
    { id: 'gear', icon: 'fa-shirt', key: 'hud_gear', ok: () => extOn('rpg_equipment') && hudBtnOn('rpg-eq-btn'), go: () => document.getElementById('rpg-eq-btn').click() },
    { id: 'shop', icon: 'fa-store', key: 'hud_shop', ok: () => extOn('rpg_vendors') && hudBtnOn('rpg-vnd-btn'), go: () => document.getElementById('rpg-vnd-btn').click() },
    { id: 'vitals', icon: 'fa-heart-pulse', key: 'hud_vitals', ok: () => extOn('rpg_vitals') && hudBtnOn('rpg-vit-btn'), go: () => document.getElementById('rpg-vit-btn').click() },
];
// an extension's own button: there and not switched off (a switched-off extension hides it)
export function hudBtnOn(id) { const b = document.getElementById(id); return !!b && b.style.display !== 'none' && getComputedStyle(b).display !== 'none'; }
/* the novel's ornaments: drawn here, coloured by each look's CSS (currentColor) */
export const VN_VINE = `<svg viewBox="0 0 160 50" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M0 25 C 14 24, 22 16, 36 14" stroke-width="5.6"/><path d="M36 14 C 54 12, 62 30, 84 32" stroke-width="3.1"/><path d="M84 32 C 100 33, 112 24, 110 15 C 108 8, 98 9, 100 17" stroke-width="2.1"/><path d="M44 13 C 48 4, 60 1, 68 6 C 72 9, 68 14, 64 11" stroke-width="1.7"/><path d="M84 32 C 96 42, 116 44, 132 38" stroke-width="1.5"/><path d="M132 38 C 140 35, 145 40, 139 44" stroke-width="1.1"/><path d="M20 21 C 18 12, 24 6, 30 6" stroke-width="1.4"/></g><g fill="currentColor"><path d="M27 17 l1 -9 l5 7.5 z"/><path d="M52 14 l7 -6 l-1 8.5 z"/><path d="M71 25 l7 -5 l-1.5 8.5 z"/><path d="M92 33 l3 8 l3.5 -7.5 z"/><path d="M116 40 l6 -6 l1 7 z"/><path d="M58 22 c 4 -6 10 -6 13 -2 c -4 4 -9 5 -13 2 z"/><path d="M104 22 c 6 -2 10 2 9 7 c -5 0 -9 -2 -9 -7 z"/><path d="M30 6 c 3 -3 7 -2 8 1 c -3 2 -6 2 -8 -1 z"/><circle cx="100" cy="17" r="1.6"/></g></svg>`;
export const vnFlower = s => `<svg viewBox="0 0 20 20" width="${s}" height="${s}" aria-hidden="true"><g fill="currentColor"><circle cx="10" cy="5.2" r="4.4"/><circle cx="14.8" cy="10" r="4.4"/><circle cx="10" cy="14.8" r="4.4"/><circle cx="5.2" cy="10" r="4.4"/></g><circle cx="10" cy="10" r="2.2" class="core"/></svg>`;
export const VN_CLOUD = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17a4 4 0 0 1 .6-7.9A5 5 0 0 1 17 10a3.5 3.5 0 0 1 0 7z"/></svg>`;
// the moon by the hour: full at night, a sliver at dawn and dusk, a sun by day
export function vnMoon(time) {
    const m = /(\d{1,2})[:.](\d{2})/.exec(String(time || ''));
    const h = m ? Number(m[1]) + Number(m[2]) / 60 : NaN;
    if (Number.isFinite(h) && h >= 7 && h < 19) return `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="10.5" fill="#1b2130" stroke="currentColor" stroke-width="1.2"/><circle cx="12" cy="12" r="5" fill="#efd78f"/></svg>`;
    const lit = !Number.isFinite(h) ? 6.5 : (h >= 22 || h < 4) ? 0 : 6.5;
    return `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="10.5" fill="#1b2130" stroke="currentColor" stroke-width="1.2"/>${lit ? `<path d="M12 1.5 A10.5 10.5 0 0 1 12 22.5 A${lit} 10.5 0 0 0 12 1.5 Z" fill="#efd78f"/>` : '<circle cx="12" cy="12" r="10" fill="#efd78f"/>'}</svg>`;
}
export const HUD_OPEN = ['#rpg-map-modal.visible', '#rpg-diary-modal.visible', '#rpg-life-host.open', '#rpg-inventory-modal.visible', '#rpg-eq-modal.visible', '#rpg-vnd-modal.visible', '#rpg-vit-modal.visible'];
export const hudSomethingOpen = () => HUD_OPEN.some(sel => { const el = document.querySelector(sel); return !!el && getComputedStyle(el).display !== 'none'; });
export const NOVEL_BACK = 24;   // messages taken into the novel's timeline

export const ATMO_RX = {
    storm: /(storm|thunder|lightning|гроз|шторм|бур[яею])|⛈|🌩/i,
    rain: /(rain|drizzle|shower|downpour|дожд|ливен|морос)|🌧|🌦|☔/i,
    snow: /(snow|blizzard|sleet|flurr|снег|метел|пург|вьюг)|❄|🌨|☃/i,
    fog: /(fog|mist|haze|smog|туман|мгл|дымк)|🌫/i,
    windy: /(wind|gale|gust|ветер|ветрен|порыв)|💨/i,
    heavy: /(heavy|hard|pouring|torrential|сильн|проливн|густ)/i,
    light: /(light|slight|soft|gentle|слаб|лёгк|легк|мелк)/i,
    night: /(night|midnight|ноч|полноч)|🌙|🌃/i,
    dawn: /(dawn|sunrise|morning|рассвет|утр)|🌅/i,
    dusk: /(dusk|sunset|evening|twilight|закат|вечер|сумерк)|🌆/i,
    indoors: /(room|indoor|inside|hall|office|kitchen|bedroom|bathroom|car|carriage|cabin|apartment|basement|attic|library|study|salon|castle|manor|palace|tavern|inn|комнат|внутри|зал|кабинет|кухн|спальн|ванн|машин|карет|салон|квартир|подвал|чердак|купе|библиотек|замок|особняк|дворец|таверн|трактир)/i,
    warm: /(tavern|inn|hearth|fireplace|candle|campfire|lantern|таверн|трактир|камин|очаг|костёр|костер|свеч)/i,
};
export function parseNovelAtmo(sc, roomName) {
    const w = String((sc && sc.weather) || '');
    const t0 = String((sc && sc.time) || '');
    const loc = String((sc && sc.location) || roomName || '');
    const all = `${w} ${(sc && sc.date) || ''} ${t0}`;
    let precip = 'none';
    if (ATMO_RX.storm.test(w)) precip = 'storm';
    else if (ATMO_RX.rain.test(w)) precip = 'rain';
    else if (ATMO_RX.snow.test(w)) precip = 'snow';
    let phase = 'day';
    const tm = t0.match(/(\d{1,2})[:.](\d{2})/);
    if (tm) {
        const h = parseInt(tm[1], 10);
        if (h >= 5 && h < 9) phase = 'dawn';
        else if (h >= 9 && h < 17) phase = 'day';
        else if (h >= 17 && h < 21) phase = 'dusk';
        else phase = 'night';
    } else if (ATMO_RX.night.test(all)) phase = 'night';
    else if (ATMO_RX.dawn.test(all)) phase = 'dawn';
    else if (ATMO_RX.dusk.test(all)) phase = 'dusk';
    return {
        phase,
        precip,
        fog: ATMO_RX.fog.test(w),
        wind: ATMO_RX.windy.test(w) || precip === 'storm' ? 'strong' : 'calm',
        intensity: ATMO_RX.heavy.test(w) ? 'heavy' : ATMO_RX.light.test(w) ? 'light' : 'normal',
        indoors: ATMO_RX.indoors.test(loc),
        warm: ATMO_RX.warm.test(loc),
    };
}
export function exploring() {
    const bar = document.getElementById('rpg-solo-bar');
    if (!bar || getComputedStyle(bar).display === 'none') return null;
    return { where: (bar.querySelector('.rpg-solo-loc b') || {}).textContent || '' };
}
export function novelStepsFor(id) {
    const ctx = getContext();
    const m = ctx.chat[id];
    if (!m || m.is_system) return [];
    const me = ctx.name1 || name1;
    if (m.is_user) {
        const t0 = String(m.mes || '').trim();
        return t0 ? [{ who: me, kind: 'say', parts: [{ text: t0, say: true }], feel: '', mid: id, user: true, fmt: piecesFormatter(m, id) }] : [];
    }
    const v = (settings.enabled && settings.lineFaces !== false) ? partsView(id) : null;
    let steps;
    if (v && v.blocks.length) steps = sceneSteps(v).map(x => Object.assign(x, { fmt: v.fmt }));
    else {
        // not split (yet, or never): the reply by paragraphs, in the narrator's box
        const fmt = piecesFormatter(m, id);
        steps = String(m.mes || '').replace(/\r\n?/g, '\n').split(/\n{2,}/).map(x => x.trim()).filter(Boolean)
            .map(x => ({ who: '-', kind: 'narr', parts: [{ text: x, say: false }], feel: '', fmt }));
    }
    steps.forEach(x => { x.mid = id; });
    return steps;
}
export function novelTimeline(back = NOVEL_BACK) {
    const chat = getContext().chat || [];
    const steps = [], start = new Map();
    for (let id = Math.max(0, chat.length - back); id < chat.length; id++) {
        const st0 = novelStepsFor(id);
        if (!st0.length) continue;
        start.set(id, steps.length);
        steps.push(...st0);
    }
    return { steps, start };
}
export function lastReplyId() {
    const chat = getContext().chat || [];
    for (let i = chat.length - 1; i >= 0; i--) if (chat[i] && !chat[i].is_user && !chat[i].is_system) return i;
    return -1;
}
export function openNovel(fromId = null) {
    if (uiState.novel) return;
    closeScene();
    const ov = document.createElement('div');
    ov.className = 'rls-vn novel';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-label', t('novel_menu'));
    const B = (cls, icon, key) => `<button type="button" class="${cls}" data-tip="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}"><i class="fa-solid ${icon}"></i></button>`;
    ov.innerHTML = `<div class="rls-vn-bg"></div><div class="rls-vn-shade"></div>
        <div class="rls-vn-stage"></div>
        <div class="rls-vn-atmo" aria-hidden="true"><div class="rls-vn-atmo-light"></div><div class="rls-vn-atmo-fx"></div><div class="rls-vn-atmo-flash"></div></div>
        <div class="rls-vn-cg" aria-hidden="true"></div>
        <div class="rls-vn-veil"></div>
        <div class="rls-vn-card" aria-live="polite"></div>
        <div class="rls-vn-place"></div>
        <div class="rls-vn-got" aria-live="polite"></div>
        <div class="rls-vn-info" aria-hidden="true"></div>
        <div class="rls-vn-fight" aria-hidden="true"></div>
        <div class="rls-vn-where"></div>
        <div class="rls-vn-top">
            <span class="rls-vn-hud"></span>
            <span class="rls-vn-ctrl">
                ${B('rls-vn-solo', 'fa-arrow-left-long', 'novel_return')}
                ${B('rls-vn-prev', 'fa-chevron-left', 'novel_prev')}
                ${B('rls-vn-next2', 'fa-chevron-right', 'novel_next')}
                ${B('rls-vn-regen', 'fa-rotate-right', 'novel_regen')}
                ${B('rls-vn-stop', 'fa-stop', 'novel_stop')}
                <i class="rls-vn-sep s1" aria-hidden="true"></i>
                <button type="button" class="rls-vn-auto" aria-pressed="false" data-tip="${escapeHtml(t('novel_auto'))}" aria-label="${escapeHtml(t('novel_auto'))}"><i class="fa-solid fa-forward-step"></i></button>
                ${B('rls-vn-hide', 'fa-eye-slash', 'novel_hide_ui')}
                <i class="rls-vn-sep s2" aria-hidden="true"></i>
                <button type="button" class="rls-vn-logbtn" data-tip="${escapeHtml(t('scene_log'))}" aria-label="${escapeHtml(t('scene_log'))}"><i class="fa-solid fa-scroll"></i><span>${escapeHtml(t('scene_log'))}</span></button>
                ${lensOk() ? B('rls-vn-cgbtn', 'fa-camera', 'cg_make') + `<button type="button" class="rls-vn-membtn" data-tip="${escapeHtml(t('cg_memories'))}" aria-label="${escapeHtml(t('cg_memories'))}"><i class="fa-solid fa-images"></i><span>${escapeHtml(t('cg_memories'))}</span></button>` : ''}
            </span>
            ${B('rls-vn-close', 'fa-xmark', 'novel_exit')}
        </div>
        <div class="rls-vn-barks" aria-live="polite" hidden></div>
        <div class="rls-vn-choices" hidden></div>
        <button type="button" class="rls-vn-box">
            <span class="rls-vn-paper" aria-hidden="true"></span>
            <span class="rls-vn-frame" aria-hidden="true"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></span>
            <span class="rls-vn-orn" aria-hidden="true"></span>
            <span class="rls-vn-vine l" aria-hidden="true">${VN_VINE}</span><span class="rls-vn-vine r" aria-hidden="true">${VN_VINE}</span>
            <span class="rls-vn-marks" aria-hidden="true">${vnFlower(9)}${vnFlower(13)}${vnFlower(9)}</span><span class="rls-vn-scroll" aria-hidden="true"></span>
            <span class="rls-vn-plate"></span>
            <span class="rls-vn-face" aria-hidden="true"></span>
            <span class="rls-vn-text"></span>
            <span class="rls-vn-foot"><span class="rls-vn-voice" role="button" tabindex="0" hidden><i class="fa-solid fa-volume-high" aria-hidden="true"></i></span><span class="rls-vn-loot" role="button" tabindex="0" hidden><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i></span><span class="rls-vn-count"></span><span class="rls-vn-next">▼</span></span>
            <span class="rls-vn-autobar" aria-hidden="true"></span>
        </button>
        <div class="rls-vn-pending" aria-live="polite" hidden></div>
        <form class="rls-vn-say">
            <textarea rows="1" class="rls-vn-input" placeholder="${escapeHtml(t('novel_say'))}" aria-label="${escapeHtml(t('novel_say'))}"></textarea>
            <button type="submit" class="rls-vn-send" title="${escapeHtml(t('novel_send'))}" aria-label="${escapeHtml(t('novel_send'))}"><i class="fa-solid fa-paper-plane"></i></button>
        </form>
        <div class="rls-vn-log" hidden><div class="rls-vn-logtitle">${escapeHtml(t('scene_log'))}</div><div class="rls-vn-loglist"></div></div>`;
    const $q = sel => ov.querySelector(sel);
    const box = $q('.rls-vn-box'), plate = $q('.rls-vn-plate'), txt = $q('.rls-vn-text'), count = $q('.rls-vn-count');
    const stage = $q('.rls-vn-stage'), input = $q('.rls-vn-input'), choices = $q('.rls-vn-choices'), log = $q('.rls-vn-log'), list = $q('.rls-vn-loglist');
    const atmoEl = $q('.rls-vn-atmo'), barksEl = $q('.rls-vn-barks'), autoBar = $q('.rls-vn-autobar'), autoBtn = $q('.rls-vn-auto');
    // follow: the reader is with the newest message, so a new one is played as it comes;
    // reading back in the log or with ← stops that until they come back to the newest
    const N = uiState.novel = { ov, steps: [], start: new Map(), idx: -1, sprites: {}, bg: '', timer: null, follow: true, waitReply: 0, back: NOVEL_BACK, tried: new Set(), ahead: false, got: null, barksOpen: null, autoOn: false, autoTimer: 0, autoWaitVoice: false, logVoiceK: -1, flashTimer: 0 };
    const me = () => getContext().name1 || name1;
    const loadSprites = async () => {
        const people = [...new Set(N.steps.filter(x => x.who !== '-' && x.who !== me()).map(x => x.who))].filter(w => !(w in N.sprites));
        if (!people.length) return;
        await Promise.all(people.map(async w => { N.sprites[w] = await spritesOf(w); }));
        if (uiState.novel === N) show(N.idx, true);
    };
    // the stage counts the people of this reply and the one before it, so the cast does not grow forever
    const windowStart = k => {
        const mid = N.steps[k] && N.steps[k].mid;
        const ids = [...N.start.keys()];
        const at = ids.indexOf(mid);
        return at > 0 ? N.start.get(ids[at - 1]) : 0;
    };
    const setBg = bg => {
        if (bg === N.bg) return;
        N.bg = bg;
        $q('.rls-vn-bg').style.backgroundImage = bg && bg !== 'none' ? bg : '';
    };
    // the room of the line on screen; the live backdrop when that is the room you are in now
    const syncBg = () => {
        if (N.room) {
            const live = roomNow();
            if (live && N.room.key !== live.key) return;           // reading back: that moment's room stays
            if (!mapShownRoom() && roomPicCache.get(N.room.key)) return;   // the map shows nothing: the room's own picture stays
        }
        setBg(sceneBackdrop());
    };
    const placeText = r => r ? [r.room, r.loc && r.loc !== r.room ? r.loc : ''].filter(Boolean).join(' · ') : '';
    const showPlace = () => {
        const el = $q('.rls-vn-place');
        const txt = settings.novelPlace !== false && N.room ? placeText(N.room) : '';
        el.innerHTML = txt ? `<em>${escapeHtml(t('novel_place'))}</em><span>${escapeHtml(txt)}</span>` : '';
    };
    // a new place: the screen darkens, the picture changes, the name comes up for a moment
    const goToRoom = async (r, passage) => {
        N.room = r;
        const live = roomNow();
        const tok = N.roomTok = (N.roomTok || 0) + 1;
        if (!passage || settings.novelPlace === false) {
            const here = live && live.key === r.key;
            setBg((here && mapShownRoom()) || (await roomPicture(r)) || (here ? sceneBackdrop() : N.bg));
            showPlace();
            return;
        }
        ov.classList.add('travel');
        const here = live && live.key === r.key;
        const pic = (here && mapShownRoom()) || (await roomPicture(r)) || (here ? sceneBackdrop() : '');
        await new Promise(res => setTimeout(res, 480));
        if (uiState.novel !== N || tok !== N.roomTok) return;
        if (pic) setBg(pic);
        showPlace();
        const card = $q('.rls-vn-card');
        card.innerHTML = `${r.loc && r.loc !== r.room ? `<div class="rls-vn-card-place">${escapeHtml(r.loc)}</div>` : ''}<div class="rls-vn-card-name">${escapeHtml(r.room)}</div><div class="rls-vn-card-line"></div>`;
        card.classList.remove('show'); void card.offsetWidth; card.classList.add('show');
        setTimeout(() => { if (tok === N.roomTok) ov.classList.remove('travel'); }, 160);
        clearTimeout(N.cardTimer);
        N.cardTimer = setTimeout(() => card.classList.remove('show'), 2400);
    };
    const roomFor = k => {
        const st0 = N.steps[k];
        if (!st0) return;
        const r = roomOfMid(st0.mid);
        if (!r) { if (!N.room) showPlace(); return; }
        if (!N.room) { goToRoom(r, false); return; }
        if (r.key !== N.room.key) goToRoom(r, true);
    };
    // the speaker's portrait in the box: for those without sprites, or always
    const faceFor = st0 => {
        const el = $q('.rls-vn-face');
        let pic = '';
        if (st0 && st0.who !== '-' && settings.novelFace !== 'never') {
            const hasSprite = !!(N.sprites[st0.who] && N.sprites[st0.who].length);
            if (settings.novelFace === 'always' || !hasSprite) {
                if (st0.user) pic = user_avatar ? `/thumbnail?type=persona&file=${encodeURIComponent(user_avatar)}` : '';
                else pic = partFace(st0.who).pic || '';
            }
        }
        box.classList.toggle('face', !!pic);
        if (!pic) { el.innerHTML = ''; delete el.dataset.src; return; }
        if (el.dataset.src !== pic) { el.dataset.src = pic; el.innerHTML = `<img src="${escapeHtml(pic)}" alt="" draggable="false">`; }
    };
    // the suite's windows over the novel; while one is open the novel waits under it
    const hudBuild = () => {
        const bar = $q('.rls-vn-hud');
        const list = settings.novelHud !== false ? HUD.filter(h => { try { return h.ok(); } catch (e) { return false; } }) : [];
        const sig = list.map(h => h.id).join(',');
        if (bar.dataset.sig === sig) return;
        bar.dataset.sig = sig;
        bar.innerHTML = list.map(h => `<button type="button" class="rls-vn-hudbtn" data-hud="${escapeHtml(h.id)}" data-tip="${escapeHtml(t(h.key))}" aria-label="${escapeHtml(t(h.key))}"><i class="fa-solid ${h.icon}"></i><span>${escapeHtml(t(h.key))}</span></button>`).join('');
    };
    $q('.rls-vn-hud').addEventListener('click', e => {
        const b0 = e.target.closest('[data-hud]');
        if (!b0) return;
        e.stopPropagation();
        const h = HUD.find(x => x.id === b0.dataset.hud);
        if (!h) return;
        ov.classList.add('under');
        try { h.go(); } catch (err) { console.warn('[Living Scene] novel: open', err); }
        let seen = false, ticks = 0;
        clearInterval(N.underTimer);
        N.underTimer = setInterval(() => {
            ticks++;
            const open = hudSomethingOpen();
            if (open) seen = true;
            if ((seen && !open) || (!seen && ticks > 6) || uiState.novel !== N) {
                clearInterval(N.underTimer);
                if (uiState.novel === N) { ov.classList.remove('under'); syncBg(); box.focus({ preventScroll: true }); }
            }
        }, 400);
    });
    N.look = () => {
        ov.className = ov.className.replace(/\b(box|size)-\S+/g, '').trim();
        ov.classList.add(`box-${settings.novelBox || 'parchment'}`, `size-${settings.novelSprite || 'large'}`);
        hudBuild(); showPlace(); faceFor(N.steps[N.idx]); infoSync(); fightSync(); plateSpan();
    };
    // the vines stand either side of the name plate, whatever its length
    const plateSpan = () => requestAnimationFrame(() => { if (uiState.novel === N) ov.style.setProperty('--rls-plate-half', (plate.getBoundingClientRect().width / 2 + 2) + 'px'); });
    const atmoSync = (sc) => {
        if (!atmoEl) return;
        const fx = atmoEl.querySelector('.rls-vn-atmo-fx');
        const flashEl = atmoEl.querySelector('.rls-vn-atmo-flash');
        const enabled = settings.novelAtmo !== false;
        const hasContext = !!(sc || N.room);
        if (!enabled || !hasContext) {
            if (atmoEl.dataset.sig) {
                atmoEl.dataset.sig = '';
                delete atmoEl.dataset.phase;
                delete atmoEl.dataset.precip;
                atmoEl.classList.remove('indoors', 'warm', 'foggy');
                if (fx) fx.innerHTML = '';
                clearTimeout(N.flashTimer); N.flashTimer = 0;
            }
            return;
        }
        const s = parseNovelAtmo(sc, N.room ? N.room.room : '');
        const sig = JSON.stringify([s.phase, s.precip, s.fog, s.intensity, s.wind, s.indoors, s.warm]);
        if (atmoEl.dataset.sig === sig) return;
        atmoEl.dataset.sig = sig;
        atmoEl.dataset.phase = s.phase;
        atmoEl.dataset.precip = s.precip;
        atmoEl.classList.toggle('indoors', s.indoors);
        atmoEl.classList.toggle('warm', s.warm);
        atmoEl.classList.toggle('foggy', s.fog);
        clearTimeout(N.flashTimer); N.flashTimer = 0;
        if (!fx) return;
        fx.innerHTML = '';
        const rnd = (a, b) => a + Math.random() * (b - a);
        const frag = document.createDocumentFragment();
        const kCount = s.intensity === 'heavy' ? 1.35 : s.intensity === 'light' ? 0.65 : 1;
        if (s.precip === 'rain' || s.precip === 'storm') {
            const total = s.indoors ? 14 : Math.round((s.precip === 'storm' ? 40 : 28) * kCount);
            const skew = s.wind === 'strong' ? -14 : -7;
            for (let i = 0; i < total; i++) {
                const b = document.createElement('b');
                const near = i % 3 === 0;
                const lane = ((i + Math.random() * 0.85) / total) * 104 - 2;
                const dur = near ? rnd(0.55, 0.85) : rnd(0.85, 1.35);
                const h = near ? rnd(34, 58) : rnd(20, 36);
                b.className = 'rls-atmo-drop' + (near ? ' near' : '');
                b.style.cssText = `left:${lane.toFixed(2)}%;height:${h.toFixed(0)}px;--skew:${skew}deg;animation-duration:${dur.toFixed(2)}s;animation-delay:-${rnd(0, 1.6).toFixed(2)}s;`;
                frag.appendChild(b);
            }
            if (s.precip === 'storm' && !s.indoors && flashEl) {
                const tickFlash = () => {
                    if (uiState.novel !== N || !atmoEl || atmoEl.dataset.precip !== 'storm') return;
                    if (!document.hidden && !ov.classList.contains('cg-on')) {
                        flashEl.classList.remove('fire');
                        void flashEl.offsetWidth;
                        flashEl.classList.add('fire');
                    }
                    N.flashTimer = setTimeout(tickFlash, 14000 + Math.random() * 12000);
                };
                N.flashTimer = setTimeout(tickFlash, 6000 + Math.random() * 8000);
            }
        } else if (s.precip === 'snow' && !s.indoors) {
            const total = Math.round(28 * kCount);
            for (let i = 0; i < total; i++) {
                const b = document.createElement('b');
                const near = i % 4 === 0;
                const lane = ((i + Math.random() * 0.85) / total) * 104 - 2;
                const sz = near ? rnd(4.5, 7) : rnd(2.5, 4.5);
                const dur = near ? rnd(6, 9.5) : rnd(9.5, 14);
                const dx = (s.wind === 'strong' ? 12 : 4) * (Math.random() < 0.5 ? -1 : 1);
                b.className = 'rls-atmo-flake' + (near ? ' near' : '');
                b.style.cssText = `left:${lane.toFixed(2)}%;width:${sz.toFixed(1)}px;height:${sz.toFixed(1)}px;--dx:${dx.toFixed(1)}vw;animation-duration:${dur.toFixed(2)}s;animation-delay:-${rnd(0, 12).toFixed(2)}s;`;
                frag.appendChild(b);
            }
        } else {
            const total = s.warm ? 14 : 10;
            for (let i = 0; i < total; i++) {
                const b = document.createElement('b');
                const lane = ((i + Math.random() * 0.85) / total) * 96 + 2;
                const sz = rnd(2.2, 4.4);
                const dur = rnd(9, 16);
                const dx = rnd(-4, 4);
                b.className = 'rls-atmo-mote';
                b.style.cssText = `left:${lane.toFixed(2)}%;top:${rnd(35, 92).toFixed(1)}%;width:${sz.toFixed(1)}px;height:${sz.toFixed(1)}px;--dx:${dx.toFixed(1)}vw;animation-duration:${dur.toFixed(2)}s;animation-delay:-${rnd(0, 10).toFixed(2)}s;`;
                frag.appendChild(b);
            }
        }
        fx.appendChild(frag);
    };
    // the small plate in the corner: time, day, place, weather — each one only if wanted and known
    const infoSync = () => {
        const el = $q('.rls-vn-info');
        const want = settings.novelInfo || {};
        let sc = null;
        try { sc = window.RPG && window.RPG.scene && window.RPG.scene.available !== false && typeof window.RPG.scene.get === 'function' ? window.RPG.scene.get() : null; } catch (e) { sc = null; }
        /* what the bridge leaves out (an older Scene Card, or its record missing a field) is read
           from the Scene Card's own record in the chat, the newest one that has a time or a date */
        if (!sc || !sc.time || !sc.weather || !sc.date) {
            const chat = getContext().chat || [];
            for (let i = chat.length - 1; i >= 0 && i >= chat.length - 40; i--) {
                const d = chat[i] && chat[i].extra && chat[i].extra.rpg_info_box;
                if (!d || typeof d !== 'object' || !(d.time || d.date)) continue;
                sc = Object.assign({}, sc || {});
                ['time', 'date', 'weather', 'location'].forEach(k => { if (!sc[k] && typeof d[k] === 'string' && d[k].trim()) sc[k] = d[k].trim(); });
                break;
            }
        }
        atmoSync(sc);
        const time = want.time !== false && sc && sc.time ? String(sc.time) : '';
        // the date as the Scene Card wrote it (its "day" is only the first number in that date: 3 March was "Day 3")
        const day = want.date !== false && sc ? String(sc.date || (sc.day ? t('info_day_n', { n: sc.day }) : '')) : '';
        let wp = null;
        try { const w = window.RPG && window.RPG.world && window.RPG.world.get ? window.RPG.world.get() : null; if (w && w.from === 'scene' && w.place) wp = String(w.place); } catch (e) { wp = null; }
        // the newer of a move on the Map and the story's change of place (window.RPG.world); as before otherwise
        const place = want.place !== false ? (wp || (N.room ? placeText(N.room) : (sc && sc.location ? String(sc.location) : ''))) : '';
        const wx = want.weather !== false && sc && sc.weather ? String(sc.weather) : '';
        const sig = [time, day, place, wx].join('|');
        ov.classList.toggle('info-place', !!place);
        if (el.dataset.sig === sig) return;
        el.dataset.sig = sig;
        const sep = '<span class="rls-vn-info-sep"></span>';
        const bits = [];
        if (time || day) bits.push(`<span class="rls-vn-info-moon">${vnMoon(time)}</span><span class="rls-vn-info-t">${time ? `<b>${escapeHtml(time)}</b>` : ''}${day ? `<i>${escapeHtml(day)}</i>` : ''}</span>`);
        if (place) bits.push(`<span class="rls-vn-info-place">${escapeHtml(place)}</span>`);
        if (wx) bits.push(`<span class="rls-vn-info-wx">${VN_CLOUD}<span>${escapeHtml(wx)}</span></span>`);
        el.innerHTML = bits.length ? `<div class="rls-vn-info-row">${bits.join(sep)}</div>` : '';
    };
    // RPG Vitals' bars: yours on the left, the enemies on the right — in a fight, or always
    const fightSync = () => {
        const el = $q('.rls-vn-fight');
        const V = window.RPG && window.RPG.vitals;
        let mine = null, foes = [], meters = {};
        try {
            if (settings.novelFight !== 'off' && V && V.available && (!V.isEnabled || V.isEnabled())) {
                foes = typeof V.getEnemies === 'function' ? V.getEnemies() : [];
                meters = typeof V.meters === 'function' ? V.meters() : {};
                if (settings.novelFight === 'always' || foes.length) mine = V.getHp ? V.getHp() : null;
            }
        } catch (e) { mine = null; foes = []; }
        if (!mine) foes = [];
        const show = settings.novelFightShow || {};
        const extra = [];
        try {
            if (mine && show.food && meters.hunger && V.getHunger) extra.push(['food', V.getHunger(), 100]);
            if (mine && show.fatigue && meters.fatigue && V.getFatigue) extra.push(['fatigue', V.getFatigue(), 100]);
            if (mine && show.mana && meters.mana && V.getMana) extra.push(['mana', V.getMana(), 100]);
        } catch (e) { /* a meter that is not there */ }
        const hpOn = show.hp !== false;
        const sig = JSON.stringify([mine, foes, extra, hpOn]);
        ov.classList.toggle('fight-on', !!mine);
        if (el.dataset.sig === sig) return;
        el.dataset.sig = sig;
        if (!mine) { el.innerHTML = ''; return; }
        const pct = (a, b) => Math.max(0, Math.min(100, Math.round((Number(a) || 0) / (Number(b) || 1) * 100)));
        const bar = (kind, v, max, label) => `<span class="rls-vn-bar ${kind}"><i style="width:${pct(v, max)}%"></i><b>${label}</b></span>`;
        const medal = (pic, name) => `<span class="rls-vn-medal">${safeImg(pic) ? `<img src="${escapeHtml(safeImg(pic))}" alt="" draggable="false">` : `<span>${escapeHtml(String(name || '?').trim().slice(0, 1).toUpperCase())}</span>`}</span>`;
        const meIcon = user_avatar ? `/thumbnail?type=persona&file=${encodeURIComponent(user_avatar)}` : '';
        const myBars = (hpOn ? [bar('hp', mine.hp, mine.max, `${Math.round(mine.hp)} / ${Math.round(mine.max)}`)] : [])
            .concat(extra.map(([k, v]) => bar(k, v, 100, `${t('fight_' + k)} ${Math.round(Number(v) || 0)}`)));
        const meHtml = `<div class="rls-vn-fighter l">${medal(meIcon, me())}<span class="rls-vn-fbody"><span class="rls-vn-fname">${escapeHtml(me() || t('fight_you'))}</span>${myBars.join('')}</span></div>`;
        const foeHtml = foes.slice(0, 4).map(f => `<div class="rls-vn-fighter r">${medal('', f.name)}<span class="rls-vn-fbody"><span class="rls-vn-fname">${escapeHtml(f.name)}</span>${bar('hp', f.hp, f.max, `${Math.round(f.hp)} / ${Math.round(f.max)}`)}</span></div>`).join('');
        el.innerHTML = `<div class="rls-vn-fside l">${meHtml}</div><div class="rls-vn-fside r">${foeHtml}</div>`;
    };
    const syncChoices = () => {
        const atEnd = N.idx >= N.steps.length - 1;
        const id = (getContext().chat || []).length - 1;
        const panel = atEnd && !stBusy() ? document.querySelector(`#chat .mes[mesid="${id}"] .rpg-choices`) : null;
        const opts = panel ? [...panel.querySelectorAll('.rpg-choice:not([disabled])')] : [];
        const ask = panel ? panel.querySelector('.rpg-choices-ask') : null;
        const sig = opts.map(o => o.textContent.trim()).join('|') + (ask ? '|ask' : '');
        if (choices.dataset.sig === sig && (!!sig === !choices.hidden)) return;
        choices.dataset.sig = sig;
        choices.innerHTML = '';
        opts.forEach(o => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'rls-vn-choice';
            const key = o.querySelector('.rpg-choice-key'), text = o.querySelector('.rpg-choice-text');
            b.innerHTML = `<span class="k">${escapeHtml(key ? key.textContent : '')}</span><span class="q" aria-hidden="true">${vnFlower(16)}</span><span>${escapeHtml(text ? text.textContent : o.textContent)}</span>`;
            b.addEventListener('click', e => { e.stopPropagation(); if (stBusy()) { toastr.info(t('novel_busy')); return; } o.click(); choices.hidden = true; });
            choices.appendChild(b);
        });
        if (!opts.length && ask) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'rls-vn-choice ask';
            b.innerHTML = `<i class="fa-solid fa-shoe-prints"></i> <span>${escapeHtml(t('novel_ask'))}</span>`;
            b.addEventListener('click', e => { e.stopPropagation(); ask.click(); });
            choices.appendChild(b);
        }
        choices.hidden = !choices.children.length;
        ov.classList.toggle('has-choices', !choices.hidden);
        if (!choices.hidden && N.autoOn) clearAutoTimer();
    };
    const syncBar = () => {
        hudBuild(); infoSync(); fightSync();
        const busy = stBusy();
        const ex = exploring();
        ov.classList.toggle('explore', !!ex);
        $q('.rls-vn-where').textContent = ex ? ex.where : '';
        $q('.rls-vn-solo').hidden = !ex;
        $q('.rls-vn-stop').hidden = !busy;
        const lastId = lastReplyId(), lastMes = (getContext().chat || []).length - 1;
        const canSwipe = !busy && lastId >= 0 && lastId === lastMes && !getContext().chat[lastId].is_user;
        $q('.rls-vn-prev').hidden = !canSwipe || !((getContext().chat[lastId].swipe_id || 0) > 0);
        $q('.rls-vn-next2').hidden = !canSwipe;
        $q('.rls-vn-regen').hidden = busy || lastMes < 0;
        // while the reply is being written, or split for the scene, there is nothing to send to:
        // the field is locked and the send seal turns
        const wait = busy || N.waitReply > 0;
        $q('.rls-vn-send').disabled = wait;
        $q('.rls-vn-say').classList.toggle('wait', wait);
        input.readOnly = wait;
        input.placeholder = t(wait ? 'novel_wait' : 'novel_say');
    };
    /* (1.9.0) A CG — a scene drawn by Character Lens for this message — fills the whole screen while
       the novel is on that message: the characters step aside, the text box stays over it. */
    N.cg = new Map();              // message id → picture | null (looked up once)
    const cgLayer = $q('.rls-vn-cg');
    const cgSync = (mid) => {
        if (mid == null || !lensOk()) { ov.classList.remove('cg-on'); return; }
        if (N.cg.has(mid)) {
            const url = N.cg.get(mid);
            if (url) {
                const css = `url("${String(url).replace(/["\\\n\r]/g, '')}")`;
                if (cgLayer.dataset.mid !== String(mid)) { cgLayer.dataset.mid = String(mid); cgLayer.style.backgroundImage = css; cgLayer.classList.remove('in'); void cgLayer.offsetWidth; cgLayer.classList.add('in'); }
                ov.classList.add('cg-on');
            } else ov.classList.remove('cg-on');
            ov.classList.toggle('cg-drawing', !!window.RPG.lens.drawing(mid));
            return;
        }
        N.cg.set(mid, null);
        window.RPG.lens.sceneFor(mid).then(url => {
            if (uiState.novel !== N) return;
            N.cg.set(mid, safeCg(url));
            const cur = N.steps[N.idx];
            if (cur && cur.mid === mid) cgSync(mid);
        }).catch(() => {});
    };
    N.onLensScene = (e) => {
        const mid = Number(e && e.detail && e.detail.mesId);
        if (!Number.isInteger(mid)) return;
        N.cg.delete(mid);
        const cur = N.steps[N.idx];
        if (cur && cur.mid === mid) cgSync(mid);
        if (N.memOpen) memRender();
    };
    document.addEventListener('rpg:lens-scene', N.onLensScene);
    const hideBtn = $q('.rls-vn-hide');
    const clearAutoTimer = () => {
        clearTimeout(N.autoTimer); N.autoTimer = 0;
        N.autoWaitVoice = false;
        if (autoBar) { autoBar.style.transition = 'none'; autoBar.style.transform = 'scaleX(0)'; }
    };
    const canAutoAdvance = () => {
        if (!N.autoOn || uiState.novel !== N || document.hidden) return false;
        if (!log.hidden || !mem.hidden || ov.querySelector('.rls-vn-mem-view')) return false;
        if (ov.classList.contains('under') || ov.classList.contains('ui-hidden') || !choices.hidden) return false;
        if (document.activeElement === input) return false;
        return N.idx >= 0 && N.idx < N.steps.length - 1;
    };
    const autoStep = () => {
        clearAutoTimer();
        if (!canAutoAdvance()) return;
        show(N.idx + 1, false, true);
    };
    const scheduleAuto = () => {
        clearAutoTimer();
        if (!canAutoAdvance()) return;
        const st0 = N.steps[N.idx];
        const voicedNow = voiceEl.classList.contains('busy') || voiceEl.classList.contains('on') || (settings.voiceAuto && voiceCanSpeak(st0));
        if (voicedNow) {
            N.autoWaitVoice = true;
            return;
        }
        const plain = voiceText((st0.parts || []).map(x => x.text).join(' '));
        const ms = Math.max(2200, Math.min(11000, 1400 + plain.length * 48));
        if (autoBar && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
            autoBar.style.transition = 'none';
            autoBar.style.transform = 'scaleX(0)';
            void autoBar.offsetWidth;
            autoBar.style.transition = `transform ${ms}ms linear`;
            autoBar.style.transform = 'scaleX(1)';
        }
        N.autoTimer = setTimeout(autoStep, ms);
    };
    const setAuto = on => {
        const nextOn = !!on;
        if (N.autoOn === nextOn && !nextOn) { clearAutoTimer(); return; }
        N.autoOn = nextOn;
        ov.classList.toggle('auto-on', nextOn);
        autoBtn.classList.toggle('on', nextOn);
        autoBtn.setAttribute('aria-pressed', nextOn ? 'true' : 'false');
        const lab = t(nextOn ? 'novel_auto_on' : 'novel_auto');
        autoBtn.dataset.tip = lab; autoBtn.setAttribute('aria-label', lab);
        if (nextOn) scheduleAuto(); else clearAutoTimer();
    };
    const setUiHidden = on => {
        const hide = !!on;
        ov.classList.toggle('ui-hidden', hide);
        hideBtn.classList.toggle('on', hide);
        if (hide) clearAutoTimer();
        else if (N.autoOn) scheduleAuto();
    };
    autoBtn.addEventListener('click', e => { e.stopPropagation(); setAuto(!N.autoOn); });
    hideBtn.addEventListener('click', e => { e.stopPropagation(); setUiHidden(!ov.classList.contains('ui-hidden')); });
    ov.addEventListener('click', e => {
        if (!ov.classList.contains('ui-hidden')) return;
        e.preventDefault();
        e.stopPropagation();
        setUiHidden(false);
    }, true);
    const syncBarks = () => {
        if (!barksEl) return;
        const cur = N.steps[N.idx];
        if (!cur) { barksEl.hidden = true; barksEl.dataset.sig = ''; barksEl.innerHTML = ''; return; }
        const msg = (getContext().chat || [])[cur.mid];
        const barks = (msg && msg.extra && Array.isArray(msg.extra.rls_barks) && (msg.extra.rls_swipe ?? 0) === (msg.swipe_id ?? 0))
            ? msg.extra.rls_barks : [];
        if (!barks.length) { barksEl.hidden = true; barksEl.dataset.sig = ''; barksEl.innerHTML = ''; return; }
        const expanded = N.barksOpen === null ? window.innerWidth > 700 : !!N.barksOpen;
        const sig = JSON.stringify([cur.mid, msg?.swipe_id ?? 0, expanded, barks.map(b => [b.name, b.kind, b.text, b.action || ''])]);
        barksEl.hidden = false;
        if (barksEl.dataset.sig === sig) return;
        barksEl.dataset.sig = sig;
        if (!expanded) {
            const seen = new Set(), avas = [];
            barks.forEach(b => { if (b && b.name && !seen.has(b.name) && avas.length < 3) { seen.add(b.name); avas.push(avatarHtml(b.name)); } });
            barksEl.innerHTML = `<button type="button" class="rls-vn-barks-pill" aria-expanded="false" title="${escapeHtml(t('novel_barks_pill', { n: barks.length }))}"><span class="rls-vn-barks-avas">${avas.join('')}</span><span>${escapeHtml(t('novel_barks_pill', { n: barks.length }))}</span></button>`;
            return;
        }
        const cards = barks.map((b, i) => {
            const think = b.kind === 'think', whisper = b.kind === 'whisper';
            let hue = 0; for (const ch of String(b.name || '')) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
            return `<div class="rls-vn-bark${think ? ' think' : ''}${whisper ? ' whisper' : ''}" data-i="${i}" style="--rls-hue:${hue}">
                <div class="rls-vn-bark-head">${avatarHtml(b.name)}<span class="rls-vn-bark-name">${escapeHtml(b.name)}${think ? ' 💭' : ''}${whisper ? ' 🗨' : ''}</span><span class="rls-vn-bark-acts"><button type="button" class="rls-vn-bark-reply" title="${escapeHtml(t('bark_reply_title', { name: b.name }))}" aria-label="${escapeHtml(t('bark_reply_title', { name: b.name }))}"><i class="fa-solid fa-comment"></i></button><button type="button" class="rls-vn-bark-regen" title="${escapeHtml(t('bark_regen_title'))}" aria-label="${escapeHtml(t('bark_regen_title'))}"><i class="fa-solid fa-rotate"></i></button><button type="button" class="rls-vn-bark-del" title="${escapeHtml(t('bark_del_title'))}" aria-label="${escapeHtml(t('bark_del_title'))}"><i class="fa-solid fa-xmark"></i></button></span></div>
                ${b.action ? `<div class="rls-vn-bark-act">*${escapeHtml(b.action)}*</div>` : ''}
                <div class="rls-vn-bark-txt">${think ? '<i>' : ''}${miniMd(b.text)}${think ? '</i>' : ''}</div>
            </div>`;
        }).join('');
        barksEl.innerHTML = `<div class="rls-vn-barks-head"><button type="button" class="rls-vn-barks-min" aria-expanded="true" title="${escapeHtml(t('novel_barks_hide'))}" aria-label="${escapeHtml(t('novel_barks_hide'))}"><i class="fa-solid fa-chevron-right"></i></button></div><div class="rls-vn-barks-list">${cards}</div>`;
    };
    N.syncBarks = syncBarks;
    barksEl.addEventListener('click', e => {
        e.stopPropagation();
        if (e.target.closest('.rls-vn-barks-pill')) { N.barksOpen = true; syncBarks(); return; }
        if (e.target.closest('.rls-vn-barks-min')) { N.barksOpen = false; syncBarks(); return; }
        const card = e.target.closest('.rls-vn-bark');
        if (!card) return;
        const i = Number(card.dataset.i);
        const cur = N.steps[N.idx];
        const msg = cur ? (getContext().chat || [])[cur.mid] : null;
        const b = msg && msg.extra && Array.isArray(msg.extra.rls_barks) ? msg.extra.rls_barks[i] : null;
        if (!b) return;
        if (e.target.closest('.rls-vn-bark-reply')) {
            setAuto(false);
            const isNpc = !characters.some(c => c.name === b.name);
            let quote = '';
            if (settings.quoteReply && b.text && b.kind !== 'think') {
                const qt = String(b.text).slice(0, 160).replace(/\|/g, '¦');
                quote = settings.language === 'ru'
                    ? `(${b.name}${b.kind === 'whisper' ? ', шёпотом' : ''}: «${qt}») `
                    : `(${b.name}${b.kind === 'whisper' ? ', whispering' : ''}: "${qt}") `;
            }
            const addr = isNpc
                ? (settings.language === 'ru' ? `*обращаясь к ${b.name}* ` : `*turning to ${b.name}* `)
                : `${b.name}, `;
            const curVal = input.value ? input.value + ' ' : '';
            input.value = curVal + quote + addr;
            fit();
            input.focus({ preventScroll: true });
            input.setSelectionRange(input.value.length, input.value.length);
            return;
        }
        if (e.target.closest('.rls-vn-bark-regen')) {
            card.classList.add('busy');
            regenOneBark(cur.mid, i);
            return;
        }
        if (e.target.closest('.rls-vn-bark-del')) {
            msg.extra.rls_barks.splice(i, 1);
            saveScene();
            renderBarks(cur.mid);
            updateInjection();
            syncBarks();
        }
    });
    const show = (k, quiet = false, byHand = false) => {
        syncBg(); syncBar();
        if (!N.steps.length) {
            N.idx = -1;
            plate.textContent = '…';
            txt.className = 'rls-vn-text narr';
            txt.textContent = stBusy() ? '' : t('novel_empty');
            count.textContent = '';
            ov.classList.add('narr');
            box.classList.toggle('waiting', stBusy());
            syncChoices();
            return;
        }
        k = Math.max(0, Math.min(k, N.steps.length - 1));
        const moved = k !== N.idx;
        N.idx = k;
        if (byHand) N.follow = N.steps[k].mid === N.steps[N.steps.length - 1].mid;
        const st0 = N.steps[k];
        const narr = st0.who === '-';
        const ws = windowStart(k);
        const at = stageTo(stage, N.steps.slice(ws, k + 1), k - ws, N.sprites, me());
        let hue = 0; for (const ch of String(st0.who)) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
        ov.style.setProperty('--rls-hue', hue);
        ov.classList.toggle('narr', narr);
        ov.classList.toggle('mine', !!st0.user);
        box.classList.toggle('r', !narr && (st0.user || (at != null && at > 55)));
        plate.textContent = narr ? '…' : st0.who;
        plateSpan();
        txt.className = `rls-vn-text ${st0.kind}`;
        txt.innerHTML = stepHtml(st0);
        if (moved && !quiet) { txt.classList.remove('in'); void txt.offsetWidth; txt.classList.add('in'); }
        faceFor(st0);
        roomFor(k);
        cgSync(st0.mid);
        const end = k === N.steps.length - 1;
        box.classList.toggle('waiting', end && stBusy());
        box.classList.toggle('end', end);
        count.textContent = end ? '' : `${k + 1} / ${N.steps.length}`;
        syncSplitting(); syncLoot(); syncBarks();
        // a new line: what was being said stops; with «voice each line» on, the new one is said
        if (moved) { voiceStop(); if (!quiet && settings.voiceAuto && voiceCanSpeak(st0)) voiceSpeak(st0); }
        voiceSync();
        readAhead();
        list.querySelectorAll('.rls-vn-logrow.cur').forEach(x => x.classList.remove('cur'));
        const row = list.querySelector(`.rls-vn-logrow[data-k="${k}"]`); if (row) row.classList.add('cur');
        syncChoices();
        if (N.autoOn) scheduleAuto();
    };
    /* Reading back through the chat: the reply on screen and the next two are split by roles ahead of
       you, one at a time, so an old chat reads as a novel without pressing the button on each reply.
       Only what you actually reach is asked about; a reply that cannot be split is not asked twice. */
    const splitKey = id => { const m = getContext().chat[id]; return m ? `${id}#${m.swipe_id ?? 0}#${partsHash(m.mes)}` : ''; };
    const readAhead = async () => {
        if (N.ahead || uiState.novel !== N || N.idx < 0 || !N.steps[N.idx]) return;
        const ids = [...N.start.keys()];
        const from = ids.indexOf(N.steps[N.idx].mid);
        const todo = ids.slice(Math.max(0, from), from + 6).filter(id => novelNeedsSplit(id) && !N.tried.has(splitKey(id))).slice(0, 3);
        if (!todo.length) return;
        N.ahead = true;
        try {
            for (const id of todo) {
                if (uiState.novel !== N) return;
                N.tried.add(splitKey(id));
                syncSplitting();
                try { await askParts(id); } catch (e) { console.warn('[Living Scene] novel: reading ahead', e); }
            }
        } finally { N.ahead = false; if (uiState.novel === N) { syncSplitting(); readAhead(); } }
    };
    // the reply on screen is being split right now: a small quiet mark instead of the counter
    const syncSplitting = () => {
        const st1 = N.steps[N.idx];
        const m = st1 && getContext().chat[st1.mid];
        const busy = !!(m && partsBusy.has(`${getContext().chatId}#${st1.mid}#${m.swipe_id ?? 0}`));
        box.classList.toggle('splitting', busy);
        box.title = busy ? t('novel_splitting') : '';
    };
    N.syncSplitting = syncSplitting;
    /* RPG Engine's loupe for the reply on screen: the same button as in the chat, pressed for you —
       its search, its popup, its one search per reply. Only where the Engine has put one. */
    /* (1.10.0) the voice: a small speaker in the box's corner; pressed again while it speaks, it stops */
    const voiceEl = $q('.rls-vn-voice');
    const voiceSync = () => {
        const st1 = N.steps[N.idx];
        const can = voiceCanSpeak(st1);
        voiceEl.hidden = !can;
        const lab = t(voiceEl.classList.contains('on') || voiceEl.classList.contains('busy') ? 'voice_stop' : 'voice_btn');
        if (voiceEl.title !== lab) { voiceEl.title = lab; voiceEl.setAttribute('aria-label', lab); }
        list.querySelectorAll('.rls-vn-logvoice').forEach(b => {
            const k = Number(b.dataset.k);
            b.hidden = !voiceCanSpeak(N.steps[k]);
        });
    };
    N.voiceSync = voiceSync;
    const voiceGo = () => {
        if (voiceEl.classList.contains('on') || voiceEl.classList.contains('busy')) { voiceStop(); return; }
        N.logVoiceK = -1;
        voiceSpeak(N.steps[N.idx]);
    };
    N.onVoice = e => {
        const st2 = e && e.detail && e.detail.state;
        const forLog = N.logVoiceK >= 0;
        voiceEl.classList.toggle('busy', !forLog && st2 === 'load');
        voiceEl.classList.toggle('on', !forLog && st2 === 'play');
        list.querySelectorAll('.rls-vn-logvoice').forEach(b => {
            const hit = forLog && Number(b.dataset.k) === N.logVoiceK;
            b.classList.toggle('busy', hit && st2 === 'load');
            b.classList.toggle('on', hit && st2 === 'play');
        });
        if (st2 === 'idle') {
            N.logVoiceK = -1;
            if (N.autoOn && N.autoWaitVoice) {
                N.autoWaitVoice = false;
                clearTimeout(N.autoTimer);
                N.autoTimer = setTimeout(autoStep, 650);
            }
        }
        voiceSync();
    };
    document.addEventListener('rls:voice', N.onVoice);
    const lootEl = $q('.rls-vn-loot');
    const lootBtn = () => {
        const st1 = N.steps[N.idx];
        if (!st1 || st1.user) return null;
        return document.querySelector(`#chat .mes[mesid="${Number(st1.mid)}"] .rpg-loot-btn`);
    };
    const syncLoot = () => {
        const b0 = lootBtn();
        lootEl.hidden = !b0;
        if (!b0) return;
        const spent = b0.classList.contains('exhausted'), busy = b0.classList.contains('busy');
        lootEl.classList.toggle('spent', spent);
        lootEl.classList.toggle('busy', busy);
        const lab = t(spent ? 'novel_loot_spent' : busy ? 'novel_loot_busy' : 'novel_loot');
        if (lootEl.title !== lab) { lootEl.title = lab; lootEl.setAttribute('aria-label', lab); }
        lootEl.setAttribute('aria-disabled', spent || busy ? 'true' : 'false');
    };
    const lootGo = () => {
        const b0 = lootBtn();
        if (!b0 || b0.classList.contains('busy')) return;
        b0.click();
        syncLoot();
    };
    /* "Received": what reaches the backpack while you read (loot, a reward, coins) shows as a small plate
       in the novel's own style, gathered into one when several things come at once. What changes while a
       window of the suite is over the novel is your own doing there (buying, taking off) and is not announced. */
    const gotEl = $q('.rls-vn-got');
    const coinWord = n => settings.language === 'ru' ? (n % 10 === 1 && n % 100 !== 11 ? 'монета' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? 'монеты' : 'монет') : (n === 1 ? 'coin' : 'coins');
    const gotShow = () => {
        const q = N.gotQ; N.gotQ = null;
        if (!q || uiState.novel !== N) return;
        const bits = [...q.names.entries()].map(([nm, c]) => escapeHtml(nm) + (c > 1 ? ` ×${c}` : ''));
        if (q.coins > 0) bits.push(escapeHtml(settings.language === 'ru' ? t('got_coins', { n: q.coins, coins: coinWord(q.coins) }) : (q.coins === 1 ? '+1 coin' : t('got_coins', { n: q.coins }))));
        if (!bits.length) return;
        gotEl.innerHTML = `<em><i class="fa-solid fa-box-open"></i> ${escapeHtml(t('got_title'))}</em><span><span class="rls-got-t">${bits.join(' · ')}</span></span>`;
        gotEl.classList.remove('on'); void gotEl.offsetWidth; gotEl.classList.add('on');
        clearTimeout(N.gotOff);
        N.gotOff = setTimeout(() => gotEl.classList.remove('on'), 3800);
    };
    const gotTick = () => {
        const inv = window.RPG && window.RPG.inventory;
        if (!inv || !inv.available || typeof inv.list !== 'function') return;
        if (typeof inv.isEnabled === 'function' && !inv.isEnabled()) return;
        let items, coins;
        try { items = inv.list() || []; coins = typeof inv.getCoins === 'function' ? Number(inv.getCoins()) || 0 : 0; } catch (e) { return; }
        const chatId = getContext().chatId;
        const old = N.got;
        N.got = { chatId, ids: new Set(items.map(i => i.id)), coins };
        if (!old || old.chatId !== chatId || ov.classList.contains('under')) return;
        const fresh = items.filter(i => !old.ids.has(i.id));
        const dc = coins - old.coins;
        if (!fresh.length && dc <= 0) return;
        const q = N.gotQ || (N.gotQ = { names: new Map(), coins: 0 });
        fresh.forEach(i => { const nm = String(i.name || '').trim().slice(0, 60); if (nm) q.names.set(nm, (q.names.get(nm) || 0) + 1); });
        if (dc > 0) q.coins += dc;
        clearTimeout(N.gotWait);
        N.gotWait = setTimeout(gotShow, 600);   // what comes together is told together
    };
    gotTick();
    // the novel holds the last NOVEL_BACK messages; going back past the first one brings the ones before it
    const hasEarlier = () => (getContext().chat || []).length > N.back;
    const earlier = () => {
        if (!hasEarlier()) return false;
        N.back += NOVEL_BACK;
        refresh(null);          // keeps the line you were on (by its message and place in it)
        return true;
    };
    // rebuild from the chat; `playFrom` starts a reply from its beginning when the reader was waiting at the end
    const refresh = (playFrom = null) => {
        if (uiState.novel !== N) return;
        const cur = N.steps[N.idx];
        const curMid = cur ? cur.mid : null, curOff = cur ? N.idx - N.start.get(cur.mid) : 0;
        const tl = novelTimeline(N.back);
        N.steps = tl.steps; N.start = tl.start;
        list.innerHTML = (hasEarlier() ? `<button type="button" class="rls-vn-logrow rls-vn-earlier" data-earlier="1"><i class="fa-solid fa-angles-up"></i> ${escapeHtml(t('novel_earlier'))}</button>` : '') + N.steps.map((st0, k) => `<div class="rls-vn-logitem"><button type="button" class="rls-vn-logrow ${st0.kind}${st0.user ? ' mine' : ''}" data-k="${k}"><span class="rls-vn-logwho">${escapeHtml(st0.who === '-' ? '—' : st0.who)}</span><span class="rls-vn-logtext">${stepHtml(st0)}</span></button><button type="button" class="rls-vn-logvoice" data-k="${k}" title="${escapeHtml(t('voice_btn'))}" aria-label="${escapeHtml(t('voice_btn'))}"${voiceCanSpeak(st0) ? '' : ' hidden'}><i class="fa-solid fa-volume-high" aria-hidden="true"></i></button></div>`).join('');
        let k;
        const onMine = !!(cur && cur.user && playFrom != null && playFrom > cur.mid);   // you sent a line and wait: the answer to it plays
        if (playFrom != null && N.start.has(playFrom) && (N.follow || N.idx < 0 || onMine)) k = N.start.get(playFrom);
        else if (curMid != null && N.start.has(curMid)) k = Math.min(N.start.get(curMid) + curOff, N.steps.length - 1);
        else k = N.steps.length - 1;
        show(k, playFrom == null && k === N.idx);
        loadSprites();
    };
    N.refresh = refresh;
    N.syncBar = syncBar;
    const next = () => { if (!log.hidden || !mem.hidden) return; if (N.idx < N.steps.length - 1) show(N.idx + 1, false, true); else { N.follow = true; syncChoices(); if (choices.hidden) input.focus({ preventScroll: true }); } };   // never scroll SillyTavern's page under the novel
    const prev = () => { if (!log.hidden || !mem.hidden) return; if (N.autoOn) setAuto(false); if (N.idx === 0 && earlier() && N.idx > 0) { show(N.idx - 1, false, true); return; } if (N.idx > 0) show(N.idx - 1, false, true); };
    const toggleLog = on => { log.hidden = !on; $q('.rls-vn-logbtn').classList.toggle('on', on); if (on) { clearAutoTimer(); const row = list.querySelector('.cur'); if (row) { /* only the list scrolls: scrollIntoView moved the whole page and left a grey strip under it */ const lr = list.getBoundingClientRect(), rr = row.getBoundingClientRect(); list.scrollTop += (rr.top - lr.top) - (list.clientHeight - rr.height) / 2; } } else if (N.autoOn) scheduleAuto(); };
    list.addEventListener('click', e => {
        const vb = e.target.closest('.rls-vn-logvoice');
        if (vb) {
            e.stopPropagation();
            const k = Number(vb.dataset.k);
            if (vb.classList.contains('on') || vb.classList.contains('busy')) { voiceStop(); return; }
            if (N.steps[k]) { N.logVoiceK = k; voiceSpeak(N.steps[k]); }
            return;
        }
        if (e.target.closest('[data-earlier]')) { e.stopPropagation(); const topMid = N.steps[0] && N.steps[0].mid; earlier(); const r0 = topMid != null && N.start.has(topMid) && list.querySelector(`.rls-vn-logrow[data-k="${N.start.get(topMid)}"]`); if (r0) list.scrollTop = r0.offsetTop - list.offsetTop - 8; return; }
        const row = e.target.closest('.rls-vn-logrow'); if (!row) return;
        toggleLog(false); if (N.autoOn) setAuto(false); show(Number(row.dataset.k), false, true); box.focus();
    });
    $q('.rls-vn-logbtn').addEventListener('click', e => { e.stopPropagation(); toggleLog(log.hidden); });
    $q('.rls-vn-close').addEventListener('click', e => { e.stopPropagation(); closeNovel(true); });
    // (1.9.0) a CG of the moment on screen, by hand
    $q('.rls-vn-cgbtn')?.addEventListener('click', e => {
        e.stopPropagation();
        const cur = N.steps[N.idx];
        if (!cur || !lensOk()) return;
        if (window.RPG.lens.drawing(cur.mid)) return;
        ov.classList.add('cg-drawing');
        toastr.info(t('cg_drawing'));
        window.RPG.lens.drawScene(cur.mid, '').finally(() => { if (uiState.novel === N) ov.classList.remove('cg-drawing'); });
    });
    // (1.9.0) «Memories»: every CG of this story, a tap opens it full screen, each can be deleted
    const mem = document.createElement('div');
    mem.className = 'rls-vn-mem'; mem.hidden = true; mem.setAttribute('role', 'dialog'); mem.setAttribute('aria-label', t('cg_memories'));
    ov.appendChild(mem);
    let memSure = '', memSureT = 0;
    const memRender = async () => {
        const chat = getContext().chat || [];
        const ids = [];
        for (let id = 0; id < chat.length; id++) if (chat[id] && chat[id].extra && chat[id].extra.character_lens_cg) ids.push(id);
        const tok = N.memTok = (N.memTok || 0) + 1;
        const items = await Promise.all(ids.map(async id => ({ id, url: safeCg(await window.RPG.lens.sceneFor(id)) })));
        if (uiState.novel !== N || tok !== N.memTok) return;
        const shown = items.filter(x => x.url).reverse();
        mem.innerHTML = `<div class="rls-vn-mem-head"><b>${escapeHtml(t('cg_memories'))}</b><small>${escapeHtml(t('cg_count', { n: shown.length }))}</small><button type="button" class="rls-vn-mem-draw"><i class="fa-solid fa-camera"></i> ${escapeHtml(t('cg_draw_now'))}</button><button type="button" class="rls-vn-mem-x" aria-label="${escapeHtml(t('cg_close'))}"><i class="fa-solid fa-xmark"></i></button></div>
            ${shown.length ? `<div class="rls-vn-mem-grid">${shown.map(x => { const c = memCaption(x.id); return `<div class="rls-vn-mem-card">
                <button type="button" class="rls-vn-mem-pic" data-id="${x.id}" aria-label="${escapeHtml(t('cg_open'))}"><img src="${escapeHtml(x.url)}" alt="" loading="lazy" draggable="false"></button>
                <div class="rls-vn-mem-cap">${c.quote ? `<q>${escapeHtml(c.quote)}</q>` : ''}<small>${escapeHtml(c.meta)}</small></div>
                <button type="button" class="rls-vn-mem-del${memSure === String(x.id) ? ' sure' : ''}" data-id="${x.id}" aria-label="${escapeHtml(t(memSure === String(x.id) ? 'cg_del_sure' : 'cg_del'))}" title="${escapeHtml(t(memSure === String(x.id) ? 'cg_del_sure' : 'cg_del'))}"><i class="fa-solid fa-trash-can"></i></button>
            </div>`; }).join('')}</div>` : `<p class="rls-vn-mem-empty">${escapeHtml(t('cg_none'))}</p>`}`;
    };
    const memCaption = (id) => {
        const m = getContext().chat[id];
        const steps = novelStepsFor(id);
        const say = steps.find(x => x.kind === 'say' && x.who !== '-') || steps.find(x => x.who !== '-') || steps[0];
        const quote = say ? String(say.parts ? say.parts.map(p0 => p0.text).join(' ') : '').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
        const r = roomOfMid(id);
        return { quote, meta: [say && say.who !== '-' ? say.who : (m && m.name) || '', r ? r.room : ''].filter(Boolean).join(' · ') };
    };
    $q('.rls-vn-membtn')?.addEventListener('click', e => { e.stopPropagation(); clearAutoTimer(); N.memOpen = true; mem.hidden = false; memRender(); });
    mem.addEventListener('click', async e => {
        e.stopPropagation();
        const x = e.target.closest('.rls-vn-mem-x');
        if (x) { N.memOpen = false; mem.hidden = true; if (N.autoOn) scheduleAuto(); return; }
        if (e.target.closest('.rls-vn-mem-draw')) { N.memOpen = false; mem.hidden = true; $q('.rls-vn-cgbtn')?.click(); return; }
        const pic = e.target.closest('.rls-vn-mem-pic');
        if (pic) { const id = Number(pic.dataset.id); N.memOpen = false; mem.hidden = true; const k = N.start.get(id); if (k != null) show(k, false, true); else { const v = document.createElement('div'); v.className = 'rls-vn-mem-view'; v.innerHTML = `<img src="${escapeHtml(pic.querySelector('img').src)}" alt="">`; v.addEventListener('click', () => v.remove()); ov.appendChild(v); } return; }
        const del = e.target.closest('.rls-vn-mem-del');
        if (del) {
            const id = String(del.dataset.id);
            if (memSure !== id) { memSure = id; clearTimeout(memSureT); memSureT = setTimeout(() => { memSure = ''; if (N.memOpen) memRender(); }, 3000); memRender(); return; }
            memSure = '';
            await window.RPG.lens.deleteScene(Number(id));
            N.cg.delete(Number(id));
            const cur = N.steps[N.idx]; if (cur && cur.mid === Number(id)) cgSync(cur.mid);
            memRender();
        }
    });
    $q('.rls-vn-solo').addEventListener('click', e => { e.stopPropagation(); document.getElementById('rpg-end-solo')?.click(); });
    const lastMesEl = () => document.querySelector('#chat .mes.last_mes') || [...document.querySelectorAll('#chat .mes')].pop();
    $q('.rls-vn-prev').addEventListener('click', e => { e.stopPropagation(); lastMesEl()?.querySelector('.swipe_left')?.click(); });
    $q('.rls-vn-next2').addEventListener('click', e => { e.stopPropagation(); lastMesEl()?.querySelector('.swipe_right')?.click(); });
    $q('.rls-vn-regen').addEventListener('click', e => { e.stopPropagation(); if (stBusy()) return; document.getElementById('option_regenerate')?.click(); });
    $q('.rls-vn-stop').addEventListener('click', e => { e.stopPropagation(); document.getElementById('mes_stop')?.click(); });

    box.addEventListener('click', e => { if (e.target.closest('a')) return; if (e.target.closest('.rls-vn-loot')) { e.stopPropagation(); lootGo(); return; } if (e.target.closest('.rls-vn-voice')) { e.stopPropagation(); voiceGo(); return; } next(); });
    voiceEl.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); voiceGo(); } });
    stage.addEventListener('click', next);
    // a line of your own: SillyTavern's own box and button send it, as if typed there
    const pendEl = $q('.rls-vn-pending');
    const syncPending = () => {
        if (uiState.novel !== N || !pendEl) return;
        const inv = window.RPG && window.RPG.inventory;
        const list = (inv && typeof inv.pending === 'function' && (!inv.isEnabled || inv.isEnabled())) ? (inv.pending() || []) : [];
        if (!list.length) {
            pendEl.innerHTML = '';
            pendEl.hidden = true;
            ov.classList.remove('has-pending');
            return;
        }
        pendEl.innerHTML = list.map(p => {
            const icon = (inv && typeof inv.itemIcon === 'function') ? inv.itemIcon(p.type) : 'fa-box-open';
            const tip = p.kind === 'roll' && typeof p.chance === 'number' ? `${p.name} (${p.chance}%)` : p.name;
            return `<span class="rls-vn-pchip" data-key="${escapeHtml(p.key)}" title="${escapeHtml(tip)}"><i class="fa-solid ${escapeHtml(icon)}" aria-hidden="true"></i><span class="rls-vn-pname">${escapeHtml(p.name)}</span><button type="button" class="rls-vn-px" title="${escapeHtml(t('pending_remove'))}" aria-label="${escapeHtml(t('pending_remove'))}: ${escapeHtml(p.name)}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></span>`;
        }).join('');
        pendEl.hidden = false;
        ov.classList.add('has-pending');
    };
    pendEl.addEventListener('click', e => {
        const btn = e.target.closest('.rls-vn-px');
        if (!btn) return;
        e.preventDefault(); e.stopPropagation();
        const chip = btn.closest('.rls-vn-pchip');
        const inv = window.RPG && window.RPG.inventory;
        if (chip && inv && typeof inv.removePending === 'function') {
            inv.removePending(chip.dataset.key);
            syncPending();
        }
    });
    const onSettingsUpd = () => { if (uiState.novel === N) { hudBuild(); syncPending(); } };
    window.addEventListener('rpg:pending-items', syncPending);
    if (event_types.SETTINGS_UPDATED) eventSource.on(event_types.SETTINGS_UPDATED, onSettingsUpd);
    N.offPending = () => {
        window.removeEventListener('rpg:pending-items', syncPending);
        if (event_types.SETTINGS_UPDATED) eventSource.removeListener(event_types.SETTINGS_UPDATED, onSettingsUpd);
    };
    syncPending();
    const fit = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 140) + 'px'; };
    input.addEventListener('input', fit);
    input.addEventListener('focus', () => { if (N.autoOn) setAuto(false); });
    $q('.rls-vn-say').addEventListener('submit', e => {
        e.preventDefault();
        const words = input.value.trim();
        const inv = window.RPG && window.RPG.inventory;
        const hasPend = !!(inv && typeof inv.pending === 'function' && inv.pending().length);
        if (!words && !hasPend) { next(); return; }
        if (stBusy() || N.waitReply > 0) { toastr.info(t('novel_busy')); return; }
        const ta = document.getElementById('send_textarea'), send = document.getElementById('send_but');
        if (!ta || !send) return;
        const pendTxt = (inv && typeof inv.consumePendingText === 'function') ? inv.consumePendingText() : '';
        const payload = [words, pendTxt].filter(Boolean).join('\n');
        N.follow = true;
        $(ta).val(payload).trigger('input');
        send.click();
        input.value = ''; fit();
        syncPending();
        box.focus({ preventScroll: true });
    });
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $q('.rls-vn-say').requestSubmit(); }
    });
    const onKey = e => {
        if (uiState.novel !== N) return;
        if (ov.classList.contains('under')) return;   // a window of the suite is over the novel: its keys are its own
        const memView = ov.querySelector('.rls-vn-mem-view');
        const typing = e.target && (e.target === input || e.target.closest?.('input, textarea, select, [contenteditable="true"]'));
        if (e.key === 'Escape') {
            e.preventDefault();
            if (memView) memView.remove();
            else if (!mem.hidden) { N.memOpen = false; mem.hidden = true; if (N.autoOn) scheduleAuto(); }
            else if (ov.classList.contains('ui-hidden')) setUiHidden(false);
            else if (!log.hidden) toggleLog(false);
            else if (typing) input.blur();
            else closeNovel(true);
            return;
        }
        if (memView || !mem.hidden) return;
        if (!typing && e.code === 'KeyH' && !e.ctrlKey && !e.metaKey && !e.altKey) {
            e.preventDefault(); e.stopPropagation();
            setUiHidden(!ov.classList.contains('ui-hidden'));
            return;
        }
        if (ov.classList.contains('ui-hidden')) {
            if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); setUiHidden(false); }
            return;
        }
        if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.closest?.('.rls-vn-loot')) { e.preventDefault(); e.stopPropagation(); lootGo(); return; }
        if (typing || !log.hidden || !ov.contains(document.activeElement) && document.activeElement !== document.body) return;
        if (e.code === 'KeyA' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); setAuto(!N.autoOn); return; }
        if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'Enter' || e.key === 'PageDown') { e.preventDefault(); e.stopPropagation(); next(); }
        else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); e.stopPropagation(); prev(); }
    };
    const onVis = () => {
        if (uiState.novel !== N) return;
        if (document.hidden) clearAutoTimer();
        else if (N.autoOn) scheduleAuto();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onVis);
    N.off = () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('visibilitychange', onVis); };
    // what changes outside the chat's events: the room, Map's choices arriving, the stop button
    N.timer = setInterval(() => {
        if (uiState.novel !== N || document.hidden) return;
        // the map moved: the newest lines are in the new room — on screen at once if they are what you see
        if (roomFollow() && N.idx >= 0 && N.steps[N.idx] && N.steps[N.idx].mid === N.steps[N.steps.length - 1].mid) roomFor(N.idx);
        syncBg(); syncBar(); syncChoices(); box.classList.toggle('waiting', N.idx >= N.steps.length - 1 && stBusy());
        gotTick(); syncSplitting(); syncLoot();
        // your own line is on screen and the answer to it is finished and split: it plays now,
        // even if the event that should have started it was missed
        const cur = N.steps[N.idx];
        if (N.follow && cur && cur.user && !stBusy()) {
            const chat = getContext().chat || [];
            const last = lastReplyId(), lm = chat[last];
            const lastMine = chat.map(m => !!(m && m.is_user)).lastIndexOf(true);
            if (cur.mid === lastMine && last > cur.mid && lm && !partsBusy.has(`${getContext().chatId}#${last}#${lm.swipe_id ?? 0}`) && novelStepsFor(last).length) refresh(last);
        }
    }, 700);
    // older browsers without overflow: clip — whatever scrolls the stage is put back
    ov.addEventListener('scroll', () => { if (ov.scrollTop || ov.scrollLeft) { ov.scrollTop = 0; ov.scrollLeft = 0; } });
    N.look();
    document.body.appendChild(ov);
    document.body.classList.add('rls-novel-on');
    N.idx = -1;
    roomFollow();   // a move made while the novel was closed
    // a reply chosen with its ▶: from its first line; else the newest reply
    N.goto = id => { refresh(null); if (N.start.has(id)) show(N.start.get(id), false, true); };
    if (fromId != null) { refresh(null); if (N.start.has(fromId)) show(N.start.get(fromId), false, true); }
    else refresh(lastReplyId() >= 0 ? lastReplyId() : null);
    box.focus({ preventScroll: true });
    if (!settings.novel) { settings.novel = true; saveSettings(); }
}
export function closeNovel(byHand = false) {
    if (!uiState.novel) return;
    const N = uiState.novel;
    uiState.novel = null;
    N.off && N.off();
    N.offPending && N.offPending();
    if (N.onLensScene) document.removeEventListener('rpg:lens-scene', N.onLensScene);
    if (N.onVoice) document.removeEventListener('rls:voice', N.onVoice);
    voiceStop();
    clearInterval(N.timer);
    clearInterval(N.underTimer);
    clearTimeout(N.autoTimer);
    clearTimeout(N.flashTimer);
    clearTimeout(N.cardTimer);
    clearTimeout(N.gotWait); clearTimeout(N.gotOff);
    N.ov.classList.add('out');
    setTimeout(() => N.ov.remove(), 220);
    document.body.classList.remove('rls-novel-on');
    if (byHand && settings.novel) { settings.novel = false; saveSettings(); }
}
// a reply that has just come: played once its split by roles is in (or given up on)
// a reply that should be split for the scene and is not (yet): a bot's reply of two pieces or more
export function novelNeedsSplit(id) {
    const m = getContext().chat[id];
    if (!m || m.is_user || m.is_system || !settings.enabled || settings.lineFaces === false) return false;   // in the novel replies are split whatever "split by itself" says
    if (partsView(id)) return false;
    return splitPieces(String(m.mes || '')).pieces.length >= 2;
}
export async function novelOnReply(id) {
    if (!uiState.novel) return;
    const N = uiState.novel;
    N.waitReply = (N.waitReply || 0) + 1;
    try { await novelPlayReply(N, id); } finally { N.waitReply = Math.max(0, (N.waitReply || 1) - 1); if (uiState.novel === N && N.syncBar) N.syncBar(); }
}
export async function novelPlayReply(N, id) {
    N.refresh(null);
    await new Promise(r => setTimeout(r, 700));   // the split is asked for 300 ms after the reply
    const ctx = getContext();
    const waitSplit = async () => {
        const until = Date.now() + waitFor(60000) + 5000;   // as long as the split itself may take
        while (uiState.novel === N && Date.now() < until) {
            const m = ctx.chat[id];
            const key = `${ctx.chatId}#${id}#${m ? (m.swipe_id ?? 0) : 0}`;
            if (!partsBusy.has(key)) break;
            await new Promise(r => setTimeout(r, 300));
        }
    };
    await waitSplit();
    /* The split failed (the model answered nothing usable, or an error): it is asked again by
       itself — twice more, a little apart — so a scene is never left as plain narration for the
       reader to fix by hand. Then the reply plays, split or, if it truly cannot be, as it is. */
    for (const pause of [1500, 4000]) {
        if (uiState.novel !== N || !novelNeedsSplit(id)) break;
        await new Promise(r => setTimeout(r, pause));
        if (uiState.novel !== N || !novelNeedsSplit(id)) break;
        askParts(id, false, true);
        await new Promise(r => setTimeout(r, 300));
        await waitSplit();
    }
    if (uiState.novel === N) N.refresh(id);
}
export function novelMenuItem() {
    if (document.getElementById('rls-novel-wand')) { $('#rls-novel-wand span').text(t('novel_menu')); return; }
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return;
    const it = document.createElement('div');
    it.id = 'rls-novel-wand';
    it.className = 'list-group-item flex-container flexGap5';
    it.innerHTML = `<div class="fa-solid fa-book-open extensionsMenuExtensionButton"></div><span>${escapeHtml(t('novel_menu'))}</span>`;
    it.addEventListener('click', () => { if (!settings.enabled) return; if (uiState.novel) closeNovel(true); else if (isChatOpen()) openNovel(); });
    menu.appendChild(it);
}

// "split by roles" in the message's own menu: for older replies, or to ask again
export function addSplitButton(mesEl, messageId) {
    const bar = mesEl.querySelector('.extraMesButtons');
    if (!bar) return;
    let b = bar.querySelector('.rls-split-btn');
    if (!settings.enabled || settings.lineFaces === false) { if (b) b.remove(); return; }
    if (!b) {
        b = document.createElement('div');
        b.className = 'mes_button rls-split-btn fa-solid fa-people-arrows';
        b.addEventListener('click', e => {
            e.stopPropagation();
            const id = Number(b.closest('.mes')?.getAttribute('mesid'));
            if (!Number.isFinite(id)) return;
            if (partsShowText.has(id)) { partsShowText.delete(id); const m = getContext().chat[id]; const sv = m && m.extra && m.extra.rls_parts && m.extra.rls_parts[m.swipe_id ?? 0]; if (sv && sv.h === partsHash(m.mes)) { renderParts(id); return; } }
            // a folded older reply: its saved split is drawn, nothing is asked again
            { const m = getContext().chat[id]; if (m && partsFolded(id, m) && partsView(id)) { uiState.partsUnfolded.add(`${getContext().chatId}#${id}#${m.swipe_id ?? 0}`); renderParts(id); return; } }
            askParts(id, true);
        });
        bar.prepend(b);
    }
    b.title = t('parts_btn');
}
// ▶ on a reply: that reply in the novel — split first if it is not yet, the novel opened if it is not yet
export function addNovelButton(mesEl, messageId) {
    const bar = mesEl.querySelector('.mes_buttons');
    if (!bar) return;
    let b = bar.querySelector('.rls-novel-btn');
    if (!settings.enabled || settings.novelBtn === false) { if (b) b.remove(); return; }
    if (!b) {
        b = document.createElement('div');
        b.className = 'mes_button rls-novel-btn fa-solid fa-play';
        b.setAttribute('role', 'button');
        b.tabIndex = 0;
        const go = e => {
            e.stopPropagation();
            const id = Number(b.closest('.mes')?.getAttribute('mesid'));
            if (Number.isFinite(id)) playInNovel(id);
        };
        b.addEventListener('click', go);
        b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); } });
        const extra = bar.querySelector('.extraMesButtonsHint');
        if (extra) extra.before(b); else bar.prepend(b);
    }
    b.title = t('novel_btn');
    b.setAttribute('aria-label', t('novel_btn'));
}
export async function playInNovel(id) {
    if (!settings.enabled || !isChatOpen()) return;
    const msg = getContext().chat[id];
    if (!msg || msg.is_system) return;
    // not split yet: split it first (one call), then play
    if (!msg.is_user && settings.lineFaces !== false && !partsView(id) && apiKey()) {
        const btn = document.querySelector(`#chat .mes[mesid="${id}"] .rls-novel-btn`);
        btnBusy(btn, true);
        try { await askParts(id, false); } finally { btnBusy(btn, false); }
    }
    if (!uiState.novel) openNovel(id);
    else if (uiState.novel.goto) uiState.novel.goto(id);
}
