/*!
 * BeamBench Copyright (C) 2025 VisuPhy
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// ui-kit.js — BeamBench's inspector controls.
//
// Implements the subset of the lil-gui API the app relies on (add, addFolder, name, onChange,
// onFinishChange, setValue, updateDisplay, enable/disable, show/hide, destroy, controllers, folders)
// so the simulation code keeps its event semantics, while rendering BeamBench's own markup:
//   • numeric fields with unit suffixes, arithmetic input ("50*2", "1/3", "2^0.5", "pi/4"),
//     arrow-key stepping and drag-to-scrub labels;
//   • two-line sliders for bounded values;
//   • switches, segmented choices, metric tiles and vector (X/Y/Z) rows;
//   • collapsible sections that remember their state across panel rebuilds.

import { icon } from './ui-icons.js?v=1.1.0';

const UNIT_ALIASES = { deg: '°', um: 'µm', x: '×' };
const sectionMemory = new Map();
let uid = 0;
const nextId = prefix => `bb-${prefix}-${++uid}`;

/** Minimal element factory. */
export function h(tag, className, attrs = {}, children = []) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const [key, value] of Object.entries(attrs)) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'text') node.textContent = value;
        else if (key === 'html') node.innerHTML = value;
        else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of [].concat(children)) if (child != null) node.append(child);
    return node;
}

/** Splits "Focal length (mm)" into { label: "Focal length", unit: "mm" }. */
export function splitUnit(text) {
    const match = /^(.*\S)\s*\(([^()]+)\)\s*$/.exec(String(text));
    if (!match) return { label: String(text), unit: '' };
    return { label: match[1], unit: UNIT_ALIASES[match[2]] ?? match[2] };
}

/** Formats a number compactly: 7 significant digits, no float noise. */
export function formatNumber(value, decimals) {
    if (value === Infinity) return '∞';
    if (value === -Infinity) return '−∞';
    if (!Number.isFinite(value)) return '—';
    if (decimals !== undefined) return value.toFixed(decimals);
    const abs = Math.abs(value);
    if (abs !== 0 && (abs < 1e-5 || abs >= 1e10)) return value.toExponential(4);
    return String(Number(value.toPrecision(7)));
}

const PLAIN_NUMBER = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

function normalizeNumberText(text) {
    return String(text).trim().replace(/[−–]/g, '-').replace(/,/g, '.').replace(/×/g, '*').replace(/÷/g, '/');
}

/** Parses a plain decimal number. Returns null for anything else (used while typing). */
function parsePlainNumber(text) {
    const src = normalizeNumberText(text);
    return PLAIN_NUMBER.test(src) ? Number(src) : null;
}

/**
 * Safely evaluates a small arithmetic expression: + - * / ^, parentheses and `pi`.
 * Returns null when the text is not a valid finite expression.
 */
export function evaluateExpression(text) {
    const src = normalizeNumberText(text);
    if (!src) return null;
    if (PLAIN_NUMBER.test(src)) return Number(src);
    let i = 0;
    const skip = () => { while (src[i] === ' ') i++; };
    const fail = () => { throw new SyntaxError('bad expression'); };
    function expr() {
        let value = term();
        for (;;) {
            skip();
            const op = src[i];
            if (op !== '+' && op !== '-') return value;
            i++;
            const rhs = term();
            value = op === '+' ? value + rhs : value - rhs;
        }
    }
    function term() {
        let value = factor();
        for (;;) {
            skip();
            const op = src[i];
            if (op !== '*' && op !== '/') return value;
            i++;
            const rhs = factor();
            value = op === '*' ? value * rhs : value / rhs;
        }
    }
    function factor() {
        skip();
        if (src[i] === '+') { i++; return factor(); }
        if (src[i] === '-') { i++; return -factor(); }
        const base = primary();
        skip();
        if (src[i] === '^') { i++; return Math.pow(base, factor()); }
        return base;
    }
    function primary() {
        skip();
        if (src[i] === '(') {
            i++;
            const value = expr();
            skip();
            if (src[i] !== ')') fail();
            i++;
            return value;
        }
        const rest = src.slice(i);
        const num = /^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i.exec(rest);
        if (num) { i += num[0].length; return Number(num[0]); }
        const constant = /^(pi|π)/i.exec(rest);
        if (constant) { i += constant[0].length; return Math.PI; }
        return fail();
    }
    try {
        const value = expr();
        skip();
        return i === src.length && Number.isFinite(value) ? value : null;
    } catch {
        return null;
    }
}

const niceStep = x => (x > 0 && Number.isFinite(x)) ? Math.pow(10, Math.floor(Math.log10(x))) : 0.1;

