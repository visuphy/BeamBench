/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// ui-shell.js — Application chrome: top bar, component library, scene outliner, inspector tabs,
// collapsible panels, view toolbar, status bar, toasts and the shortcuts sheet.

import { icon, brandMark, CATEGORIES, COMPONENTS } from './ui-icons.js?v=1.1.0';

const $ = id => document.getElementById(id);
const root = document.documentElement;
let callbacks = {};

/* ---------------------------------------------------------------------------------------------
 * Persistence (per-viewer conveniences only)
 * ------------------------------------------------------------------------------------------- */
function readPref(key, fallback) {
    try { return localStorage.getItem(`beambench.${key}`) ?? fallback; } catch { return fallback; }
}
function writePref(key, value) {
    try { localStorage.setItem(`beambench.${key}`, value); } catch { /* storage unavailable */ }
}

/* ---------------------------------------------------------------------------------------------
 * Icons
 * ------------------------------------------------------------------------------------------- */
export function hydrateIcons(scope = document) {
    for (const slot of scope.querySelectorAll('[data-icon]')) {
        const size = Number(slot.dataset.size) || 18;
        slot.outerHTML = icon(slot.dataset.icon, { size });
    }
    for (const slot of scope.querySelectorAll('[data-brand]')) slot.outerHTML = brandMark(30);
}

/* ---------------------------------------------------------------------------------------------
 * Component library
 * ------------------------------------------------------------------------------------------- */
function buildLibrary() {
    const palette = $('palette');
    const frag = document.createDocumentFragment();
    for (const category of CATEGORIES) {
        const group = document.createElement('section');
        group.className = 'pal-group';
        group.dataset.cat = category.id;
        const title = document.createElement('h4');
        title.className = 'pal-group-title';
        title.textContent = category.title;
        const list = document.createElement('div');
        list.className = 'pal-list';
        for (const type of category.items) {
            const entry = COMPONENTS[type];
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'pal-item';
            button.draggable = true;
            button.dataset.type = type;
            button.dataset.cat = category.id;
            button.dataset.search = `${entry.name} ${category.title} ${entry.desc}`.toLowerCase();
            button.title = `${entry.name} — ${entry.desc}`;
            button.setAttribute('aria-label', `Add ${entry.name}`);
            button.innerHTML = `<span class="pal-chip">${icon(entry.icon, { size: 20 })}</span><span class="pal-name">${entry.name}</span>`;
            list.append(button);
        }
        group.append(title, list);
        frag.append(group);
    }
    const empty = document.createElement('p');
    empty.className = 'pal-empty';
    empty.id = 'palette-empty';
    empty.hidden = true;
    empty.textContent = 'No components match your search.';
    frag.append(empty);
    palette.append(frag);
}

function makeGhost(type) {
    const entry = COMPONENTS[type];
    const ghost = document.createElement('div');
    ghost.className = 'drag-ghost';
    ghost.dataset.cat = entry.cat;
    ghost.innerHTML = `<span class="pal-chip">${icon(entry.icon, { size: 16 })}</span>${entry.name}`;
    document.body.append(ghost);
    return ghost;
}

function isOverViewport(x, y) {
    const target = document.elementFromPoint(x, y);
    return !!target && $('app').contains(target);
}

let suppressClickUntil = 0;

