import { getContext } from '../../../extensions.js';
import { saveChatDebounced, setExtensionPrompt, extension_prompt_roles } from '../../../../script.js';
import { selected_group } from '../../../group-chats.js';
import { settings, sceneState, saveScene, diaryNpcs, diaryPersona, groupMembers, curGroup, memberMuted, setMemberMuted, memberAvatar, isChatOpen } from './state.js';
import { avatarHtml, escapeHtml } from './utils.js';
import { t } from './i18n.js';
import { cutText } from './prompts.js';
import { mapWhere, isPresent } from './cast.js';

export function renderRosterButton() {
    let container = $('#rpg-buttons-container');
    if (container.length === 0) {
        container = $('<div id="rpg-buttons-container" style="position:fixed; bottom:20px; right:20px; display:flex; gap:15px; z-index:3000;"></div>');
        $('body').append(container);
    }
    let btn = $('#rls-btn');
    if (btn.length === 0) {
        btn = $(`<div class="rpg-floating-btn" id="rls-btn" role="button" tabindex="0" title="${escapeHtml(t('btn_title'))}" aria-label="${escapeHtml(t('btn_title'))}" style="position:static; margin:0;"><i class="fa-solid fa-masks-theater"></i></div>`);
        btn.on('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); btn.trigger('click'); } });
        container.prepend(btn);
    }
    if (!settings.enabled || !isChatOpen()) { btn.hide(); $('#rls-roster').removeClass('visible'); return; }
    btn.show();

    if ($('#rls-roster').length === 0) $('body').append(`<div id="rls-roster"><div id="rls-roster-body"></div></div>`);
    btn.off('click').on('click', () => { renderRoster(); $('#rls-roster').toggleClass('visible'); });
    $(document).off('click.rlsRoster').on('click.rlsRoster', (e) => {
        // a toggle click re-renders the roster and DETACHES the clicked node before the
        // event reaches document — closest() then failed and the panel slammed shut
        if (!document.body.contains(e.target)) return;
        if (!e.target.closest('#rls-roster') && !e.target.closest('#rls-btn')) $('#rls-roster').removeClass('visible');
    });
    $(document).off('keydown.rlsRoster').on('keydown.rlsRoster', (e) => {
        if (e.key !== 'Escape' || !$('#rls-roster').hasClass('visible')) return;
        e.stopPropagation();
        $('#rls-roster').removeClass('visible');
        document.getElementById('rls-btn')?.focus({ preventScroll: true });
    });
}

/* ============================================================
   MEANWHILE (a cutaway): the next reply leaves the player and looks in on others.
   Armed from the roster; the one-time instruction rides on the next generation, the reply
   is marked (extra.rls_cutaway: names, place) so the Map does not place them with you and
   the room does not bark at it; a note right after it reminds the model the player did not see it.
   ============================================================ */
export const CUT_KEY = 'rpg_living_scene_cutaway';
export const CUT_NOTE_KEYS = ['rpg_living_scene_cutnote_0', 'rpg_living_scene_cutnote_1', 'rpg_living_scene_cutnote_2'];
export let cutArmed = null;                 // { names:[], place:'' } until the reply comes
export const cutPick = new Set();           // names ticked in the roster

export function userNameNow() { return String(getContext().name1 || name1 || 'User'); }
export function cutPlace(names) {
    // the Map's room, when it knows every one of them is in the same one
    try {
        const map = window.RPG && window.RPG.map;
        if (!map || !map.available || typeof map.whereIs !== 'function' || (map.isEnabled && !map.isEnabled())) return '';
        const rooms = names.map(n => { const w = map.whereIs(n); return w && w.kind === 'room' && w.room ? String(w.room) : w && w.kind === 'away' && w.text ? String(w.text) : ''; });
        return rooms.length && rooms.every(r => r && r === rooms[0]) ? rooms[0].slice(0, 80) : '';
    } catch (e) { return ''; }
}

export function cutArm(names) {
    const clean = [...new Set(names.map(n => String(n || '').trim()).filter(Boolean))].slice(0, 6);
    if (!clean.length) { toastr.info(t('cut_pick')); return false; }
    cutArmed = { names: clean, place: cutPlace(clean) };
    setExtensionPrompt(CUT_KEY, cutText(cutArmed, userNameNow()), 1, 0, false, extension_prompt_roles.SYSTEM);
    toastr.info(t('cut_toast', { names: clean.join(', ') }));
    return true;
}
export function cutDisarm() { cutArmed = null; setExtensionPrompt(CUT_KEY, '', 0, 0, false); }
export function isCutaway(m) { return !!(m && m.extra && m.extra.rls_cutaway && Array.isArray(m.extra.rls_cutaway.names)); }
// the notes sit right after each of the last three cutaways (a depth counted from the end of the chat)
export function cutNotes() {
    const chat = getContext().chat || [];
    const at = [];
    for (let i = chat.length - 1; i >= 0 && at.length < CUT_NOTE_KEYS.length && i >= chat.length - 120; i--) if (isCutaway(chat[i])) at.push(i);
    CUT_NOTE_KEYS.forEach((k, j) => {
        if (j < at.length) setExtensionPrompt(k, `*[Cutaway — ${userNameNow()} did not see this.]*`, 1, Math.max(0, chat.length - 1 - at[j]), false, extension_prompt_roles.SYSTEM);
        else setExtensionPrompt(k, '', 0, 0, false);
    });
}
export function cutOnReply(id) {
    const chat = getContext().chat || []; const m = chat[id];
    if (!m || m.is_user || m.is_system) return;
    if (cutArmed) {
        if (!m.extra) m.extra = {};
        m.extra.rls_cutaway = { names: cutArmed.names.slice(), place: cutArmed.place || '' };
        cutDisarm(); cutPick.clear(); saveChatDebounced();
        if ($('#rls-roster').hasClass('visible')) renderRoster();
    }
    cutNotes();
}
// a swipe or a regeneration of a cutaway stays a cutaway
export function cutOnGenerate(type) {
    if (cutArmed) return;
    if (type !== 'swipe' && type !== 'regenerate') return;
    const chat = getContext().chat || []; const last = chat[chat.length - 1];
    if (isCutaway(last)) { cutArmed = { names: last.extra.rls_cutaway.names.slice(0, 6), place: String(last.extra.rls_cutaway.place || '') }; setExtensionPrompt(CUT_KEY, cutText(cutArmed, userNameNow()), 1, 0, false, extension_prompt_roles.SYSTEM); }
}
export function cutHtml(members, npcs) {
    const me = userNameNow().toLowerCase();
    const names = [...new Set([...members.map(m => m.name), ...npcs.map(n => n.name)])].filter(n => n && n.toLowerCase() !== me);
    let h = `<div class="rls-roster-sec">${escapeHtml(t('cut_sec'))}</div>`;
    if (cutArmed) {
        const place = cutArmed.place ? t('cut_at', { place: escapeHtml(cutArmed.place) }) : '';
        return h + `<div class="rls-cut-armed" role="status"><i class="fa-solid fa-film" aria-hidden="true"></i><span>${t('cut_armed', { names: escapeHtml(cutArmed.names.join(', ')), place })}</span><button type="button" class="rls-cut-cancel">${escapeHtml(t('cut_cancel'))}</button></div>`;
    }
    if (!names.length) return h + `<div class="rls-roster-hint">${escapeHtml(t('cut_none'))}</div>`;
    h += `<div class="rls-roster-hint">${escapeHtml(t('cut_hint'))}</div><div class="rls-cut-chips" role="group" aria-label="${escapeHtml(t('cut_sec'))}">`;
    h += names.map(n => `<button type="button" class="rls-cut-chip" data-name="${escapeHtml(n)}" aria-pressed="${cutPick.has(n) ? 'true' : 'false'}">${escapeHtml(n)}</button>`).join('');
    h += `</div><button type="button" class="rls-cut-go"${cutPick.size ? '' : ' disabled'}><i class="fa-solid fa-film" aria-hidden="true"></i> ${escapeHtml(t('cut_go'))}</button>`;
    return h;
}
export function renderRoster() {
    const body = $('#rls-roster-body');
    if (!body.length) return;
    const st = sceneState();
    const members = groupMembers();
    const rowHtml = (name, isNpc) => {
        const av = isNpc ? null : memberAvatar(name);
        const on = av ? !memberMuted(av) : isPresent(name);          // a member: the group's own switch
        const unset = av ? on : st.present[name] === undefined;
        const byMap = unset ? mapWhere(name) : null;    // placed by RPG Map's "Who is where"
        const isAuto = !byMap && unset && settings.autoPresence;   // picked by the scene, not by hand
        const meta = (st.meta && st.meta[name]) || {};
        return `<div class="rls-row">
            ${avatarHtml(name)}
            <span class="rls-row-name">${escapeHtml(name)}</span>
            ${byMap ? `<span class="rls-auto" title="${escapeHtml(t('roster_map_hint'))}">${t('roster_map')}</span>` : isAuto ? `<span class="rls-auto">${t('roster_auto')}</span>` : ''}
            <i class="fa-solid fa-pen rls-meta-edit" data-name="${escapeHtml(name)}" title="${escapeHtml(t('roster_edit_title'))}"></i>
            ${isNpc ? `<i class="fa-solid fa-trash rls-npc-del" data-name="${escapeHtml(name)}"></i>` : ''}
            <div class="rls-toggle ${on ? 'on' : ''}" role="switch" tabindex="0" aria-checked="${on ? 'true' : 'false'}" aria-label="${escapeHtml(name)}" data-name="${escapeHtml(name)}" data-npc="${isNpc ? 1 : 0}"${av ? ` data-member="${escapeHtml(av)}" title="${escapeHtml(t('roster_member_sw'))}"` : ''}><div class="rls-knob"></div></div>
        </div>
        <div class="rls-meta-editor" data-for="${escapeHtml(name)}" style="display:none;">
            <input type="text" class="text_pole rls-meta-alias" placeholder="${escapeHtml(t('meta_aliases_ph'))}" value="${escapeHtml(meta.aliases || '')}">
            <input type="text" class="text_pole rls-meta-note" placeholder="${escapeHtml(t('meta_note_ph'))}" value="${escapeHtml(meta.note || '')}">
            <button class="menu_button rls-meta-save" data-name="${escapeHtml(name)}">${t('meta_save')}</button>
        </div>`;
    };
    let html = `<div class="rls-roster-title"><i class="fa-solid fa-masks-theater"></i> ${t('roster_title')}<button type="button" class="rls-roster-close" title="${escapeHtml(t('roster_close'))}" aria-label="${escapeHtml(t('roster_close'))}"><i class="fa-solid fa-xmark"></i></button></div>
        <div class="rls-roster-hint">${t('roster_hint')}</div>`;
    if (members.length) {
        html += `<div class="rls-roster-sec">${t('roster_members')}</div>` + members.map(m => rowHtml(m.name, false)).join('');
    } else {
        html += `<div class="rls-roster-hint">${t('no_group')}</div>`;
    }
    html += `<div class="rls-roster-sec">${t('roster_npcs')}</div>`;
    html += st.npcs.map(n => rowHtml(n.name, true)).join('');
    // NPCs the Diary already knows — one click to seat them at the scene permanently
    const dnpcs = diaryNpcs().filter(n => !st.npcs.some(x => x.name === n.name) && !members.some(m => m.name === n.name));
    html += `<div class="rls-roster-sec">${t('roster_diary')}</div>`;
    if (dnpcs.length) {
        html += dnpcs.map(n => `<div class="rls-row">
            ${avatarHtml(n.name)}
            <span class="rls-row-name" title="${escapeHtml(diaryPersona(n))}">${escapeHtml(n.name)}</span>
            <i class="fa-solid fa-plus rls-diary-add" data-name="${escapeHtml(n.name)}" title="${escapeHtml(t('roster_diary_add'))}"></i>
        </div>`).join('');
    } else {
        html += `<div class="rls-roster-hint">${t('roster_diary_none')}</div>`;
    }
    html += cutHtml(members, st.npcs);
    html += `<div class="rls-npc-add-row">
        <input type="text" id="rls-npc-name" class="text_pole" placeholder="${escapeHtml(t('roster_npc_ph'))}">
        <button id="rls-npc-add" class="menu_button">${t('roster_npc_add')}</button>
    </div>`;
    body.html(html);
    body.find('.rls-roster-close').on('click', () => $('#rls-roster').removeClass('visible'));

    body.find('.rls-toggle').on('click', async function () {
        const nm = $(this).data('name');
        const av = $(this).attr('data-member');
        // the knob slides first, then the list is drawn again (redrawing at once made it jump);
        // the switch keeps the keyboard focus across the redraw
        const sw = $(this).toggleClass('on'); sw.attr('aria-checked', sw.hasClass('on') ? 'true' : 'false');
        const hadFocus = document.activeElement === this;
        const redraw = () => {
            renderRoster();
            if (hadFocus) $('#rls-roster .rls-toggle').filter(function () { return String($(this).data('name')) === String(nm); }).first().trigger('focus');
        };
        const later = (fn) => setTimeout(fn, window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200);
        if (av) { await setMemberMuted(av, !memberMuted(av)); later(redraw); return; }
        const st2 = sceneState();
        st2.present[nm] = !isPresent(nm);
        saveScene();
        later(redraw);
    });
    body.find('.rls-cut-chip').on('click', function () {
        const n = String($(this).data('name'));
        if (cutPick.has(n)) cutPick.delete(n); else cutPick.add(n);
        this.setAttribute('aria-pressed', cutPick.has(n) ? 'true' : 'false');
        body.find('.rls-cut-go').prop('disabled', !cutPick.size);
    });
    body.find('.rls-cut-go').on('click', () => { if (cutArm([...cutPick])) renderRoster(); });
    body.find('.rls-cut-cancel').on('click', () => { cutDisarm(); renderRoster(); });
    body.find('.rls-toggle').on('keydown', function (e) {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); $(this).trigger('click'); }
    });
    body.find('.rls-meta-edit').on('click', function () {
        const nm = $(this).data('name');
        body.find(`.rls-meta-editor[data-for="${CSS.escape(String(nm))}"]`).slideToggle(120);
    });
    body.find('.rls-meta-save').on('click', function () {
        const nm = $(this).data('name');
        const ed = body.find(`.rls-meta-editor[data-for="${CSS.escape(String(nm))}"]`);
        const st2 = sceneState();
        st2.meta[nm] = {
            aliases: String(ed.find('.rls-meta-alias').val() || '').slice(0, 120),
            note: String(ed.find('.rls-meta-note').val() || '').slice(0, 300)
        };
        saveScene();
        renderRoster();
    });
    body.find('.rls-diary-add').on('click', function () {
        const nm = $(this).data('name');
        const st2 = sceneState();
        if (!st2.npcs.some(n => n.name === nm)) {
            st2.npcs.push({ name: nm });
            st2.present[nm] = true;
            saveScene();
        }
        renderRoster();
    });
    body.find('.rls-npc-del').on('click', function () {
        const nm = $(this).data('name');
        const st2 = sceneState();
        st2.npcs = st2.npcs.filter(n => n.name !== nm);
        delete st2.present[nm];
        saveScene();
        renderRoster();
    });
    body.find('#rls-npc-add').on('click', () => {
        const nm = String($('#rls-npc-name').val() || '').trim().slice(0, 40);
        if (!nm) return;
        const st2 = sceneState();
        if (!st2.npcs.some(n => n.name === nm) && !members.some(m => m.name === nm)) {
            st2.npcs.push({ name: nm });
            st2.present[nm] = true;   // an NPC added by hand is obviously in the scene
            saveScene();
        }
        renderRoster();
    });
}