const CHEVRON_UP = '<svg viewBox="0 0 12 12" width="9" height="9" aria-hidden="true" focusable="false"><path d="M3 7.5 6 4.5l3 3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CHEVRON_DOWN = '<svg viewBox="0 0 12 12" width="9" height="9" aria-hidden="true" focusable="false"><path d="M3 4.5 6 7.5l3-3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const modifierMultiplier = event => event.shiftKey ? 10 : event.altKey ? 0.1 : 1;

/**
 * Up/down stepper buttons for a numeric field. Press and hold to repeat; Shift steps ×10, Alt ×0.1.
 * The buttons never take focus, so a field being edited stays focused.
 * @param {(direction: 1|-1, multiplier: number) => (boolean|void)} onStep - called per step; return false to stop
 * @param {() => void} [onRelease] - called once when the press ends (commit / record history here)
 * @returns {HTMLElement & { setDisabled(disabled: boolean): void }}
 */
export function makeStepper(onStep, onRelease) {
    const el = h('span', 'bb-stepper');
    const make = (direction, label, svg) => {
        const button = h('button', 'bb-step', {
            type: 'button', tabindex: '-1', 'aria-label': label, html: svg,
            title: `${label} (hold to repeat · Shift ×10 · Alt ×0.1)`
        });
        button.addEventListener('pointerdown', event => {
            if (event.button !== 0 || button.disabled) return;
            event.preventDefault();
            event.stopPropagation();
            let multiplier = modifierMultiplier(event);
            let timer = 0;
            let done = false;
            const trackModifiers = ev => { multiplier = modifierMultiplier(ev); };
            const end = () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                window.removeEventListener('pointerup', end, true);
                window.removeEventListener('pointercancel', end, true);
                window.removeEventListener('blur', end);
                window.removeEventListener('keydown', trackModifiers, true);
                window.removeEventListener('keyup', trackModifiers, true);
                onRelease?.();
            };
            const step = () => onStep(direction, multiplier) !== false;
            const repeat = () => { if (step()) timer = setTimeout(repeat, 55); else end(); };
            window.addEventListener('pointerup', end, true);
            window.addEventListener('pointercancel', end, true);
            window.addEventListener('blur', end);
            window.addEventListener('keydown', trackModifiers, true);
            window.addEventListener('keyup', trackModifiers, true);
            if (step()) timer = setTimeout(repeat, 420);
            else end();
        });
        return button;
    };
    const up = make(1, 'Increase', CHEVRON_UP);
    const down = make(-1, 'Decrease', CHEVRON_DOWN);
    el.append(up, down);
    el.setDisabled = disabled => { up.disabled = down.disabled = !!disabled; };
    return el;
}

/* ============================================================================================
 * Controllers
 * ========================================================================================== */

class Controller {
    constructor(parent, object, property, kind) {
        this.parent = parent;
        this.object = object;
        this.property = property;
        this._disabled = false;
        this._hidden = false;
        this._changed = false;
        this._destroyed = false;
        this._onChange = undefined;
        this._onFinishChange = undefined;
        this._inputId = nextId('in');
        this._labelId = nextId('lbl');

        this.domElement = h('div', `controller bb-row bb-row--${kind}`);
        this.domElement.dataset.bbKey = `${parent._key}/${String(property)}`;
        this.domElement.__bbController = this;
        this.$head = h('div', 'bb-row-head');
        this.$name = h('label', 'bb-row-label', { id: this._labelId });
        this.$text = h('span', 'bb-row-text');
        this.$name.append(this.$text);
        this.$widget = h('div', 'bb-row-widget');
        this.$head.append(this.$name, this.$widget);
        this.domElement.append(this.$head);

        parent.children.push(this);
        parent.controllers.push(this);
        parent.$children.append(this.domElement);
    }

    name(text) {
        this._name = String(text);
        const { label, unit } = this._unitAware ? splitUnit(this._name) : { label: this._name, unit: '' };
        this.$text.textContent = label;
        this._setUnit?.(unit);
        return this;
    }

    /** Secondary explanatory line shown under the label. */
    hint(text) {
        if (!this.$hint) {
            this.$hint = h('span', 'bb-row-hint');
            this.$name.append(this.$hint);
        }
        this.$hint.textContent = text ?? '';
        this.$hint.hidden = !text;
        return this;
    }

    title(text) { this.domElement.title = text; return this; }
    onChange(fn) { this._onChange = fn; return this; }
    onFinishChange(fn) { this._onFinishChange = fn; return this; }
    listen() { return this; }

    _callOnChange() {
        this._changed = true;
        this._onChange?.call(this, this.getValue());
    }

    _callOnFinishChange() {
        if (this._changed) this._onFinishChange?.call(this, this.getValue());
        this._changed = false;
    }

    getValue() { return this.object[this.property]; }

    setValue(value) {
        if (this.getValue() !== value) {
            this.object[this.property] = value;
            this._callOnChange();
            this.updateDisplay();
        }
        return this;
    }