function wireLibrary() {
    const items = [...document.querySelectorAll('#palette .pal-item')];
    for (const button of items) {
        const type = button.dataset.type;

        // Desktop drag & drop (the drop itself is handled on the renderer canvas).
        button.addEventListener('dragstart', event => {
            event.dataTransfer.setData('text/plain', type);
            event.dataTransfer.effectAllowed = 'copy';
            const ghost = makeGhost(type);
            ghost.style.left = '-1000px';
            ghost.style.top = '-1000px';
            try { event.dataTransfer.setDragImage(ghost, 18, 18); } catch { /* unsupported */ }
            setTimeout(() => ghost.remove(), 0);
        });

        // Click / keyboard / tap: place at the center of the view.
        button.addEventListener('click', () => {
            if (Date.now() < suppressClickUntil) return;
            callbacks.onSpawnCenter?.(type);
        });

        // Touch: a sideways swipe drags the component out; a vertical swipe scrolls the library.
        // (.pal-item uses `touch-action: none`, so scrolling is driven manually.)
        button.addEventListener('touchstart', event => {
            if (event.touches.length !== 1) return;
            const start = event.touches[0];
            const scroller = button.closest('.sp-body');
            const startScroll = scroller?.scrollTop ?? 0;
            let mode = null;
            let ghost = null;
            const place = touch => {
                ghost.style.left = `${touch.clientX - ghost.offsetWidth / 2}px`;
                ghost.style.top = `${touch.clientY - ghost.offsetHeight / 2 - 28}px`;
            };
            const move = ev => {
                const touch = ev.touches[0];
                if (!touch) return;
                ev.preventDefault();
                const dx = touch.clientX - start.clientX, dy = touch.clientY - start.clientY;
                if (!mode) {
                    if (Math.hypot(dx, dy) < 8) return;
                    mode = Math.abs(dx) > Math.abs(dy) ? 'drag' : 'scroll';
                    if (mode === 'drag') ghost = makeGhost(type);
                }
                if (mode === 'drag') place(touch);
                else if (scroller) scroller.scrollTop = startScroll - dy;
            };
            const end = ev => {
                window.removeEventListener('touchmove', move);
                window.removeEventListener('touchend', end);
                window.removeEventListener('touchcancel', end);
                if (mode) suppressClickUntil = Date.now() + 450;
                if (mode !== 'drag') return;
                ghost.remove();
                const touch = ev.changedTouches?.[0];
                if (ev.type === 'touchend' && touch && isOverViewport(touch.clientX, touch.clientY)) {
                    callbacks.onSpawnAt?.(type, touch.clientX, touch.clientY);
                }
            };
            window.addEventListener('touchmove', move, { passive: false });
            window.addEventListener('touchend', end);
            window.addEventListener('touchcancel', end);
        }, { passive: true });
    }
}

/* ---------------------------------------------------------------------------------------------
 * Search
 * ------------------------------------------------------------------------------------------- */
let searchQuery = '';

function applySearch() {
    const q = searchQuery.trim().toLowerCase();
    let visible = 0;
    for (const group of document.querySelectorAll('#palette .pal-group')) {
        let groupVisible = 0;
        for (const item of group.querySelectorAll('.pal-item')) {
            const show = !q || item.dataset.search.includes(q);
            item.hidden = !show;
            if (show) groupVisible++;
        }
        group.hidden = groupVisible === 0;
        visible += groupVisible;
    }
    $('palette-empty').hidden = visible > 0;
    for (const row of document.querySelectorAll('#outliner [data-search]')) {
        row.hidden = !!q && !row.dataset.search.includes(q);
    }
}

/* ---------------------------------------------------------------------------------------------
 * Tabs
 * ------------------------------------------------------------------------------------------- */
const tabGroups = {};

function setupTabs(groupName, tabIds, onChange) {
    const tabs = tabIds.map(id => $(id));
    const select = (tab, focus = false) => {
        for (const t of tabs) {
            const on = t === tab;
            t.setAttribute('aria-selected', String(on));
            t.tabIndex = on ? 0 : -1;
            $(t.getAttribute('aria-controls')).hidden = !on;
        }
        if (focus) tab.focus();
        onChange?.(tab.id);
    };
    tabs.forEach((tab, i) => {
        tab.addEventListener('click', () => select(tab));
        tab.addEventListener('keydown', event => {
            const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
            if (!delta) return;
            event.preventDefault();
            select(tabs[(i + delta + tabs.length) % tabs.length], true);
        });
    });
    tabGroups[groupName] = { tabs, select };
}

export function showInspectorTab(name) {
    const group = tabGroups.inspector;
    if (!group) return;
    const tab = group.tabs.find(t => t.id === `tab-${name}`);
    if (tab && tab.getAttribute('aria-selected') !== 'true') group.select(tab);
}

function showLibraryTab(name) {
    const group = tabGroups.library;
    const tab = group?.tabs.find(t => t.id === `tab-${name}`);
    if (tab && tab.getAttribute('aria-selected') !== 'true') group.select(tab);
}

/* ---------------------------------------------------------------------------------------------
 * Panels
 * ------------------------------------------------------------------------------------------- */
