import { getContext } from '../../../extensions.js';
import { eventSource, event_types, setExtensionPrompt } from '../../../../script.js';
import { selected_group } from '../../../group-chats.js';
import './suite-core.js';   // the suite's shared core: one seal for the floating buttons, the request queue, one "when and where"
import { settings, uiState, hooks, loadSettings, diaryNpcs, isChatOpen } from './state.js';
import { partsHash, setFaceLookup } from './utils.js';
import { cutPick, cutDisarm, cutNotes, cutOnGenerate, cutOnReply, renderRosterButton } from './roster-ui.js';
import { processMessage } from './barks.js';
import { TURN_KEY, noteSentBox, passTheTurn, restoreOnLoad, soloMark, turnLog } from './turn.js';
import { clearAllBubbles, initLayer, renderBarks, rlsBubbles, syncBubbles } from './bubbles-ui.js';
import { paintVoiceCast, sanitizeVoiceSettings, voiceDedupeSaved } from './voice.js';
import { spritesOf, spritePeople, closeScene } from './sprites.js';
import { askParts, partFace, partsShowText, refoldParts, renderAllParts, renderParts } from './parts.js';
import { addNovelButton, addSplitButton, cgAsk, cgOrder, closeNovel, exploring, lastReplyId, novelMenuItem, novelOnReply, openNovel, playInNovel, roomMark } from './novel.js';
import { setupUI } from './settings-ui.js';

setFaceLookup(partFace);
hooks.onSanitizeVoices = sanitizeVoiceSettings;
hooks.onVoiceDedupe = voiceDedupeSaved;
hooks.onRenderBarks = renderBarks;
hooks.onMarkBarkBusy = (messageId, i) => {
    const d = rlsBubbles.get(`${messageId}::${i}`);
    if (d) d.bubble.classList.add('rls-busy');
};
hooks.isCgAsk = cgAsk;
hooks.onCgOrder = cgOrder;
hooks.onAddNovelButton = addNovelButton;
hooks.onAddSplitButton = addSplitButton;
hooks.onPlayInNovel = playInNovel;
hooks.isExploring = exploring;