    updateDisplay() { return this; }

    disable(disabled = true) {
        this._disabled = !!disabled;
        this.domElement.classList.toggle('is-disabled', this._disabled);
        this.domElement.toggleAttribute('aria-disabled', this._disabled);
        this._applyDisabled?.(this._disabled);
        return this;
    }

    enable(enabled = true) { return this.disable(!enabled); }

    show(show = true) {
        this._hidden = !show;
        this.domElement.hidden = this._hidden;
        return this;
    }

    hide() { return this.show(false); }

    _markDestroyed() { this._destroyed = true; }

    destroy() {
        this._markDestroyed();
        for (const list of [this.parent.children, this.parent.controllers]) {
            const index = list.indexOf(this);
            if (index >= 0) list.splice(index, 1);
        }
        this.domElement.remove();
    }
}

class NumberController extends Controller {
    constructor(parent, object, property, min, max, step) {
        super(parent, object, property, 'number');
        this._unitAware = true;
        this._min = min;
        this._max = max;
        this._step = step;
        this._stepExplicit = step !== undefined;
        this._decimals = undefined;
        this._focused = false;

        this.$field = h('div', 'bb-field bb-field--number');
        this.$input = h('input', 'bb-input', {
            id: this._inputId, type: 'text', inputmode: 'decimal', autocomplete: 'off',
            spellcheck: 'false', 'aria-labelledby': this._labelId
        });
        this.$unit = h('span', 'bb-unit', { 'aria-hidden': 'true' });
        this.$stepper = makeStepper((direction, multiplier) => this._nudge(direction, multiplier), () => this._callOnFinishChange());
        this.$field.append(this.$input, this.$unit, this.$stepper);
        this.$widget.append(this.$field);
        this.$slider = null;

        this._bindInput();
        this._bindScrub();
        this._syncSlider();
        this.name(property);
        this.updateDisplay();
    }

    min(value) { this._min = value; this._syncSlider(); this.updateDisplay(); return this; }
    max(value) { this._max = value; this._syncSlider(); this.updateDisplay(); return this; }
    step(value, explicit = true) { this._step = value; this._stepExplicit = explicit; this._syncSlider(); return this; }
    decimals(value) { this._decimals = value; this.updateDisplay(); return this; }

    /** Steps the value by ±(step × multiplier). Returns false when stepping is not possible. */
    _nudge(direction, multiplier = 1) {
        if (this._destroyed || this._disabled || this._readonly) return false;
        const current = Number(this.getValue());
        const base = Number.isFinite(current) ? current : 0;
        this._setFromUser(Number((base + direction * this._arrowStep() * multiplier).toPrecision(12)));
        this.updateDisplay(true);
        return true;
    }

    /** Shows a computed value: not editable, no slider, no scrubbing. */
    readonly(flag = true) {
        this._readonly = !!flag;
        this.$stepper.hidden = this._readonly;
        this.$input.readOnly = this._readonly;
        this.$input.tabIndex = this._readonly ? -1 : 0;
        this.domElement.classList.toggle('is-readonly', this._readonly);
        this.$name.classList.toggle('is-scrubbable', !this._readonly);
        this.$name.title = this._readonly ? '' : 'Drag to adjust · Shift ×10 · Alt ×0.1';
        return this;
    }

    _setUnit(unit) {
        this.$unit.textContent = unit;
        this.$unit.hidden = !unit;
        this.$field.classList.toggle('has-unit', !!unit);
    }

    get _hasRange() {
        return Number.isFinite(this._min) && Number.isFinite(this._max) && this._max > this._min;
    }

    _clamp(value) {
        if (Number.isFinite(this._min) && value < this._min) value = this._min;
        if (Number.isFinite(this._max) && value > this._max) value = this._max;
        return value;
    }

    _snap(value) {
        if (!this._stepExplicit || !(this._step > 0)) return value;
        const base = Number.isFinite(this._min) ? this._min : 0;
        const snapped = Math.round((value - base) / this._step) * this._step + base;
        return parseFloat(snapped.toPrecision(15));
    }

    _arrowStep() {
        if (this._stepExplicit && this._step > 0) return this._step;
        if (this._hasRange) return niceStep((this._max - this._min) / 100);
        const v = Math.abs(Number(this.getValue()));
        return v > 0 ? niceStep(v / 100) : 0.1;
    }

    _scrubStep() {
        if (this._stepExplicit && this._step > 0) return this._step;
        if (this._hasRange) return (this._max - this._min) / 400;
        const v = Math.abs(Number(this.getValue()));
        return v > 0 ? niceStep(v / 200) : 0.01;
    }

    _setFromUser(raw) {
        if (!Number.isFinite(raw)) return;
        const value = this._clamp(this._snap(raw));
        if (this.getValue() === value) return;
        this.object[this.property] = value;
        this._callOnChange();
        this.updateDisplay();
    }