export function setLibraryMode(mode, persist = true) {
    root.dataset.library = mode;
    const button = $('library-collapse');
    const label = mode === 'rail' ? 'Expand library' : 'Collapse library';
    button.setAttribute('aria-label', label);
    button.title = label;
    if (persist) writePref('library', mode);
}

/** Expands the library, shows the component list and focuses its search field. */
export function revealLibrary() {
    setLibraryMode('open');
    showLibraryTab('components');
    $('library-search').focus();
}

export function setInspectorVisible(visible, persist = true) {
    root.dataset.inspector = visible ? 'open' : 'hidden';
    if (persist) writePref('inspector', root.dataset.inspector);
}

export function isInspectorVisible() {
    return root.dataset.inspector !== 'hidden';
}

function setupPanels() {
    const narrow = window.matchMedia('(max-width: 1000px)').matches;
    const phone = window.matchMedia('(max-width: 760px)').matches;
    setLibraryMode(readPref('library', narrow ? 'rail' : 'open'), false);
    setInspectorVisible(readPref('inspector', phone ? 'hidden' : 'open') !== 'hidden', false);
    $('library-collapse').addEventListener('click', () => setLibraryMode(root.dataset.library === 'rail' ? 'open' : 'rail'));
    $('inspector-collapse').addEventListener('click', () => setInspectorVisible(false));
    $('inspector-reopen').addEventListener('click', () => setInspectorVisible(true));
}

/* ---------------------------------------------------------------------------------------------
 * Outliner
 * ------------------------------------------------------------------------------------------- */
let outlinerSignature = '';

/**
 * @param {Array<{ id: string, name: string, meta: string, icon: string, cat: string, group: string, selected: boolean }>} items
 */
export function renderOutliner(items) {
    $('objects-count').textContent = String(items.length);
    const list = $('outliner');
    $('outliner-empty').hidden = items.length > 0;
    const signature = items.map(i => `${i.id}|${i.name}|${i.meta}|${i.icon}|${i.cat}|${i.group}`).join('\n');
    if (signature !== outlinerSignature) {
        outlinerSignature = signature;
        const frag = document.createDocumentFragment();
        let lastGroup = null;
        for (const item of items) {
            if (item.group !== lastGroup) {
                lastGroup = item.group;
                const heading = document.createElement('li');
                heading.className = 'outliner-group';
                heading.setAttribute('role', 'presentation');
                heading.textContent = item.group;
                frag.append(heading);
            }
            const li = document.createElement('li');
            li.setAttribute('role', 'presentation');
            li.dataset.search = `${item.name} ${item.meta}`.toLowerCase();
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'outliner-item';
            button.dataset.id = item.id;
            button.dataset.cat = item.cat;
            button.setAttribute('role', 'option');
            button.title = 'Click to select · Ctrl+click to add · Double-click to focus';
            button.innerHTML = `<span class="oi-icon">${icon(item.icon, { size: 14 })}</span><span class="oi-name"></span><span class="oi-meta"></span>`;
            button.querySelector('.oi-name').textContent = item.name;
            button.querySelector('.oi-meta').textContent = item.meta;
            li.append(button);
            frag.append(li);
        }
        list.replaceChildren(frag);
        applySearch();
    }
    const selected = new Set(items.filter(i => i.selected).map(i => i.id));
    for (const button of list.querySelectorAll('.outliner-item')) {
        button.setAttribute('aria-selected', String(selected.has(button.dataset.id)));
    }
}

function wireOutliner() {
    const list = $('outliner');
    list.addEventListener('click', event => {
        const button = event.target.closest('.outliner-item');
        if (button) callbacks.onOutlinerSelect?.(button.dataset.id, event.ctrlKey || event.metaKey);
    });
    list.addEventListener('dblclick', event => {
        const button = event.target.closest('.outliner-item');
        if (button) callbacks.onOutlinerFocus?.(button.dataset.id);
    });
}

/* ---------------------------------------------------------------------------------------------
 * Status bar, history buttons, view toggles
 * ------------------------------------------------------------------------------------------- */
export function setInteractionStatus(text, status) {
    const out = $('sb-interaction-count');
    if (out.value !== text) out.value = text;
    $('sb-interactions').dataset.status = status;
}

