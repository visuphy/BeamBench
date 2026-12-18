/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export function setupCausticWindow(panel, { onClose, onDocumentChange }) {
  const home = panel.parentElement;
  const root = document.documentElement;
  const header = panel.querySelector('.caustic-header');
  const placement = panel.querySelector('#caustic-placement');
  const popOut = panel.querySelector('#caustic-popout');
  const close = panel.querySelector('#caustic-close');
  const status = panel.querySelector('#caustic-window-status');
  const grip = panel.querySelector('#caustic-resize');
  const preview = document.getElementById('caustic-dock-preview');
  const styles = document.getElementById('caustic-styles');
  const margin = 8;
  const snapDistance = 28;
  const sideDocksFit = () => window.innerWidth >= 900;
  const bounds = () => ({ width: window.innerWidth, height: window.innerHeight });
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

  let floatingRect = null;
  let gesture = null;
  let popup = null;
  let priorPlacement = 'floating';
  let returnFocus = null;

  function applyFloatingRect(rect) {
    const viewport = bounds();
    const maxWidth = Math.max(1, viewport.width - 2 * margin);
    const maxHeight = Math.max(1, viewport.height - 2 * margin);
    const width = clamp(rect.width, Math.min(320, maxWidth), maxWidth);
    const height = clamp(rect.height, Math.min(265, maxHeight), maxHeight);
    const x = clamp(rect.x, margin, viewport.width - width - margin);
    const y = clamp(rect.y, margin, viewport.height - height - margin);
    floatingRect = { x, y, width, height };
    for (const [name, value] of Object.entries(floatingRect)) {
      panel.style.setProperty(`--caustic-${name}`, `${value}px`);
    }
  }

  function setPlacement(next) {
    if ((next === 'left' || next === 'right') && !sideDocksFit()) next = 'bottom';
    panel.dataset.placement = next;
    if (!panel.hidden && ['left', 'right', 'bottom'].includes(next)) root.dataset.causticDock = next;
    else delete root.dataset.causticDock;
    if (next === 'floating') applyFloatingRect(floatingRect);
    placement.hidden = next === 'popup';
    if (!placement.hidden) placement.value = next;
    placement.options[0].textContent = next === 'floating' ? 'Floating' : 'Undock';
    popOut.textContent = next === 'popup' ? 'Return to Workspace' : 'Pop Out';
    status.hidden = true;
  }

  function show() {
    if (panel.hidden) {
      returnFocus = document.activeElement;
      if (!floatingRect) {
        const { width, height } = bounds();
        const size = { width: Math.min(850, width - 2 * margin), height: Math.min(660, height - 2 * margin) };
        applyFloatingRect({ ...size, x: (width - size.width) / 2, y: (height - size.height) / 2 });
      }
      panel.hidden = false;
      setPlacement(panel.dataset.placement);
    }
    if (popup) popup.focus();
    panel.focus({ preventScroll: true });
  }

  function returnToWorkspace(child, closePopup) {
    if (popup !== child) return;
    popup = null;
    home.insertBefore(panel, preview);
    setPlacement(priorPlacement);
    onDocumentChange();
    if (closePopup && !child.closed) child.close();
    if (!panel.hidden) panel.focus({ preventScroll: true });
  }

  function togglePopup() {
    if (popup) {
      returnToWorkspace(popup, true);
      return;
    }
    const { width, height } = floatingRect;
    const child = window.open('', '_blank', `popup,width=${Math.round(width)},height=${Math.round(height)}`);
    if (!child) {
      status.textContent = 'The browser blocked the popup.';
      status.hidden = false;
      return;
    }
    popup = child;
    priorPlacement = panel.dataset.placement;
    child.document.title = panel.querySelector('h2').textContent;
    child.document.head.append(styles.cloneNode(true));
    child.document.body.append(panel);
    child.addEventListener('pagehide', () => returnToWorkspace(child, false), { once: true });
    setPlacement('popup');
    onDocumentChange();
    panel.focus({ preventScroll: true });
  }

  function closePanel() {
    panel.hidden = true;
    gesture = null;
    preview.hidden = true;
    delete root.dataset.causticDock;
    if (popup) returnToWorkspace(popup, true);
    onClose();
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  }

  function beginGesture(event) {
    if (popup || gesture || event.button !== 0 || event.target.closest('button, select')) return;
    const { x, y, width, height } = panel.getBoundingClientRect();
    gesture = {
      id: event.pointerId, resizing: event.currentTarget === grip,
      startX: event.clientX, startY: event.clientY, rect: { x, y, width, height },
      active: panel.dataset.placement === 'floating', side: null
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    panel.focus({ preventScroll: true });
    event.preventDefault();
  }

  function snapSide(x, y) {
    const { width, height } = bounds();
    if (y >= height - snapDistance) return 'bottom';
    if (sideDocksFit() && x <= snapDistance) return 'left';
    if (sideDocksFit() && x >= width - snapDistance) return 'right';
    return null;
  }

  function moveGesture(event) {
    if (gesture?.id !== event.pointerId) return;
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      finishGesture(event);
      return;
    }
    const dx = event.clientX - gesture.startX, dy = event.clientY - gesture.startY;
    if (gesture.resizing) {
      const { rect } = gesture;
      applyFloatingRect({
        x: rect.x, y: rect.y,
        width: Math.min(rect.width + dx, window.innerWidth - rect.x - margin),
        height: Math.min(rect.height + dy, window.innerHeight - rect.y - margin)
      });
      return;
    }
    if (!gesture.active) {
      if (Math.hypot(dx, dy) < 5) return;
      const { rect, startX } = gesture;
      const grabFraction = (startX - rect.x) / rect.width;
      gesture.rect = {
        ...floatingRect,
        x: startX - grabFraction * floatingRect.width,
        y: rect.y
      };
      setPlacement('floating');
      gesture.active = true;
    }
    const { rect } = gesture;
    applyFloatingRect({ ...rect, x: rect.x + dx, y: rect.y + dy });
    gesture.side = snapSide(event.clientX, event.clientY);
    preview.hidden = !gesture.side;
    if (gesture.side) preview.dataset.side = gesture.side;
  }

  function finishGesture(event) {
    if (gesture?.id !== event.pointerId) return;
    if (event.type === 'pointerup' && gesture.side) setPlacement(gesture.side);
    gesture = null;
    preview.hidden = true;
  }

  function fitViewport() {
    placement.options[1].disabled = placement.options[2].disabled = !sideDocksFit();
    if (!panel.hidden && !popup) setPlacement(panel.dataset.placement);
  }

  header.addEventListener('pointerdown', beginGesture);
  grip.addEventListener('pointerdown', beginGesture);
  window.addEventListener('pointermove', moveGesture, { capture: true });
  window.addEventListener('pointerup', finishGesture, { capture: true });
  window.addEventListener('pointercancel', finishGesture, { capture: true });
  placement.addEventListener('change', () => setPlacement(placement.value));
  popOut.addEventListener('click', togglePopup);
  close.addEventListener('click', closePanel);
  panel.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape') closePanel();
  });
  window.addEventListener('resize', fitViewport);
  window.addEventListener('pagehide', () => popup?.close());
  fitViewport();

  return { show, close: closePanel };
}