    _syncSlider() {
        if (!this._hasRange) {
            this.$slider?.remove();
            this.$slider = null;
            this.$range = null;
            this.domElement.classList.remove('has-slider');
            return;
        }
        if (!this.$slider) {
            this.$slider = h('div', 'bb-slider');
            this.$range = h('input', 'bb-range', { type: 'range', tabindex: '-1', 'aria-hidden': 'true' });
            this.$slider.append(this.$range);
            this.domElement.append(this.$slider);
            this.domElement.classList.add('has-slider');
            this.$range.addEventListener('input', () => {
                this.domElement.classList.add('is-sliding');
                this._setFromUser(Number(this.$range.value));
            });
            this.$range.addEventListener('change', () => {
                this.domElement.classList.remove('is-sliding');
                this._callOnFinishChange();
            });
        }
        this.$range.min = String(this._min);
        this.$range.max = String(this._max);
        this.$range.step = this._stepExplicit && this._step > 0 ? String(this._step) : 'any';
        this.$range.disabled = this._disabled;
    }

    _bindInput() {
        const input = this.$input;
        input.addEventListener('pointerdown', () => {
            if (document.activeElement !== input) this._selectOnUp = true;
        });
        input.addEventListener('mouseup', event => {
            if (this._selectOnUp) { event.preventDefault(); input.select(); }
            this._selectOnUp = false;
        });
        input.addEventListener('focus', () => {
            this._focused = true;
            this._focusValue = this.getValue();
            this.domElement.classList.add('is-focused');
            if (!this._selectOnUp && !this._restoring) input.select();
        });
        input.addEventListener('input', () => {
            this.$field.classList.remove('is-invalid');
            const value = parsePlainNumber(input.value);
            if (value !== null) this._setFromUser(value);
        });
        input.addEventListener('change', () => {
            const value = evaluateExpression(input.value);
            if (value === null) {
                this.$field.classList.add('is-invalid');
                return;
            }
            this._setFromUser(value);
            input.value = formatNumber(this.getValue(), this._decimals);
        });
        input.addEventListener('blur', () => {
            if (this._destroyed) return;
            this._focused = false;
            this.domElement.classList.remove('is-focused');
            this.$field.classList.remove('is-invalid');
            this._callOnFinishChange();
            this.updateDisplay();
        });
        input.addEventListener('keydown', event => {
            if (this._readonly) return;
            if (event.key === 'Enter') {
                event.preventDefault();
                input.blur();
            } else if (event.key === 'Escape') {
                event.preventDefault();
                if (this._focusValue !== undefined && this.getValue() !== this._focusValue) {
                    this.object[this.property] = this._focusValue;
                    this._callOnChange();
                }
                this.updateDisplay(true);
                input.blur();
            } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                this._nudge(event.key === 'ArrowUp' ? 1 : -1, modifierMultiplier(event));
                input.select();
            }
        });
    }

    _bindScrub() {
        const label = this.$name;
        label.classList.add('is-scrubbable');
        label.title = 'Drag to adjust · Shift ×10 · Alt ×0.1';
        label.addEventListener('pointerdown', event => {
            if (this._disabled || this._readonly || event.button !== 0) return;
            event.preventDefault();
            const startX = event.clientX;
            const start = Number(this.getValue());
            const startValue = Number.isFinite(start) ? start : 0;
            const perPixel = this._scrubStep();
            let moved = false;
            label.setPointerCapture?.(event.pointerId);
            const move = ev => {
                const dx = ev.clientX - startX;
                if (!moved && Math.abs(dx) < 3) return;
                if (!moved) { moved = true; document.body.classList.add('bb-scrubbing'); }
                const mult = ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1;
                this._setFromUser(startValue + dx * perPixel * mult);
            };
            const end = ev => {
                label.removeEventListener('pointermove', move);
                label.removeEventListener('pointerup', end);
                label.removeEventListener('pointercancel', end);
                try { label.releasePointerCapture?.(ev.pointerId); } catch { /* already released */ }
                document.body.classList.remove('bb-scrubbing');
                if (moved) this._callOnFinishChange();
                else if (!this._disabled && !this._readonly) this.$input.focus();
            };
            label.addEventListener('pointermove', move);
            label.addEventListener('pointerup', end);
            label.addEventListener('pointercancel', end);
        });
    }

    _applyDisabled(disabled) {
        this.$input.disabled = disabled;
        this.$stepper.setDisabled(disabled);
        if (this.$range) this.$range.disabled = disabled;
    }

    updateDisplay(force = false) {
        const value = Number(this.getValue());
        if (!this._focused || force) this.$input.value = formatNumber(value, this._decimals);
        if (this.$range) {
            if (Number.isFinite(value)) this.$range.value = String(value);
            const t = Number.isFinite(value) ? (this._clamp(value) - this._min) / (this._max - this._min) : 0;
            this.$slider.style.setProperty('--fill', `${(Math.max(0, Math.min(1, t)) * 100).toFixed(2)}%`);
        }
        return this;
    }
}