jQuery(() => {
    loadSettings();
    console.log(`[Living Scene] loaded — who speaks next: ${settings.passEnabled ? 'ON' : 'OFF'}, fallback to a random enabled member: ${settings.passFallbackRandom ? 'ON' : 'OFF'}`);
    setupUI();
    renderRosterButton();
    initLayer();
    novelMenuItem();   // the wand menu: "Novel mode" (SillyTavern builds that menu late: again once the app is ready)
    if (event_types.APP_READY) eventSource.on(event_types.APP_READY, () => { novelMenuItem(); voiceDedupeSaved(); paintVoiceCast(); });
    setTimeout(novelMenuItem, 1500);

    // keep the floating bubbles glued to their messages (coalesced per animation frame)
    let syncRaf = 0, chatObs = null, chatObsTarget = null;
    const scheduleSyncBubbles = () => {
        if (syncRaf) return;
        syncRaf = requestAnimationFrame(() => { syncRaf = 0; syncBubbles(); });
    };
    const bindChatObserver = () => {
        const el = document.getElementById('chat');
        if (!el || el === chatObsTarget) return;
        if (chatObs) { try { chatObs.disconnect(); } catch (e) { /* gone */ } }
        if (chatObsTarget) chatObsTarget.removeEventListener('scroll', scheduleSyncBubbles);
        chatObsTarget = el;
        el.addEventListener('scroll', scheduleSyncBubbles, { passive: true });
        chatObs = new MutationObserver(scheduleSyncBubbles);
        chatObs.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class'] });
    };
    bindChatObserver();
    window.addEventListener('resize', scheduleSyncBubbles, { passive: true });

    // Meanwhile — first, so the reply is marked before the barks, the turn and the room look at it
    eventSource.on(event_types.MESSAGE_RECEIVED, (id) => { try { cutOnReply(Number(id)); } catch (e) { console.warn('[Living Scene] cutaway', e); } });
    eventSource.on(event_types.GENERATION_STARTED, (type) => { try { cutOnGenerate(type); } catch (e) { } });
    ['MESSAGE_SENT', 'MESSAGE_DELETED', 'MESSAGE_SWIPED', 'CHAT_CHANGED'].forEach(k => { if (event_types[k]) eventSource.on(event_types[k], () => { if (k === 'CHAT_CHANGED') { cutDisarm(); cutPick.clear(); } setTimeout(() => { try { cutNotes(); } catch (e) { } }, 50); }); });
    eventSource.on(event_types.CHAT_CHANGED, () => {
        bindChatObserver();
        voiceDedupeSaved();
        paintVoiceCast();
        $('#rls-roster').removeClass('visible');
        clearAllBubbles();
        renderRosterButton();
        setTimeout(restoreOnLoad, 150);
    });

    /* Your message is still inside SillyTavern's group wrapper when MESSAGE_SENT
       fires — saving the chat, deciding nobody replies on Manual — and the wrapper
       silently ignores anything started while it runs. So the message is noted
       here and the turn is decided on GROUP_WRAPPER_FINISHED, once it is free. */
    const hasWrapperEvents = !!event_types.GROUP_WRAPPER_FINISHED;
    let pendingTurn = null;          // { id, fromUser }

    eventSource.on(event_types.MESSAGE_RECEIVED, (messageId) => {
        setTimeout(() => processMessage(messageId), 60);
        if (hasWrapperEvents && selected_group) pendingTurn = { id: messageId, fromUser: false };
        else setTimeout(() => passTheTurn(messageId, false), 400);
    });

    eventSource.on(event_types.MESSAGE_SENT, (messageId) => {
        noteSentBox();                       // in a group the line is still in the box here
        roomMark(messageId);
        uiState.turnChain = 0;                       // the player wrote: the chain starts over
        if (settings.reactToUser) setTimeout(() => processMessage(messageId), 60);
        if (hasWrapperEvents && selected_group) {
            const job = { id: messageId, fromUser: true };
            pendingTurn = job;
            turnLog(`message #${messageId} sent — deciding once the group is free`);
            // if the "group finished" signal never comes, do not wait forever
            setTimeout(() => {
                if (pendingTurn !== job) return;
                pendingTurn = null;
                turnLog('no "group finished" signal after 3s — deciding anyway');
                passTheTurn(job.id, job.fromUser);
            }, 3000);
        } else setTimeout(() => passTheTurn(messageId, true), 400);
    });

    if (hasWrapperEvents) {
        eventSource.on(event_types.GROUP_WRAPPER_FINISHED, () => {
            const job = pendingTurn;
            pendingTurn = null;
            if (!job) return;
            // let the wrapper's own cleanup settle before starting a new one
            setTimeout(() => passTheTurn(job.id, job.fromUser), 150);
        });
    }

    eventSource.on(event_types.CHAT_CHANGED, () => {
        uiState.turnChain = 0;
        uiState.turnWarned = false;
        uiState.turnQueued = null;
        uiState.turnNoteFor = '';
        setExtensionPrompt(TURN_KEY, '', 0, 0, false);
    });

    // knowing whether ST is mid-generation is what keeps /trigger from colliding
    eventSource.on(event_types.GENERATION_STARTED, () => { uiState.generating = true; });
    ['GENERATION_ENDED', 'GENERATION_STOPPED', 'MESSAGE_RECEIVED'].forEach(k => {
        if (event_types[k]) eventSource.on(event_types[k], () => { uiState.generating = false; });
    });

    eventSource.on(event_types.MESSAGE_SWIPED, (messageId) => {
        // the old barks reacted to the swiped-away text — hide them; new ones come
        // with the fresh MESSAGE_RECEIVED for this swipe
        renderBarks(messageId);
    });

    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, (messageId) => {
        const m = getContext().chat[messageId];
        const isLast = messageId === (getContext().chat.length - 1);
        if ((m && m.extra && Array.isArray(m.extra.rls_barks)) || isLast) renderBarks(messageId);
    });

    eventSource.on(event_types.MESSAGE_EDITED, (messageId) => {
        const m = getContext().chat[messageId];
        if (m && m.extra && Array.isArray(m.extra.rls_barks)) renderBarks(messageId);
    });

    // the scene by roles: drawn whenever SillyTavern draws a message's text again
    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, (messageId) => { renderParts(messageId); refoldParts(); });
    ['MESSAGE_UPDATED', 'MESSAGE_SWIPED', 'MESSAGE_EDITED'].forEach(k => {
        if (event_types[k]) eventSource.on(event_types[k], (messageId) => setTimeout(() => renderParts(messageId), 30));
    });
    eventSource.on(event_types.CHAT_CHANGED, () => {
        partsShowText.clear(); closeScene(); spritePeople.clear(); setTimeout(renderAllParts, 400);
        // the novel stays the way you left it: open in the next chat too
        setTimeout(() => {
            if (!settings.enabled || !settings.novel || !isChatOpen()) { closeNovel(); return; }
            if (uiState.novel) { uiState.novel.idx = -1; uiState.novel.sprites = {}; uiState.novel.refresh(lastReplyId()); } else openNovel();
        }, 500);
    });
    eventSource.on(event_types.MESSAGE_RECEIVED, id => { if (uiState.novel) novelOnReply(Number(id)); });
    // your own message: shown at once (it is yours, nothing to wait for)
    [event_types.MESSAGE_SENT, event_types.USER_MESSAGE_RENDERED].forEach(ev => { if (ev) eventSource.on(ev, () => setTimeout(() => { if (!uiState.novel) return; const chat = getContext().chat || []; const last = chat.length - 1; if (last >= 0 && chat[last].is_user) uiState.novel.refresh(last); }, 30)); });
    [event_types.MESSAGE_SWIPED].forEach(ev => { if (ev) eventSource.on(ev, id => { if (uiState.novel) { uiState.novel.follow = true; setTimeout(() => uiState.novel && uiState.novel.refresh(Number(id)), 40); } }); });
    [event_types.MESSAGE_DELETED, event_types.MESSAGE_EDITED, event_types.MESSAGE_UPDATED, event_types.GENERATION_STARTED, event_types.GENERATION_ENDED, event_types.GENERATION_STOPPED].forEach(ev => { if (ev) eventSource.on(ev, () => { if (uiState.novel) setTimeout(() => uiState.novel && uiState.novel.refresh(null), 40); }); });
    // a portrait put into the diary shows on the blocks already drawn, not only on the next reply
    let diaryFaces = '';
    eventSource.on(event_types.SETTINGS_UPDATED, () => {
        const sig = diaryNpcs().map(n => `${n.name}:${typeof n.portrait === 'string' ? n.portrait.length : 0}`).join('|');
        if (sig === diaryFaces) return;
        const first = !diaryFaces && !sig;
        diaryFaces = sig;
        if (!first && document.querySelector('#chat .rls-parts')) { uiState.candCache = null; renderAllParts(); }
    });
    // a finished reply is read once, after the bubbles have had their turn
    eventSource.on(event_types.MESSAGE_RECEIVED, (messageId) => { soloMark(messageId); roomMark(messageId); setTimeout(() => { if (settings.partsAuto !== false || uiState.novel) askParts(messageId); }, 300); });
    /* a split reply whose text changed afterwards (you edited it, an extension rewrote it): its blocks no
       longer fit and it fell back to plain text — with the split on by itself, it is read again */
    const restale = {};
    ['MESSAGE_UPDATED', 'MESSAGE_EDITED'].forEach(k => {
        if (event_types[k]) eventSource.on(event_types[k], messageId => {
            const id = Number(messageId);
            clearTimeout(restale[id]);
            restale[id] = setTimeout(() => {
                if (!(settings.partsAuto !== false || uiState.novel)) return;
                const m = getContext().chat[id];
                if (!m || m.is_user || m.is_system) return;
                const sv = m.extra && m.extra.rls_parts && m.extra.rls_parts[m.swipe_id ?? 0];
                if (sv && sv.h !== partsHash(m.mes) && !document.querySelector(`#chat .mes[mesid="${id}"] .mes_text textarea`)) askParts(id);
            }, 500);
        });
    });
    // editing needs the real text: the blocks step aside while the editor is open
    $(document).on('click', '.mes_edit', function () {
        const mes = this.closest('.mes');
        if (!mes) return;
        const p = mes.querySelector('.rls-parts'); if (p) p.remove();
        const tx = mes.querySelector('.mes_text'); if (tx) tx.classList.remove('rls-hidden');
    });
});
