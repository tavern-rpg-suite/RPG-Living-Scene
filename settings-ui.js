import { getContext } from '../../../extensions.js';
import { setExtensionPrompt } from '../../../../script.js';
import { selected_group } from '../../../group-chats.js';
import { settings, uiState, saveSettings, isChatOpen } from './state.js';
import { escapeHtml } from './utils.js';
import { LANGUAGES, t } from './i18n.js';
import { apiCallCount, apiKey, apiUrl } from './api.js';
import { renderRosterButton } from './roster-ui.js';
import { updateInjection } from './barks.js';
import { GROUP_MANUAL, TURN_KEY, groupStrategy, restoreOnLoad, setGroupManual } from './turn.js';
import { clearAllBubbles, syncBubbles } from './bubbles-ui.js';
import { VOICE_BY_ID, bindVoiceCast, paintVoiceCast, voiceJa, voiceOptions, voicePick, voicePlayer, voiceStop, voiceTest } from './voice.js';
import { renderAllParts } from './parts.js';
import { closeNovel, novelMenuItem, openNovel } from './novel.js';

export function settingsHtml() {
    // open groups in frames, as the Map and Character Lens have them
    const sub = (title, body) => `
            <div class="rls-sub">
                <div class="rls-subhead">${title}</div>${body}
            </div>`;
    const num = (label, id, attrs) => `<div class="rls-row"><label for="${id}">${label}</label><input type="number" id="${id}" class="text_pole" ${attrs}></div>`;
    const hint = key => `<div class="rls-hint">${t(key)}</div>`;
    return `
<div class="extension_settings rls-settings">
    <div class="inline-drawer">
        <div class="rls-drawer-toggle inline-drawer-header" style="cursor:pointer;">
            <b><i class="fa-solid fa-masks-theater"></i> ${t('set_header')}</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content" id="rls-drawer" style="display:none;">
            <div class="rls-top">
                <label class="checkbox_label"><input type="checkbox" id="rls-enabled"> ${t('set_enable')}</label>
                <select id="rls-lang" class="text_pole" title="${escapeHtml(t('set_lang'))}" aria-label="${escapeHtml(t('set_lang'))}">
                    ${LANGUAGES.map(l => `<option value="${escapeHtml(l.code)}">${escapeHtml(l.label)}</option>`).join('')}
                </select>
            </div>
            ${sub(`🔌 ${t('set_api')}`, `
                <input type="text" id="rls-base" class="text_pole" placeholder="${t('set_url')}" aria-label="${t('set_url')}">
                <input type="password" id="rls-key" class="text_pole" placeholder="${t('set_key')}" aria-label="${t('set_key')}">
                <input type="text" id="rls-model" class="text_pole" placeholder="${t('set_model')}" aria-label="${t('set_model')}">
                ${num(t('set_temp'), 'rls-temp', 'step="0.1" min="0" max="2"')}
                <div class="rls-calls-line">${t('set_calls')} <b id="rls-calls-n">0</b></div>`)}
            ${sub(`💬 ${t('set_logic')}`, `
                ${num(t('set_chance'), 'rls-chance', 'min="0" max="100"')}
                ${num(t('set_max'), 'rls-max', 'min="1" max="4"')}
                ${num(t('set_cooldown'), 'rls-cd', 'min="0" max="20"')}
                <label class="checkbox_label"><input type="checkbox" id="rls-react-user"> ${t('set_react_user')}</label>
                <div class="rls-in">${num(t('set_react_user_chance'), 'rls-user-chance', 'min="0" max="100"')}</div>
                <label class="checkbox_label"><input type="checkbox" id="rls-thoughts"> ${t('set_thoughts')}</label>
                <label class="checkbox_label"><input type="checkbox" id="rls-chatter"> ${t('set_chatter')}</label>
                <div class="rls-in">${num(t('set_chatter_chance'), 'rls-chatter-chance', 'min="0" max="100"')}</div>
                <label class="checkbox_label"><input type="checkbox" id="rls-actions"> ${t('set_actions')}</label>
                <label class="checkbox_label"><input type="checkbox" id="rls-quote"> ${t('set_quote_reply')}</label>
                <label class="checkbox_label"><input type="checkbox" id="rls-inject"> ${t('set_inject')}</label>
                <div class="rls-in">${num(t('set_inject_depth'), 'rls-inject-depth', 'min="0" max="20"')}
                    <label class="checkbox_label"><input type="checkbox" id="rls-inchat"> ${t('set_inchat')}</label></div>
                ${num(t('set_off_left'), 'rls-off-left', 'min="0" max="800"')}
                ${num(t('set_off_right'), 'rls-off-right', 'min="0" max="800"')}`)}
            ${sub(`🎬 ${t('set_turn')}`, `
                <label class="checkbox_label"><input type="checkbox" id="rls-pass"> <b>${t('set_pass')}</b></label>
                ${hint('set_pass_hint')}
                <div class="rls-in">
                    <label class="checkbox_label"><input type="checkbox" id="rls-pass-after"> ${t('set_pass_after')}</label>
                    <label class="checkbox_label"><input type="checkbox" id="rls-pass-between"> ${t('set_pass_between')}</label>
                    <label class="checkbox_label"><input type="checkbox" id="rls-pass-norepeat"> ${t('set_pass_norepeat')}</label>
                    <label class="checkbox_label"><input type="checkbox" id="rls-pass-ask"> ${t('set_pass_ask')}</label>
                    <label class="checkbox_label"><input type="checkbox" id="rls-pass-solo"> ${t('set_pass_solo')}</label>
                    <label class="checkbox_label"><input type="checkbox" id="rls-pass-continue"> ${t('set_pass_continue')}</label>
                    <label class="checkbox_label"><input type="checkbox" id="rls-pass-random"> ${t('set_pass_random')}</label>
                    <label class="checkbox_label"><input type="checkbox" id="rls-pass-toast"> ${t('set_pass_toast')}</label>
                    ${num(t('set_pass_chain'), 'rls-pass-chain', 'min="0" max="5"')}
                    ${num(t('set_pass_conf'), 'rls-pass-conf', 'step="0.05" min="0" max="1"')}
                    <div class="rls-manual">
                        <input type="button" id="rls-pass-manual" class="menu_button" value="${t('turn_btn_manual')}">
                        <div class="rls-hint">${t('turn_btn_hint')}</div>
                        <div id="rls-pass-state" class="rls-hint rls-state"></div>
                    </div>
                </div>`)}
            ${sub(`👥 ${t('set_sec_cast')}`, `
                <label class="checkbox_label"><input type="checkbox" id="rls-auto"> ${t('set_auto')}</label>
                <label class="checkbox_label"><input type="checkbox" id="rls-mappres"> ${t('set_mappres')}</label>
                <label class="checkbox_label"><input type="checkbox" id="rls-autonpc"> ${t('set_autonpc')}</label>
                ${hint('set_autonpc_hint')}`)}
            ${sub(`🎭 ${t('set_sec_roles')}`, `
                <label class="checkbox_label"><input type="checkbox" id="rls-faces"> ${t('set_faces')}</label>
                ${hint('set_faces_hint')}
                <div class="rls-in">
                    <label class="checkbox_label"><input type="checkbox" id="rls-parts-auto"> ${t('set_parts_auto')}</label>
                    <label class="checkbox_label"><input type="checkbox" id="rls-parts-fold"> ${t('set_parts_fold')}</label>
                    <label class="checkbox_label"><input type="checkbox" id="rls-parts-code"> ${t('set_parts_code')}</label>
                    <label class="checkbox_label"><input type="checkbox" id="rls-parts-solo"> ${t('set_parts_solo')}</label>
                    <small class="rls-hint">${t('parts_fix_hint')}</small>
                    <div class="rls-row stack"><label for="rls-parts-style">${t('set_parts_style')}</label><select id="rls-parts-style" class="text_pole"><option value="glass">${t('style_glass')}</option><option value="ink">${t('style_ink')}</option><option value="classic">${t('style_classic')}</option></select></div>
                    <div class="rls-row stack"><label for="rls-parts-anim">${t('set_parts_anim')}</label><select id="rls-parts-anim" class="text_pole"><option value="none">${t('anim_none')}</option><option value="fade">${t('anim_fade')}</option><option value="type">${t('anim_type')}</option></select></div>
                    <label class="checkbox_label"><input type="checkbox" id="rls-parts-fonts"> ${t('set_parts_fonts')}</label>
                </div>`)}
            ${sub(`📖 ${t('set_sec_novel')}`, `
                <label class="checkbox_label"><input type="checkbox" id="rls-novel-btn"> ${t('set_novel_btn')}</label>
                <label class="checkbox_label"><input type="checkbox" id="rls-cg-auto"> ${t('set_cg_auto')}</label>
                <div class="rls-row stack"><label for="rls-novel-box">${t('set_novel_box')}</label><select id="rls-novel-box" class="text_pole"><option value="parchment">${t('box_parchment')}</option><option value="glass">${t('box_glass')}</option><option value="grimoire">${t('box_grimoire')}</option><option value="ribbon">${t('box_ribbon')}</option><option value="twilight">${t('box_twilight')}</option></select></div>
                <div class="rls-row stack"><label for="rls-novel-sprite">${t('set_novel_sprite')}</label><select id="rls-novel-sprite" class="text_pole"><option value="large">${t('sprite_large')}</option><option value="medium">${t('sprite_medium')}</option><option value="waist">${t('sprite_waist')}</option></select></div>
                <div class="rls-row stack"><label for="rls-novel-face">${t('set_novel_face')}</label><select id="rls-novel-face" class="text_pole"><option value="nosprite">${t('face_nosprite')}</option><option value="always">${t('face_always')}</option><option value="never">${t('face_never')}</option></select></div>
                <label class="checkbox_label"><input type="checkbox" id="rls-novel-hud"> ${t('set_novel_hud')}</label>
                <label class="checkbox_label"><input type="checkbox" id="rls-novel-place"> ${t('set_novel_place')}</label>
                <label class="checkbox_label"><input type="checkbox" id="rls-novel-atmo"> ${t('set_novel_atmo')}</label>
                <div class="rls-row stack"><label>${t('set_novel_info')}</label><div class="rls-checks">${['time', 'date', 'place', 'weather'].map(k => `<label class="checkbox_label"><input type="checkbox" id="rls-novel-info-${k}" class="rls-novel-info" data-k="${k}"> ${t('info_' + k)}</label>`).join('')}</div></div>
                <div class="rls-row stack"><label for="rls-novel-fight">${t('set_novel_fight')}</label><select id="rls-novel-fight" class="text_pole"><option value="combat">${t('fight_combat')}</option><option value="always">${t('fight_always')}</option><option value="off">${t('fight_off')}</option></select></div>
                <div class="rls-row stack rls-fight-more"><label>${t('fight_show')}</label><div class="rls-checks">${['hp', 'food', 'fatigue', 'mana'].map(k => `<label class="checkbox_label"><input type="checkbox" id="rls-novel-fshow-${k}" class="rls-novel-fshow" data-k="${k}"> ${t('fight_' + k)}</label>`).join('')}</div></div>
                <input type="button" id="rls-novel-open" class="menu_button" value="${t('set_novel_open')}">`)}
            ${sub(`🎙 ${t('set_sec_voice')}`, `
                <label class="checkbox_label"><input type="checkbox" id="rls-voice-on"> ${t('set_voice_on')}</label>
                <div class="rls-row stack"><label for="rls-voice-src">${t('set_voice_src')}</label><select id="rls-voice-src" class="text_pole"><option value="scene">${t('vsrc_scene')}</option><option value="google">${t('vsrc_google')}</option><option value="own">${t('vsrc_own')}</option></select></div>
                <div class="rls-vsrc" data-src="google">
                    <div class="rls-row stack"><label for="rls-voice-key">${t('set_voice_key')}</label><input type="password" id="rls-voice-key" class="text_pole" autocomplete="off" maxlength="200"></div>
                    <small class="rls-hint">${t('set_voice_key_note')}</small>
                    <div class="rls-row stack"><label for="rls-voice-model">${t('set_voice_model')}</label><input type="text" id="rls-voice-model" class="text_pole" list="rls-voice-models" maxlength="80"><datalist id="rls-voice-models"><option value="gemini-3.8-flash-tts"></option><option value="gemini-3.8-flash-lite-tts"></option><option value="gemini-2.5-flash-preview-tts"></option><option value="gemini-2.5-pro-preview-tts"></option></datalist></div>
                </div>
                <div class="rls-vsrc" data-src="scene"><small class="rls-hint" id="rls-voice-scene-note"></small></div>
                <div class="rls-vsrc" data-src="own">
                    <div class="rls-row stack"><label for="rls-voice-url">${t('set_voice_url')}</label><input type="text" id="rls-voice-url" class="text_pole" maxlength="200" placeholder="https://api.example.com/v1"></div>
                    <div class="rls-row stack"><label for="rls-voice-key2">${t('set_voice_key2')}</label><input type="password" id="rls-voice-key2" class="text_pole" autocomplete="off" maxlength="200"></div>
                    <small class="rls-hint">${t('voice_own_note')}</small>
                </div>
                <div class="rls-vsrc" data-src="scene own">
                    <div class="rls-row stack"><label for="rls-voice-model-oai">${t('set_voice_model')}</label><input type="text" id="rls-voice-model-oai" class="text_pole" list="rls-voice-models-oai" maxlength="100"><datalist id="rls-voice-models-oai"><option value="gpt-4o-mini-tts"></option><option value="tts-1"></option><option value="tts-1-hd"></option><option value="gemini-2.5-flash-preview-tts"></option></datalist></div>
                </div>
                <label class="checkbox_label"><input type="checkbox" id="rls-voice-auto"> ${t('set_voice_auto')}</label>
                <div class="rls-row stack"><label for="rls-voice-narr">${t('set_voice_narr')}</label><span class="rls-voice-add"><select id="rls-voice-narr" class="text_pole"></select><button type="button" class="menu_button" id="rls-voice-narrtest" title="${escapeHtml(t('voice_test'))}" aria-label="${escapeHtml(t('voice_test'))}"><i class="fa-solid fa-play"></i></button></span></div>
                <div class="rls-row stack rls-voice-volrow"><label for="rls-voice-vol">${t('set_voice_vol')}</label><input type="range" id="rls-voice-vol" min="0" max="1" step="0.05"></div>
                <label class="checkbox_label"><input type="checkbox" id="rls-voice-ja"> ${t('set_voice_ja')}</label>
                <label class="checkbox_label rls-voice-sub"><input type="checkbox" id="rls-voice-ja-narr"> ${t('set_voice_ja_narr')}</label>
                <label class="checkbox_label"><input type="checkbox" id="rls-voice-pick"> ${t('set_voice_pick')}</label>
                <div class="rls-minihead">${t('set_voice_cast')}</div>
                <div id="rls-voice-cast" class="rls-voice-cast"></div>`)}
            ${sub(`🗜 ${t('set_sec_compress')}`, `
                <label class="checkbox_label"><input type="checkbox" id="rls-compress"> ${t('set_compress')}</label>
                ${num(t('set_compress_over'), 'rls-compress-over', 'min="100" max="4000" step="50"')}`)}
        </div>
    </div>
</div>`;
}