class BooleanController extends Controller {
    constructor(parent, object, property) {
        super(parent, object, property, 'boolean');
        this.$input = h('input', 'bb-switch', { type: 'checkbox', role: 'switch', id: this._inputId });
        this.$name.htmlFor = this._inputId;
        this.$widget.append(this.$input);
        this.$input.addEventListener('change', () => {
            this.object[this.property] = this.$input.checked;
            this._callOnChange();
            this._callOnFinishChange();
        });
        this.name(property);
        this.updateDisplay();
    }

    _applyDisabled(disabled) { this.$input.disabled = disabled; }

    updateDisplay() {
        this.$input.checked = !!this.getValue();
        return this;
    }
}

class OptionController extends Controller {
    constructor(parent, object, property, options) {
        super(parent, object, property, 'option');
        this._values = Array.isArray(options) ? options.slice() : Object.values(options);
        this._labels = Array.isArray(options) ? options.map(String) : Object.keys(options);
        this._segmented = this._labels.length <= 3 && this._labels.join('').length <= 26;

        if (this._segmented) {
            this.$control = h('div', 'bb-segmented', { role: 'radiogroup', 'aria-labelledby': this._labelId });
            this.$buttons = this._labels.map((text, index) => {
                const button = h('button', 'bb-seg', { type: 'button', role: 'radio', text });
                button.addEventListener('click', () => this._choose(index));
                button.addEventListener('keydown', event => {
                    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                    if (!delta) return;
                    event.preventDefault();
                    const next = (index + delta + this._labels.length) % this._labels.length;
                    this._choose(next);
                    this.$buttons[next].focus();
                });
                return button;
            });
            this.$control.append(...this.$buttons);
        } else {
            this.$control = h('select', 'bb-select', { id: this._inputId, 'aria-labelledby': this._labelId });
            this._labels.forEach((text, index) => this.$control.append(h('option', '', { value: String(index), text })));
            this.$name.htmlFor = this._inputId;
            this.$control.addEventListener('change', () => this._choose(Number(this.$control.value)));
        }
        this.$widget.append(this.$control);
        this.name(property);
        this.updateDisplay();
    }

    _choose(index) {
        const value = this._values[index];
        if (value === undefined || this._disabled) return;
        if (this.getValue() !== value) {
            this.object[this.property] = value;
            this._callOnChange();
            this._callOnFinishChange();
        }
        this.updateDisplay();
    }

    _applyDisabled(disabled) {
        if (this.$buttons) this.$buttons.forEach(b => { b.disabled = disabled; });
        else this.$control.disabled = disabled;
    }

    updateDisplay() {
        const index = this._values.indexOf(this.getValue());
        if (this.$buttons) {
            this.$buttons.forEach((button, i) => {
                const on = i === index;
                button.setAttribute('aria-checked', String(on));
                button.tabIndex = on || (index < 0 && i === 0) ? 0 : -1;
            });
        } else {
            this.$control.value = String(index);
        }
        return this;
    }
}

class StringController extends Controller {
    constructor(parent, object, property) {
        super(parent, object, property, 'string');
        this.$field = h('div', 'bb-field bb-field--text');
        this.$input = h('input', 'bb-input', {
            id: this._inputId, type: 'text', autocomplete: 'off', spellcheck: 'false'
        });
        this.$field.append(this.$input);
        this.$name.htmlFor = this._inputId;
        this.$widget.append(this.$field);
        this.$input.addEventListener('focus', () => {
            this._focused = true;
            this._focusValue = this.getValue();
            this.domElement.classList.add('is-focused');
        });
        this.$input.addEventListener('input', () => {
            this.object[this.property] = this.$input.value;
            this._callOnChange();
        });
        this.$input.addEventListener('blur', () => {
            if (this._destroyed) return;
            this._focused = false;
            this.domElement.classList.remove('is-focused');
            this._callOnFinishChange();
        });
        this.$input.addEventListener('keydown', event => {
            if (event.key === 'Enter') { event.preventDefault(); this.$input.blur(); }
            if (event.key === 'Escape') {
                event.preventDefault();
                if (this._focusValue !== undefined && this.getValue() !== this._focusValue) {
                    this.object[this.property] = this._focusValue;
                    this._callOnChange();
                }
                this.updateDisplay(true);
                this.$input.blur();
            }
        });
        this.name(property);
        this.updateDisplay();
    }

    placeholder(text) { this.$input.placeholder = text ?? ''; return this; }
    _applyDisabled(disabled) { this.$input.disabled = disabled; }

    updateDisplay(force = false) {
        if (!this._focused || force) this.$input.value = this.getValue() ?? '';
        return this;
    }
}