export function setSelectionStatus(text) {
    const el = $('sb-selection-text');
    if (el.textContent !== text) el.textContent = text;
}

export function setHistoryState({ canUndo, canRedo }) {
    $('btn-undo').disabled = !canUndo;
    $('btn-redo').disabled = !canRedo;
}

export function setViewToggle(key, value) {
    const button = document.querySelector(`#view-tools [data-toggle="${key}"]`);
    if (button) button.setAttribute('aria-pressed', String(!!value));
}

/* ---------------------------------------------------------------------------------------------
 * Toasts
 * ------------------------------------------------------------------------------------------- */
const TONE_ICONS = { info: 'info', ok: 'check', warn: 'warn', error: 'warn' };

export function toast(message, { tone = 'info', duration = 2800 } = {}) {
    const host = $('toasts');
    const node = document.createElement('div');
    node.className = 'toast bb-glass';
    node.dataset.tone = tone;
    node.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    node.innerHTML = `<span class="toast-icon">${icon(TONE_ICONS[tone] ?? 'info', { size: 15 })}</span><span></span>`;
    node.lastChild.textContent = message;
    host.append(node);
    while (host.children.length > 3) host.firstChild.remove();
    setTimeout(() => {
        node.classList.add('is-leaving');
        node.addEventListener('animationend', () => node.remove(), { once: true });
        setTimeout(() => node.remove(), 400);
    }, duration);
    return node;
}

/* ---------------------------------------------------------------------------------------------
 * Shortcuts sheet
 * ------------------------------------------------------------------------------------------- */
export function toggleShortcuts() {
    const dialog = $('shortcuts-dialog');
    if (dialog.open) dialog.close();
    else dialog.showModal();
}

/* ---------------------------------------------------------------------------------------------
 * Init
 * ------------------------------------------------------------------------------------------- */
/**
 * @param {object} cb - callbacks: onSpawnAt(type, x, y), onSpawnCenter(type), onOpen, onSave, onUndo,
 *   onRedo, onSketch, onView(kind), onToggle(key), onOutlinerSelect(id, additive), onOutlinerFocus(id),
 *   onInspectorTab(name)
 */
export function initShell(cb) {
    callbacks = cb;
    buildLibrary();
    hydrateIcons();
    wireLibrary();
    wireOutliner();
    setupPanels();

    setupTabs('library', ['tab-components', 'tab-objects'], id => {
        const objects = id === 'tab-objects';
        const search = $('library-search');
        search.placeholder = objects ? 'Filter scene objects…' : 'Search components…';
        search.setAttribute('aria-label', search.placeholder.replace('…', ''));
    });
    setupTabs('inspector', ['tab-selection', 'tab-scene'], id => {
        const name = id.replace('tab-', '');
        $('inspector-footer').hidden = name !== 'selection';
        callbacks.onInspectorTab?.(name);
    });

    const search = $('library-search');
    search.addEventListener('input', () => { searchQuery = search.value; applySearch(); });
    search.addEventListener('keydown', event => {
        if (event.key === 'Escape') { search.value = ''; searchQuery = ''; applySearch(); search.blur(); }
        if (event.key === 'Enter') {
            const first = [...document.querySelectorAll('#palette .pal-item')].find(i => !i.hidden);
            if (first && $('tab-components').getAttribute('aria-selected') === 'true') first.click();
        }
    });

    $('btn-open').addEventListener('click', () => callbacks.onOpen?.());
    $('btn-save').addEventListener('click', () => callbacks.onSave?.());
    $('btn-undo').addEventListener('click', () => callbacks.onUndo?.());
    $('btn-redo').addEventListener('click', () => callbacks.onRedo?.());
    $('btn-sketch').addEventListener('click', () => callbacks.onSketch?.());
    $('btn-help').addEventListener('click', toggleShortcuts);
    for (const button of document.querySelectorAll('#view-tools [data-view]')) {
        button.addEventListener('click', () => callbacks.onView?.(button.dataset.view));
    }
    for (const button of document.querySelectorAll('#view-tools [data-toggle]')) {
        button.addEventListener('click', () => callbacks.onToggle?.(button.dataset.toggle));
    }
    return { showLibraryTab };
}
