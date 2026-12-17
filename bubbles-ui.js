import { getContext } from '../../../extensions.js';
import { characters } from '../../../../script.js';
import { settings, uiState, hooks, saveScene } from './state.js';
import { avatarHtml, escapeHtml, miniMd } from './utils.js';
import { t } from './i18n.js';
import { processMessage, updateInjection } from './barks.js';
import { askCharacter, regenOneBark } from './turn.js';

export let rlsLayer = null;
export const rlsBubbles = new Map();   // `${messageId}::${idx}` -> { bubble, messageElement, idx, stir }

export function initLayer() {
    rlsLayer = document.getElementById('rls-layer');
    if (!rlsLayer) {
        rlsLayer = document.createElement('div');
        rlsLayer.id = 'rls-layer';
        document.body.appendChild(rlsLayer);
    }
}
export function clearAllBubbles() {
    for (const [, d] of rlsBubbles.entries()) d.bubble.remove();
    rlsBubbles.clear();
}
export function removeBubblesFor(messageId) {
    for (const [key, d] of rlsBubbles.entries()) {
        if (key.startsWith(messageId + '::')) { d.bubble.remove(); rlsBubbles.delete(key); }
    }
}

export function placeX(d, rect) {
    const b = d.bubble;
    const W = b.offsetWidth || 235;
    let tight = false;
    if (d.side === 'left') {
        // anchored by the RIGHT edge so collapse/expand doesn't make it jump
        const anchor = rect.left - 16;
        if (anchor - W < 4) {
            b.style.left = (rect.left + 8) + 'px'; b.style.right = 'auto'; tight = true;
        } else {
            b.style.right = Math.round(window.innerWidth - anchor) + 'px'; b.style.left = 'auto';
        }
    } else {
        let x = rect.right + 16;
        if (x + W > window.innerWidth - 4) { x = Math.max(4, rect.right - W - 8); tight = true; }
        if (d.wIndent && !tight) x -= 14;   // the second whisperer leans in
        b.style.left = Math.round(x) + 'px'; b.style.right = 'auto';
    }
    b.classList.toggle('tight', tight);
}

export function placeStir(d, rect) {
    const b = d.bubble;
    let x = rect.left - 42;
    if (x < 4) x = rect.left + 8;
    const y = Math.min(Math.max(0, rect.bottom - 34), window.innerHeight - 96);
    b.style.left = x + 'px';
    b.style.top = y + 'px';
}

export function syncBubbles() {
    if (!settings.enabled) return;
    // group bubbles per message and stack them by their REAL heights: the old fixed
    // steps (84/52px) made tall two-line bubbles overlap the next one in the column
    const byMsg = new Map();
    // the bubbles float only over the chat's own height: never over the top bar or the message box
    let chatBottom = 0;
    if (rlsLayer) {
        const ch = document.getElementById('chat');
        const cr = ch ? ch.getBoundingClientRect() : null;
        if (cr && cr.height > 0) chatBottom = cr.bottom;
        const clip = cr && cr.height > 0 ? `inset(${Math.max(0, Math.round(cr.top))}px 0 ${Math.max(0, Math.round(window.innerHeight - cr.bottom))}px 0)` : '';
        if (rlsLayer.style.clipPath !== clip) rlsLayer.style.clipPath = clip;
    }
    for (const [key, d] of rlsBubbles.entries()) {
        if (!document.body.contains(d.messageElement)) { d.bubble.remove(); rlsBubbles.delete(key); continue; }
        const mid = key.split('::')[0];
        if (!byMsg.has(mid)) byMsg.set(mid, []);
        byMsg.get(mid).push(d);
    }
    for (const [, list] of byMsg.entries()) {
        const rect = list[0].messageElement.getBoundingClientRect();
        const off = rect.bottom < -40 || rect.top > window.innerHeight + 40;
        let yL = rect.top + Math.max(0, settings.offsetLeft);
        let yR = rect.top + Math.max(0, settings.offsetRight);
        list.sort((a, b) => ((a.stir ? 1 : 0) - (b.stir ? 1 : 0)) || (a.idx - b.idx));
        const placed = { left: [], right: [] };
        for (const d of list) {
            const b = d.bubble;
            b.style.opacity = off ? '0' : '1';
            b.style.pointerEvents = off ? 'none' : 'auto';
            if (off) continue;
            if (d.stir) { placeStir(d, rect); continue; }
            placeX(d, rect);
            const h = b.offsetHeight || 40;
            const gap = b.classList.contains('whisper') ? 6 : 10;
            if (d.side === 'left') { placed.left.push([b, yL]); yL += h + gap; }
            else { placed.right.push([b, yR]); yR += h + gap; }
        }
        /* a column that would run past the bottom of the chat (the newest message on a phone, where the
           offset below its top is taller than what is left of the screen) slides up to stay in sight,
           never above the top of its own message */
        for (const [side, end] of [['left', yL], ['right', yR]]) {
            const col = placed[side];
            if (!col.length) continue;
            const over = chatBottom > 0 ? Math.min(end - 10 - (chatBottom - 6), col[0][1] - rect.top) : 0;
            col.forEach(([b, y]) => { b.style.top = Math.round(y - Math.max(0, over)) + 'px'; });
        }
    }
}