export function setupUI() {
    $('.rls-settings').remove();
    $('#extensions_settings').append(settingsHtml());
    $('.rls-settings .rls-drawer-toggle').on('click', function () {
        $('#rls-drawer').slideToggle();
        $(this).find('.inline-drawer-icon').toggleClass('down up');
    });
    $('#rls-enabled').prop('checked', settings.enabled).on('change', function () {
        settings.enabled = this.checked; saveSettings();
        renderRosterButton();
        if (!this.checked) closeNovel();
        if (this.checked) restoreOnLoad();
        else { clearAllBubbles(); updateInjection(); }
    });
    $('#rls-lang').val(settings.language || 'en').on('change', function () {
        settings.language = $(this).val(); saveSettings();
        setupUI();
        novelMenuItem();
        $('#rls-drawer').show();
        $('.rls-settings .inline-drawer-icon').removeClass('down').addClass('up');
        renderRosterButton();
    });
    $('#rls-base').val(settings.baseUrl).on('change', function () { settings.baseUrl = $(this).val().trim(); saveSettings(); });
    $('#rls-key').val(settings.apiKey).on('change', function () { settings.apiKey = $(this).val().trim(); saveSettings(); });
    $('#rls-model').val(settings.model).on('change', function () { settings.model = $(this).val().trim(); saveSettings(); });
    $('#rls-temp').val(settings.temperature).on('change', function () { const v = parseFloat($(this).val()); settings.temperature = isFinite(v) ? Math.max(0, Math.min(2, v)) : 0.9; $(this).val(settings.temperature); saveSettings(); });
    $('#rls-chance').val(settings.barkChance).on('change', function () { settings.barkChance = Math.max(0, Math.min(100, parseInt($(this).val()) || 0)); $(this).val(settings.barkChance); saveSettings(); });
    $('#rls-max').val(settings.maxBarks).on('change', function () { settings.maxBarks = Math.max(1, Math.min(4, parseInt($(this).val()) || 2)); $(this).val(settings.maxBarks); saveSettings(); });
    $('#rls-cd').val(settings.cooldown).on('change', function () { settings.cooldown = Math.max(0, parseInt($(this).val()) || 0); $(this).val(settings.cooldown); saveSettings(); });
    $('#rls-calls-n').text(apiCallCount);
    // (1.10.0) the voice
    $('#rls-voice-on').prop('checked', !!settings.voiceOn).on('change', function () { settings.voiceOn = this.checked; saveSettings(); if (!this.checked) voiceStop(); if (uiState.novel && uiState.novel.voiceSync) uiState.novel.voiceSync(); });
    const vsrcShow = () => {
        $('.rls-settings .rls-vsrc').each(function () { $(this).toggle(String($(this).data('src')).split(' ').includes(settings.voiceSrc)); });
        let host = ''; try { host = new URL(apiUrl()).host; } catch (e) { host = ''; }
        $('#rls-voice-scene-note').text(t('voice_scene_note', { host: host || '—' }));
    };
    $('#rls-voice-src').val(settings.voiceSrc).on('change', function () { const v = $(this).val(); settings.voiceSrc = ['google', 'scene', 'own'].includes(v) ? v : 'google'; saveSettings(); vsrcShow(); if (uiState.novel && uiState.novel.voiceSync) uiState.novel.voiceSync(); });
    $('#rls-voice-url').val(settings.voiceUrl).on('change', function () { settings.voiceUrl = String($(this).val() || '').trim().slice(0, 200); saveSettings(); if (uiState.novel && uiState.novel.voiceSync) uiState.novel.voiceSync(); });
    $('#rls-voice-key2').val(settings.voiceKey2).on('change', function () { settings.voiceKey2 = String($(this).val() || '').trim().slice(0, 200); saveSettings(); if (uiState.novel && uiState.novel.voiceSync) uiState.novel.voiceSync(); });
    $('#rls-voice-model-oai').val(settings.voiceModelOai).on('change', function () { const v = String($(this).val() || '').trim(); settings.voiceModelOai = /^[\w.\-\/:]{2,100}$/.test(v) ? v : 'gpt-4o-mini-tts'; $(this).val(settings.voiceModelOai); saveSettings(); });
    $('#rls-base').on('change.vsrc', vsrcShow);
    vsrcShow();
    $('#rls-voice-key').val(settings.voiceKey).on('change', function () { settings.voiceKey = String($(this).val() || '').trim().slice(0, 200); saveSettings(); if (uiState.novel && uiState.novel.voiceSync) uiState.novel.voiceSync(); });
    $('#rls-voice-model').val(settings.voiceModel).on('change', function () { const v = String($(this).val() || '').trim(); settings.voiceModel = /^[\w.\-]{3,80}$/.test(v) ? v : 'gemini-3.8-flash-tts'; settings.voiceShape = ''; $(this).val(settings.voiceModel); saveSettings(); });
    $('#rls-voice-auto').prop('checked', !!settings.voiceAuto).on('change', function () { settings.voiceAuto = this.checked; saveSettings(); });
    $('#rls-voice-narr').html(voiceOptions(settings.voiceNarr, true)).on('change', function () { const v = $(this).val(); settings.voiceNarr = v === 'off' || VOICE_BY_ID[v] ? v : 'narrator'; saveSettings(); if (uiState.novel && uiState.novel.voiceSync) uiState.novel.voiceSync(); });
    $('#rls-voice-narrtest').on('click', () => voiceTest(settings.voiceNarr === 'off' ? 'narrator' : settings.voiceNarr));
    $('#rls-voice-vol').val(settings.voiceVol).on('input change', function () { const v = parseFloat($(this).val()); settings.voiceVol = isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.9; if (voicePlayer) voicePlayer.audio.volume = settings.voiceVol; saveSettings(); });
    const jaLock = () => $('#rls-voice-ja-narr').prop('disabled', !settings.voiceJa).closest('label').css('opacity', settings.voiceJa ? '' : '.55');
    $('#rls-voice-ja').prop('checked', !!settings.voiceJa).on('change', function () { settings.voiceJa = this.checked; saveSettings(); jaLock(); });
    $('#rls-voice-ja-narr').prop('checked', !!settings.voiceJaNarr).on('change', function () { settings.voiceJaNarr = this.checked; saveSettings(); });
    jaLock();
    $('#rls-voice-pick').prop('checked', settings.voicePick !== false).on('change', function () { settings.voicePick = this.checked; saveSettings(); });
    paintVoiceCast(); bindVoiceCast();
    $('#rls-react-user').prop('checked', settings.reactToUser).on('change', function () { settings.reactToUser = this.checked; saveSettings(); });
    $('#rls-user-chance').val(settings.userBarkChance).on('change', function () { settings.userBarkChance = Math.max(0, Math.min(100, parseInt($(this).val()) || 0)); $(this).val(settings.userBarkChance); saveSettings(); });
    $('#rls-thoughts').prop('checked', settings.allowThoughts).on('change', function () { settings.allowThoughts = this.checked; saveSettings(); });
    $('#rls-chatter').prop('checked', settings.allowChatter).on('change', function () { settings.allowChatter = this.checked; saveSettings(); });
    $('#rls-chatter-chance').val(settings.chatterChance).on('change', function () { settings.chatterChance = Math.max(0, Math.min(100, parseInt($(this).val()) || 0)); $(this).val(settings.chatterChance); saveSettings(); });
    $('#rls-pass').prop('checked', settings.passEnabled).on('change', function () { settings.passEnabled = this.checked; saveSettings(); if (!this.checked) setExtensionPrompt(TURN_KEY, '', 0, 0, false); });
    const paintTurnState = () => {
        const el = document.getElementById('rls-pass-state');
        if (!el) return;
        if (!selected_group) { el.textContent = t('turn_no_group'); return; }
        el.textContent = groupStrategy() === GROUP_MANUAL ? t('turn_state_manual') : t('turn_state_auto');
    };
    $('#rls-pass-manual').on('click', async () => { await setGroupManual(); paintTurnState(); });
    paintTurnState();

    $('#rls-pass-after').prop('checked', settings.passAfterUser).on('change', function () { settings.passAfterUser = this.checked; saveSettings(); });
    $('#rls-pass-between').prop('checked', settings.passBetween).on('change', function () { settings.passBetween = this.checked; saveSettings(); });
    $('#rls-pass-norepeat').prop('checked', settings.passNoRepeat).on('change', function () { settings.passNoRepeat = this.checked; saveSettings(); });
    $('#rls-pass-continue').prop('checked', settings.passContinue).on('change', function () { settings.passContinue = this.checked; saveSettings(); });
    $('#rls-pass-random').prop('checked', settings.passFallbackRandom).on('change', function () { settings.passFallbackRandom = this.checked; saveSettings(); });
    $('#rls-pass-ask').prop('checked', settings.passAskModel).on('change', function () { settings.passAskModel = this.checked; saveSettings(); });
    $('#rls-pass-solo').prop('checked', settings.passSoloVoice).on('change', function () { settings.passSoloVoice = this.checked; saveSettings(); if (!this.checked) setExtensionPrompt(TURN_KEY, '', 0, 0, false); });
    $('#rls-pass-chain').val(settings.passChain).on('change', function () {
        const v = parseInt(this.value, 10); settings.passChain = Number.isFinite(v) ? Math.max(0, Math.min(5, v)) : 1;
        this.value = settings.passChain; saveSettings();
    });
    $('#rls-pass-conf').val(settings.passConfidence).on('change', function () {
        const v = parseFloat(this.value); settings.passConfidence = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.7;
        this.value = settings.passConfidence; saveSettings();
    });
    $('#rls-inject').prop('checked', settings.injectBarks).on('change', function () { settings.injectBarks = this.checked; saveSettings(); updateInjection(); });
    $('#rls-inject-depth').val(settings.injectDepth).on('change', function () { settings.injectDepth = Math.max(0, parseInt($(this).val()) || 0); $(this).val(settings.injectDepth); saveSettings(); updateInjection(); });
    // the depth only means something in the chat: at the top of the prompt SillyTavern ignores it
    const depthLock = () => $('#rls-inject-depth').css('opacity', settings.inChat ? '' : '0.55').attr('title', settings.inChat ? '' : t('set_depth_off'));
    $('#rls-inchat').prop('checked', !!settings.inChat).on('change', function () { settings.inChat = this.checked; saveSettings(); depthLock(); updateInjection(); });
    depthLock();
    $('#rls-quote').prop('checked', settings.quoteReply).on('change', function () { settings.quoteReply = this.checked; saveSettings(); });
    $('#rls-actions').prop('checked', settings.allowActions).on('change', function () { settings.allowActions = this.checked; saveSettings(); });
    $('#rls-autonpc').prop('checked', settings.autoNpc).on('change', function () { settings.autoNpc = this.checked; saveSettings(); });
    $('#rls-faces').prop('checked', settings.lineFaces !== false).on('change', function () { settings.lineFaces = this.checked; saveSettings(); renderAllParts(); });
    $('#rls-off-left').val(settings.offsetLeft).on('change', function () { settings.offsetLeft = Math.max(0, parseInt($(this).val()) || 0); $(this).val(settings.offsetLeft); saveSettings(); syncBubbles(); });
    $('#rls-off-right').val(settings.offsetRight).on('change', function () { settings.offsetRight = Math.max(0, parseInt($(this).val()) || 0); $(this).val(settings.offsetRight); saveSettings(); syncBubbles(); });
    $('#rls-parts-auto').prop('checked', settings.partsAuto !== false).on('change', function () { settings.partsAuto = this.checked; saveSettings(); });
    $('#rls-parts-style').val(settings.partsStyle).on('change', function () { settings.partsStyle = this.value; saveSettings(); renderAllParts(); });
    $('#rls-parts-anim').val(settings.partsAnim).on('change', function () { settings.partsAnim = this.value; saveSettings(); });
    $('#rls-parts-fold').prop('checked', settings.partsFold !== false).on('change', function () { settings.partsFold = this.checked; saveSettings(); renderAllParts(); });
    $('#rls-parts-code').prop('checked', settings.partsCodeFirst !== false).on('change', function () { settings.partsCodeFirst = this.checked; saveSettings(); });
    $('#rls-parts-solo').prop('checked', settings.partsSolo === true).on('change', function () { settings.partsSolo = this.checked; saveSettings(); renderAllParts(); });
    $('#rls-parts-fonts').prop('checked', settings.partsFonts !== false).on('change', function () { settings.partsFonts = this.checked; saveSettings(); renderAllParts(); });
    $('#rls-novel-btn').prop('checked', settings.novelBtn !== false).on('change', function () { settings.novelBtn = this.checked; saveSettings(); renderAllParts(); });
    $('#rls-cg-auto').prop('checked', settings.cgAuto !== false).on('change', function () { settings.cgAuto = this.checked; saveSettings(); });
    const novelLook = () => { if (uiState.novel && uiState.novel.look) uiState.novel.look(); };
    $('#rls-novel-box').val(settings.novelBox).on('change', function () { settings.novelBox = this.value; saveSettings(); novelLook(); });
    $('#rls-novel-sprite').val(settings.novelSprite).on('change', function () { settings.novelSprite = this.value; saveSettings(); novelLook(); });
    $('#rls-novel-face').val(settings.novelFace).on('change', function () { settings.novelFace = this.value; saveSettings(); novelLook(); });
    $('#rls-novel-hud').prop('checked', settings.novelHud !== false).on('change', function () { settings.novelHud = this.checked; saveSettings(); novelLook(); });
    $('.rls-novel-info').each(function () { this.checked = settings.novelInfo[this.dataset.k] !== false; }).on('change', function () { settings.novelInfo[this.dataset.k] = this.checked; saveSettings(); novelLook(); });
    const fightMore = () => $('.rls-fight-more').toggle(settings.novelFight !== 'off');
    $('#rls-novel-fight').val(settings.novelFight).on('change', function () { settings.novelFight = this.value; saveSettings(); fightMore(); novelLook(); });
    $('.rls-novel-fshow').each(function () { this.checked = !!settings.novelFightShow[this.dataset.k]; }).on('change', function () { settings.novelFightShow[this.dataset.k] = this.checked; saveSettings(); novelLook(); });
    fightMore();
    $('#rls-novel-place').prop('checked', settings.novelPlace !== false).on('change', function () { settings.novelPlace = this.checked; saveSettings(); novelLook(); });
    $('#rls-novel-atmo').prop('checked', settings.novelAtmo !== false).on('change', function () { settings.novelAtmo = this.checked; saveSettings(); novelLook(); });
    $('#rls-novel-open').on('click', () => { if (!settings.enabled) { toastr.info(t('set_enable')); return; } if (isChatOpen()) openNovel(); });
    $('#rls-pass-toast').prop('checked', !!settings.passToast).on('change', function () { settings.passToast = this.checked; saveSettings(); });
    $('#rls-compress').prop('checked', settings.compress !== false).on('change', function () { settings.compress = this.checked; saveSettings(); });
    $('#rls-compress-over').val(settings.compressOver).on('change', function () { const v = parseInt(this.value, 10); settings.compressOver = Number.isFinite(v) ? Math.max(100, Math.min(4000, v)) : 400; this.value = settings.compressOver; saveSettings(); });
    $('#rls-mappres').prop('checked', settings.mapPresence !== false).on('change', function () { settings.mapPresence = this.checked; saveSettings(); });
    $('#rls-auto').prop('checked', settings.autoPresence).on('change', function () { settings.autoPresence = this.checked; saveSettings(); });
}