class FunctionController extends Controller {
    constructor(parent, object, property) {
        super(parent, object, property, 'function');
        this.$head.remove();
        this.$button = h('button', 'bb-btn bb-btn--block', { type: 'button' });
        this.$label = h('span', '');
        this.$button.append(this.$label);
        this.domElement.append(this.$button);
        this.$button.addEventListener('click', event => {
            event.preventDefault();
            if (this._disabled) return;
            this.getValue().call(this.object);
            this._callOnChange();
        });
        this.name(property);
    }

    name(text) {
        this._name = String(text);
        if (this.$label) this.$label.textContent = this._name;
        return this;
    }

    icon(name) {
        this.$button.querySelector('.bb-icon')?.remove();
        if (name) this.$button.insertAdjacentHTML('afterbegin', icon(name, { size: 16 }));
        return this;
    }

    _applyDisabled(disabled) { this.$button.disabled = disabled; }
}

/** Three (or more) compact numeric fields with axis badges, e.g. an X/Y/Z position. */
class VectorController extends Controller {
    constructor(parent, object, keys, { unit = '', step = 1 } = {}) {
        super(parent, object, keys.join(''), 'vector');
        this._keys = keys;
        this._stepSize = step;
        this.$fields = new Map();
        this.$steppers = [];
        const wrap = h('div', 'bb-vector');
        for (const key of keys) {
            const input = h('input', 'bb-input', {
                type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false',
                'aria-label': `${key.toUpperCase()}${unit ? ` (${unit})` : ''}`
            });
            input.dataset.bbField = key;
            let stepped = false;
            const stepper = makeStepper((direction, multiplier) => {
                if (this._destroyed || this._disabled) return false;
                const current = Number(this.object[key]);
                const value = Number(((Number.isFinite(current) ? current : 0) + direction * this._stepSize * multiplier).toPrecision(12));
                this.object[key] = value;
                input.value = formatNumber(value, 3);
                stepped = true;
                this._onChange?.call(this, value, key);
                return true;
            }, () => {
                if (!stepped) return;
                stepped = false;
                this._onFinishChange?.call(this, Number(this.object[key]), key);
            });
            this.$steppers.push(stepper);
            const field = h('label', `bb-field bb-vector-field bb-axis--${key}`, {}, [h('span', 'bb-axis-badge', { text: key.toUpperCase() }), input, stepper]);
            input.addEventListener('focus', () => { this._focusedKey = key; input.select(); });
            input.addEventListener('blur', () => { if (this._focusedKey === key) this._focusedKey = null; this.updateDisplay(); });
            input.addEventListener('change', () => {
                const value = evaluateExpression(input.value);
                if (value === null) { field.classList.add('is-invalid'); return; }
                field.classList.remove('is-invalid');
                this.object[key] = value;
                this._onFinishChange?.call(this, value, key);
            });
            input.addEventListener('keydown', event => {
                if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
            });
            this.$fields.set(key, input);
            wrap.append(field);
        }
        this.domElement.classList.add('bb-row--stacked');
        this.domElement.append(wrap);
        this.$head.remove();
        this.$caption = h('div', 'bb-row-caption');
        this.domElement.prepend(this.$caption);
        this.name(keys.join(', '));
        this.updateDisplay();
    }

    name(text) {
        this._name = String(text);
        if (this.$caption) this.$caption.textContent = this._name;
        return this;
    }

    _applyDisabled(disabled) {
        this.$fields.forEach(input => { input.disabled = disabled; });
        this.$steppers.forEach(stepper => stepper.setDisabled(disabled));
    }

    updateDisplay() {
        for (const [key, input] of this.$fields) {
            if (this._focusedKey === key) continue;
            input.value = formatNumber(Number(this.object[key]), 3);
        }
        return this;
    }
}

/* ============================================================================================
 * Metric tiles
 * ========================================================================================== */

export class MetricGrid {
    constructor(parent) {
        this.parent = parent;
        this.domElement = h('div', 'bb-metrics');
        this._items = new Map();
        parent.children.push(this);
        parent.$children.append(this.domElement);
    }

    /**
     * @param {string} key
     * @param {{ label: string, value: any, unit?: string, wide?: boolean, tags?: string[], bar?: number, title?: string }} spec
     */
    add(key, { label, value, unit = '', wide = false, tags = null, bar, title } = {}) {
        const tile = h('div', `bb-metric${wide ? ' is-wide' : ''}`);
        if (title) tile.title = title;
        const head = h('div', 'bb-metric-label', { text: label });
        const body = h('div', 'bb-metric-value');
        tile.append(head, body);
        this.domElement.append(tile);
        this._items.set(key, { tile, body, unit, tags, barEl: null });
        this.set(key, value, { bar });
        return this;
    }

    set(key, value, { bar } = {}) {
        const item = this._items.get(key);
        if (!item) return this;
        const values = Array.isArray(value) ? value : [value];
        const lines = values.map((v, i) => {
            const line = h('div', 'bb-metric-line');
            if (item.tags?.[i]) line.append(h('span', 'bb-metric-tag', { text: item.tags[i] }));
            const text = v == null || v === '' ? '—' : String(v);
            line.append(h('span', 'bb-metric-number', { text }));
            if (item.unit && text !== '—') line.append(h('span', 'bb-metric-unit', { text: item.unit }));
            return line;
        });
        item.body.replaceChildren(...lines);
        if (bar !== undefined) {
            if (!item.barEl) {
                item.barEl = h('div', 'bb-metric-bar', {}, [h('span')]);
                item.tile.append(item.barEl);
            }
            const t = Number.isFinite(bar) ? Math.max(0, Math.min(1, bar)) : 0;
            item.barEl.firstChild.style.width = `${(t * 100).toFixed(1)}%`;
        }
        return this;
    }

    /** Widens the last tile of any odd run of half-width tiles so the grid has no holes. */
    balance() {
        let run = [];
        const flush = () => {
            if (run.length % 2 === 1) run[run.length - 1].classList.add('is-wide');
            run = [];
        };
        for (const tile of this.domElement.children) {
            if (tile.classList.contains('is-wide')) flush();
            else run.push(tile);
        }
        flush();
        return this;
    }

    _markDestroyed() {}

    destroy() {
        const index = this.parent.children.indexOf(this);
        if (index >= 0) this.parent.children.splice(index, 1);
        this.domElement.remove();
    }
}

/** A row of action buttons. */
class ButtonRow {
    constructor(parent, defs) {
        this.parent = parent;
        this.domElement = h('div', 'bb-button-row');
        this.buttons = new Map();
        for (const def of defs) {
            const button = h('button', `bb-btn${def.tone ? ` bb-btn--${def.tone}` : ''}`, { type: 'button', title: def.title });
            if (def.icon) button.insertAdjacentHTML('afterbegin', icon(def.icon, { size: 16 }));
            if (def.label) button.append(h('span', '', { text: def.label }));
            button.disabled = !!def.disabled;
            button.addEventListener('click', () => def.onClick?.());
            this.buttons.set(def.id ?? def.label, button);
            this.domElement.append(button);
        }
        parent.children.push(this);
        parent.$children.append(this.domElement);
    }

    _markDestroyed() {}

    destroy() {
        const index = this.parent.children.indexOf(this);
        if (index >= 0) this.parent.children.splice(index, 1);
        this.domElement.remove();
    }
}

/** Wraps an arbitrary DOM node so it participates in section lifecycles. */
class NodeItem {
    constructor(parent, node) {
        this.parent = parent;
        this.domElement = node;
        parent.children.push(this);
        parent.$children.append(node);
    }

    _markDestroyed() {}

    destroy() {
        const index = this.parent.children.indexOf(this);
        if (index >= 0) this.parent.children.splice(index, 1);
        this.domElement.remove();
    }
}

/* ============================================================================================
 * Sections
 * ========================================================================================== */

export class Section {
    /**
     * @param {Section|null} parent
     * @param {string} title
     * @param {{ open?: boolean, key?: string, icon?: string, collapsible?: boolean }} [opts]
     */
    constructor(parent, title, opts = {}) {
        this.parent = parent;
        this.children = [];
        this.controllers = [];
        this.folders = [];
        this._title = title;
        this._key = parent ? `${parent._key}/${opts.key ?? title}` : (opts.key ?? 'root');
        this._closed = false;
        this._destroyed = false;

        if (!parent) {
            this.domElement = h('div', 'bb-panel-root');
            this.$children = this.domElement;
            return;
        }

        this.domElement = h('section', 'bb-section');
        const collapsible = opts.collapsible !== false;
        this.$title = h(collapsible ? 'button' : 'div', 'bb-section-title', collapsible ? { type: 'button' } : {});
        if (collapsible) this.$title.insertAdjacentHTML('beforeend', icon('chevronDown', { size: 14, className: 'bb-section-chevron', strokeWidth: 2 }));
        this.$titleText = h('span', 'bb-section-text', { text: title });
        this.$title.append(this.$titleText);
        this.$badge = h('span', 'bb-section-badge');
        this.$badge.hidden = true;
        this.$title.append(this.$badge);
        this.domElement.append(this.$title);
        this.$children = h('div', 'bb-section-body');
        this.domElement.append(this.$children);

        if (collapsible) {
            this.$title.addEventListener('click', () => {
                this.open(this._closed);
                sectionMemory.set(this._key, !this._closed);
            });
            const remembered = sectionMemory.get(this._key);
            this.open(remembered ?? (opts.open ?? true));
        }
    }

    add(object, property, $1, $2, $3) {
        if (Object($1) === $1) return new OptionController(this, object, property, $1);
        const initial = object[property];
        switch (typeof initial) {
            case 'number': return new NumberController(this, object, property, $1, $2, $3);
            case 'boolean': return new BooleanController(this, object, property);
            case 'string': return new StringController(this, object, property);
            case 'function': return new FunctionController(this, object, property);
        }
        console.error('ui-kit: unsupported property type', property, initial);
        return new StringController(this, { [property]: String(initial) }, property);
    }

    addFolder(title, opts) {
        const folder = new Section(this, title, opts);
        this.children.push(folder);
        this.folders.push(folder);
        this.$children.append(folder.domElement);
        return folder;
    }

    addMetrics() { return new MetricGrid(this); }
    addVector(object, keys, name, opts) { return new VectorController(this, object, keys, opts).name(name); }
    addButtons(defs) { return new ButtonRow(this, defs); }
    addNode(node) { return new NodeItem(this, node); }

    addNote(text, tone = '') {
        return new NodeItem(this, h('p', `bb-note${tone ? ` bb-note--${tone}` : ''}`, { text }));
    }

    title(text) {
        this._title = text;
        if (this.$titleText) this.$titleText.textContent = text;
        return this;
    }

    badge(text) {
        if (!this.$badge) return this;
        this.$badge.textContent = text ?? '';
        this.$badge.hidden = !text;
        return this;
    }

    open(open = true) {
        if (!this.$title) return this;
        this._closed = !open;
        this.domElement.classList.toggle('is-closed', this._closed);
        if (this.$title.tagName === 'BUTTON') this.$title.setAttribute('aria-expanded', String(open));
        return this;
    }

    close() { return this.open(false); }

    show(show = true) { this.domElement.hidden = !show; return this; }
    hide() { return this.show(false); }

    disable(disabled = true) {
        this.domElement.classList.toggle('is-disabled', !!disabled);
        this.controllersRecursive().forEach(c => c.disable(disabled));
        return this;
    }

    controllersRecursive() {
        return this.controllers.concat(...this.folders.map(f => f.controllersRecursive()));
    }

    foldersRecursive() {
        return this.folders.concat(...this.folders.map(f => f.foldersRecursive()));
    }

    _markDestroyed() {
        this._destroyed = true;
        this.children.forEach(child => child._markDestroyed?.());
    }

    /** Removes every child, keeping the section itself. */
    clear() {
        this.children.forEach(child => child._markDestroyed?.());
        this.children.slice().forEach(child => child.destroy());
        this.children.length = 0;
        this.controllers.length = 0;
        this.folders.length = 0;
        this.$children.replaceChildren();
        return this;
    }

    destroy() {
        this._markDestroyed();
        if (this.parent) {
            for (const list of [this.parent.children, this.parent.folders]) {
                const index = list.indexOf(this);
                if (index >= 0) list.splice(index, 1);
            }
        }
        this.domElement.remove();
    }
}

/** Root container that mounts into an existing element. */
export class Panel extends Section {
    constructor(container, { key = 'root' } = {}) {
        super(null, '', { key });
        container.append(this.domElement);
    }
}

/* ============================================================================================
 * Focus preservation across rebuilds
 * ========================================================================================== */

/** Captures the focused text field inside `container` so it can be restored after a rebuild. */
export function captureFocus(container) {
    const active = document.activeElement;
    if (!(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) return null;
    if (!container.contains(active) || active.type === 'range' || active.type === 'checkbox') return null;
    const row = active.closest('[data-bb-key]');
    if (!row) return null;
    const ctrl = row.__bbController;
    return {
        key: row.dataset.bbKey,
        field: active.dataset.bbField ?? '',
        value: active.value,
        start: active.selectionStart,
        end: active.selectionEnd,
        changed: !!ctrl?._changed,
        focusValue: ctrl?._focusValue
    };
}

/** Restores focus captured by `captureFocus` onto the matching rebuilt field. */
export function restoreFocus(container, token) {
    if (!token) return;
    const row = [...container.querySelectorAll('[data-bb-key]')].find(r => r.dataset.bbKey === token.key);
    if (!row) return;
    const input = token.field
        ? row.querySelector(`[data-bb-field="${token.field}"]`)
        : row.querySelector('input:not([type="range"]):not([type="checkbox"]), textarea');
    if (!input || input.disabled) return;
    const ctrl = row.__bbController;
    if (ctrl) ctrl._restoring = true;
    input.focus({ preventScroll: true });
    if (ctrl) {
        ctrl._restoring = false;
        ctrl._changed = token.changed;
        ctrl._focusValue = token.focusValue;
    }
    input.value = token.value;
    try { input.setSelectionRange(token.start, token.end); } catch { /* not a text field */ }
}
