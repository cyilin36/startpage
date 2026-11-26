import { el } from './dom';
import { COLOR_PICKER_STYLES } from './color-picker-style';

type Hsva = { h: number; s: number; v: number; a: number };
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const presets = ['#ffffff', '#9ca3af', '#374151', '#000000', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#ec4899', '#00000000'];
let closeOther: (() => void) | null = null;

function fromRgb(r: number, g: number, b: number, a = 1): Hsva {
  const v = Math.max(r, g, b), d = v - Math.min(r, g, b);
  const h = d === 0 ? 0 : v === r ? (g - b) / d : v === g ? 2 + (b - r) / d : 4 + (r - g) / d;
  return { h: (60 * h + 360) % 360, s: v ? d / v : 0, v: v / 255, a: clamp(a) };
}

function parseHex(text: string): Hsva | undefined {
  let digits = text.trim().replace(/^#/, '');
  if (!/^(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(digits)) return;
  if (digits.length <= 4) digits = [...digits].map(c => c + c).join('');
  const byte = (i: number) => parseInt(digits.slice(i, i + 2), 16);
  return fromRgb(byte(0), byte(2), byte(4), digits.length === 8 ? byte(6) / 255 : 1);
}

function toHex({ h, s, v, a }: Hsva): string {
  const byte = (n: number) => Math.round(clamp(n) * 255).toString(16).padStart(2, '0');
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    return byte(v * (1 - s * Math.max(0, Math.min(1, k, 4 - k))));
  };
  return `#${channel(5)}${channel(3)}${channel(1)}${a < 1 ? byte(a) : ''}`;
}

function slider(label: string, max: number, css?: string): HTMLInputElement {
  const input = el('input', css);
  input.type = 'range';
  input.min = '0';
  input.max = String(max);
  input.setAttribute('aria-label', label);
  return input;
}

export function createColorPicker(id: string, label: string, initial: string) {
  const node = el('div', 'sp-cp');
  const chip = el('button', 'sp-cp-chip');
  chip.type = 'button';
  chip.id = id;
  chip.setAttribute('aria-label', label);
  chip.setAttribute('aria-haspopup', 'dialog');
  chip.setAttribute('aria-expanded', 'false');
  const panel = el('div', 'sp-cp-panel');
  panel.id = `${id}-picker`;
  chip.setAttribute('aria-controls', panel.id);
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', label);
  node.append(chip, panel);

  const pad = el('div', 'sp-cp-sv');
  const dot = el('span', 'sp-cp-dot');
  const saturation = slider('饱和度', 100, 'sp-cp-a11y');
  const brightness = slider('明度', 100, 'sp-cp-a11y');
  pad.append(dot, saturation, brightness);
  const hue = slider('色相', 360), alpha = slider('不透明度', 100);
  const hueRow = el('div', 'sp-cp-track sp-cp-hue');
  const alphaRow = el('div', 'sp-cp-track sp-cp-alpha');
  hueRow.append(hue);
  alphaRow.append(alpha);
  const hexLabel = el('label', 'sp-cp-hex', 'HEX');
  const hex = el('input');
  hex.type = 'text';
  hex.autocomplete = 'off';
  hex.spellcheck = false;
  hex.setAttribute('aria-label', 'HEX 或 HEXA');
  hexLabel.append(hex);
  const colors = el('div', 'sp-cp-presets');
  panel.append(pad, hueRow, alphaRow, hexLabel, colors);

  let raw = initial;
  let state: Hsva = fromRgb(0, 0, 0);
  let cleanup: (() => void) | null = null;
  const emit = (type: string) => node.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
  function sync(keepHex = false): void {
    chip.style.setProperty('--cp-value', raw || 'transparent');
    chip.title = raw ? `${label}：${raw}` : label;
    pad.style.setProperty('--cp-h', String(state.h));
    dot.style.left = `${state.s * 100}%`;
    dot.style.top = `${(1 - state.v) * 100}%`;
    saturation.value = String(Math.round(state.s * 100));
    brightness.value = String(Math.round(state.v * 100));
    hue.value = String(Math.round(state.h));
    alpha.value = String(Math.round(state.a * 100));
    alphaRow.style.setProperty('--cp-rgb', toHex({ ...state, a: 1 }));
    if (!keepHex) {
      hex.value = raw;
      hex.removeAttribute('aria-invalid');
    }
  }
  function setValue(value: string): void {
    raw = value;
    let parsed = raw.trim().startsWith('#') ? parseHex(raw) : undefined;
    // Let the browser resolve old named/rgb/hsl colors; never rewrite them on open/reset.
    if (!parsed && raw && node.isConnected) {
      const probe = el('span');
      probe.style.color = raw;
      if (probe.style.color) {
        node.append(probe);
        const rgb = getComputedStyle(probe).color.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/);
        probe.remove();
        if (rgb) parsed = fromRgb(Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), Number(rgb[4] ?? 1));
      }
    }
    state = parsed ?? fromRgb(0, 0, 0);
    sync();
  }
  function edit(keepHex = false): void {
    raw = toHex(state);
    sync(keepHex);
    emit('input');
  }
  for (const [input, key, scale] of [[saturation, 's', 100], [brightness, 'v', 100], [hue, 'h', 1], [alpha, 'a', 100]] as const) {
    input.addEventListener('input', e => {
      e.stopPropagation();
      state[key] = Number(input.value) / scale;
      edit();
    });
    input.addEventListener('change', e => { e.stopPropagation(); emit('change'); });
  }
  let dragging: number | null = null;
  function sample(e: PointerEvent): void {
    const rect = pad.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    state.s = clamp((e.clientX - rect.left) / rect.width);
    state.v = 1 - clamp((e.clientY - rect.top) / rect.height);
    edit();
  }
  pad.addEventListener('pointerdown', e => {
    if (e.button !== 0 || dragging !== null) return;
    e.preventDefault();
    saturation.focus({ preventScroll: true });
    dragging = e.pointerId;
    pad.setPointerCapture?.(e.pointerId);
    sample(e);
  });
  pad.addEventListener('pointermove', e => { if (dragging === e.pointerId) sample(e); });
  const finishDrag = (e: PointerEvent) => {
    if (dragging !== e.pointerId) return;
    dragging = null;
    emit('change');
  };
  pad.addEventListener('pointerup', finishDrag);
  pad.addEventListener('lostpointercapture', finishDrag);
  pad.addEventListener('pointercancel', finishDrag);
  hex.addEventListener('input', e => {
    e.stopPropagation();
    const parsed = parseHex(hex.value);
    hex.setAttribute('aria-invalid', String(!parsed));
    if (parsed) { state = parsed; edit(true); }
  });
  hex.addEventListener('change', e => { e.stopPropagation(); if (parseHex(hex.value)) emit('change'); sync(); });
  hex.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    e.stopPropagation();
    const parsed = parseHex(hex.value);
    if (!parsed) {
      hex.setAttribute('aria-invalid', 'true');
      return;
    }
    setValue(toHex(parsed));
    close(true);
  });
  for (const color of presets) {
    const button = el('button', 'sp-cp-preset');
    button.type = 'button';
    button.title = color;
    button.setAttribute('aria-label', `预设 ${color}`);
    button.style.setProperty('--cp-value', color);
    button.addEventListener('click', () => { setValue(color); emit('input'); emit('change'); });
    colors.append(button);
  }

  function close(focus = false): void {
    if (!cleanup) return;
    cleanup();
    cleanup = null;
    closeOther = null;
    dragging = null;
    if (panel.hasAttribute('popover')) {
      if (panel.isConnected && panel.matches(':popover-open')) panel.hidePopover();
      panel.removeAttribute('popover');
    }
    panel.hidden = true;
    if (panel.parentNode !== node) node.append(panel);
    chip.setAttribute('aria-expanded', 'false');
    if (focus && chip.isConnected) chip.focus({ preventScroll: true });
  }
  function open(): void {
    closeOther?.();
    setValue(raw);
    const doc = node.ownerDocument;
    const root = node.getRootNode();
    const shadow = root instanceof ShadowRoot ? root : null;
    let fallbackStyle: HTMLStyleElement | undefined;
    panel.hidden = false;
    if (typeof panel.showPopover === 'function') {
      panel.setAttribute('popover', 'manual');
      panel.showPopover();
    } else {
      // Older engines need a portal outside overflow/transform ancestors.
      const modal = chip.closest('dialog[open]');
      (modal ?? doc.body).append(panel);
      if (shadow && !modal) {
        fallbackStyle = el('style');
        fallbackStyle.textContent = COLOR_PICKER_STYLES;
        doc.head.append(fallbackStyle);
      }
    }
    chip.setAttribute('aria-expanded', 'true');
    const position = () => {
      const r = chip.getBoundingClientRect(), p = panel.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
      const right = left + (viewport?.width ?? window.innerWidth);
      const bottom = top + (viewport?.height ?? window.innerHeight);
      if (!chip.isConnected || r.bottom < top || r.top > bottom) { close(); return; }
      panel.style.left = `${Math.max(left + 8, Math.min(r.left, right - p.width - 8))}px`;
      const y = r.bottom + 6 + p.height <= bottom - 8 ? r.bottom + 6 : r.top - p.height - 6;
      panel.style.top = `${Math.max(top + 8, Math.min(y, bottom - p.height - 8))}px`;
    };
    const listeners = new AbortController();
    const options = { capture: true, signal: listeners.signal };
    const outside = (e: Event) => {
      const path = e.composedPath();
      if (path.includes(chip) || path.includes(panel)) return;
      // The document sees only the host of a closed ShadowRoot; its own listener decides.
      if (shadow && e.currentTarget === doc && path.includes(shadow.host)) return;
      close();
    };
    for (const source of [doc, ...(shadow ? [shadow] : [])]) {
      source.addEventListener('pointerdown', outside, options);
      source.addEventListener('focusin', outside, options);
      source.addEventListener('scroll', position, options);
    }
    window.addEventListener('resize', position, options);
    window.visualViewport?.addEventListener('resize', position, options);
    window.visualViewport?.addEventListener('scroll', position, options);
    doc.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation(); close(true);
    }, options);
    const observer = new MutationObserver(() => {
      if (!chip.isConnected || chip.closest('[hidden]')) close();
    });
    observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    if (shadow) observer.observe(shadow, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    cleanup = () => { listeners.abort(); observer.disconnect(); fallbackStyle?.remove(); };
    closeOther = close;
    position();
    if (!panel.hidden) saturation.focus({ preventScroll: true });
  }
  chip.addEventListener('click', () => { if (cleanup) close(true); else open(); });
  setValue(initial);
  return { node, read: () => raw, setValue };
}