// heights animate for ~0.22s on collapse/expand — settle the stack again after that
export function syncSoon() { syncBubbles(); setTimeout(syncBubbles, 260); }

export function renderBarks(messageId, startCollapsed = false) {
    initLayer();
    removeBubblesFor(messageId);
    if (!settings.enabled) return;

    const mesEl = document.querySelector(`.mes[mesid="${messageId}"]`);
    if (!mesEl) return;   // player messages carry bubbles too now

    const ctx = getContext();
    const msg = ctx.chat[messageId];
    const barks = (msg && msg.extra && Array.isArray(msg.extra.rls_barks) && (msg.extra.rls_swipe ?? 0) === (msg.swipe_id ?? 0))
        ? msg.extra.rls_barks : [];

    // layout pass: normals alternate left/right in 84px rows; whispers stack in a tight
    // column on the right below them — a hushed side-conversation
    // sides only: vertical stacking is measured live in syncBubbles by real heights
    let nNormal = 0;
    let firstWhisperer = null;
    const layout = barks.map(b => {
        if (b.kind === 'whisper') {
            if (firstWhisperer === null) firstWhisperer = b.name;
            return { side: 'right', wIndent: b.name !== firstWhisperer };
        }
        const side = nNormal % 2 === 0 ? 'left' : 'right';
        nNormal++;
        return { side, wIndent: false };
    });

    barks.forEach((b, i) => {
        const think = b.kind === 'think';
        const whisper = b.kind === 'whisper';
        const side = layout[i].side;
        let hue = 0; for (const ch of String(b.name || '')) hue = (hue * 31 + ch.charCodeAt(0)) % 360;
        const chip = document.createElement('div');
        chip.className = `rls-chip ${side} ${think ? 'think' : ''} ${whisper ? 'whisper' : ''} ${startCollapsed ? 'collapsed' : ''}`;
        chip.style.setProperty('--rls-hue', String(hue));
        chip.innerHTML = `
            <div class="rls-mini">${avatarHtml(b.name)}${think ? '<span class="rls-mini-th">💭</span>' : ''}</div>
            <div class="rls-full">
                <div class="rls-head">
                    ${avatarHtml(b.name)}
                    <span class="rls-name">${escapeHtml(b.name)}${think ? ' 💭' : ''}${whisper ? ' 🗨' : ''}</span>
                    <span class="rls-acts">
                        <i class="fa-solid fa-comment rls-reply" role="button" tabindex="0" title="${escapeHtml(t('bark_reply_title', { name: b.name }))}" aria-label="${escapeHtml(t('bark_reply_title', { name: b.name }))}"></i>
                        <i class="fa-solid fa-rotate rls-regen" role="button" tabindex="0" title="${escapeHtml(t('bark_regen_title'))}" aria-label="${escapeHtml(t('bark_regen_title'))}"></i>
                        <i class="fa-solid fa-xmark rls-del" role="button" tabindex="0" title="${escapeHtml(t('bark_del_title'))}" aria-label="${escapeHtml(t('bark_del_title'))}"></i>
                    </span>
                </div>
                ${b.action ? `<div class="rls-action">*${escapeHtml(b.action)}*</div>` : ''}
                <div class="rls-text">${think ? '<i>' : ''}${miniMd(b.text)}${think ? '</i>' : ''}</div>
                <div class="rls-ask">
                    <input type="text" class="rls-ask-in" placeholder="${escapeHtml(t('ask_ph', { name: b.name }))}" maxlength="300">
                    <i class="fa-solid fa-paper-plane rls-ask-send" role="button" tabindex="0" aria-label="${escapeHtml(t('bark_reply_title', { name: b.name }))}"></i>
                </div>
            </div>`;
        chip.style.animationDelay = `0s, ${(Math.random() * 2.4).toFixed(2)}s`;   // desync the bobbing
        rlsLayer.appendChild(chip);
        const isNpc = !characters.some(c => c.name === b.name);
        // 💬 opens a tiny reply box right in the bubble: you speak, THEIR card answers
        chip.querySelector('.rls-reply').addEventListener('click', (e) => {
            e.stopPropagation();
            chip.classList.remove('collapsed');
            chip.classList.toggle('asking');
            if (chip.classList.contains('asking')) chip.querySelector('.rls-ask-in').focus();
            syncSoon();
        });
        const askIn = chip.querySelector('.rls-ask-in');
        askIn.addEventListener('click', (e) => e.stopPropagation());
        askIn.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (e.key === 'Enter') { askCharacter(b, isNpc, askIn.value); askIn.value = ''; chip.classList.remove('asking'); syncSoon(); }
        });
        chip.querySelector('.rls-regen').addEventListener('click', (e) => {
            e.stopPropagation();
            regenOneBark(messageId, i);
        });
        chip.querySelector('.rls-ask-send').addEventListener('click', (e) => {
            e.stopPropagation();
            askCharacter(b, isNpc, askIn.value);
            askIn.value = '';
            chip.classList.remove('asking');
            syncSoon();
        });
        chip.querySelector('.rls-del').addEventListener('click', (e) => {
            e.stopPropagation();
            const m = getContext().chat[messageId];
            if (m && m.extra && Array.isArray(m.extra.rls_barks)) {
                m.extra.rls_barks.splice(i, 1);
                saveScene();
                renderBarks(messageId);
                updateInjection();   // a dismissed line leaves the prompt too
            }
        });
        // the small icons answer Enter and Space like buttons
        chip.querySelectorAll('[role="button"]').forEach(el => el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); el.click(); }
        }));
        chip.addEventListener('click', (e) => {
            if (e.target.closest('.rls-acts')) return;
            chip.classList.toggle('collapsed');
            syncSoon();
        });
        const d = { bubble: chip, messageElement: mesEl, idx: i, stir: false, side: layout[i].side, wIndent: layout[i].wIndent };
        rlsBubbles.set(`${messageId}::${i}`, d);
    });

    // the "stir the scene" wand floats only on the newest message
    if ((ctx.chat.length - 1) === messageId) {
        // the wand of an older message stays behind otherwise: one wand, on the newest message only
        for (const [key, d] of rlsBubbles.entries()) if (d.stir && !key.startsWith(messageId + '::')) { d.bubble.remove(); rlsBubbles.delete(key); }
        const wand = document.createElement('div');
        wand.className = 'rls-stir-float';
        wand.title = t('bark_more_title');
        wand.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i>';
        wand.addEventListener('click', () => {
            wand.classList.add('busy');   // renderBarks() at the end rebuilds the wand fresh
            processMessage(messageId, true);
        });
        rlsLayer.appendChild(wand);
        const d = { bubble: wand, messageElement: mesEl, idx: barks.length, stir: true };
        rlsBubbles.set(`${messageId}::stir`, d);
    }
    syncBubbles();   // one layout pass with real heights
    if (uiState.novel && uiState.novel.syncBarks) uiState.novel.syncBarks();
}

// your line goes to the main chat, then the character's own card answers it:
