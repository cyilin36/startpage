/**
 * 内置主界面插件：全屏背景、搜索、导航展示与导航编辑。
 *
 * 单文件自包含：仅从 `@shared` 导入类型与工具函数，样式注入插件自己的
 * Shadow Root。全屏铺满但留白穿透，只有交互元素接收指针事件。
 */
import type { NavData, PluginConfig, PluginContext, PluginManifest, PluginModule } from '@shared';
import { throttle } from '@shared';
import { navEnvLabel } from '@shared';
import {
  addEnv,
  backgroundCss,
  buildNavCards,
  buildSearchUrl,
  createDefaultHomeConfig,
  createNavItem,
  draftFromItem,
  fallbackHint,
  moveNavItem,
  navWriteErrorMessage,
  normalizeHomeConfig,
  readEnvOverride,
  readonlyBannerText,
  removeEnv,
  removeNavItem,
  renameEnv,
  resolveDisplayEnv,
  setActiveEnv,
  updateNavItem,
  validateItemDraft,
  viewCssVars,
  writeEnvOverride,
} from './model';
import type {
  BackgroundType,
  HomeConfig,
  NavCardModel,
  NavItemDraft,
  SearchEngineId,
  StorageLike,
} from './model';

const manifest: PluginManifest = {
  id: 'builtin-home',
  name: '内置主界面',
  version: '1.0.0',
  description: '背景、搜索、导航展示与导航编辑',
  identifiers: ['background', 'search', 'nav', 'data.nav'],
  workArea: { anchor: 'fullscreen' },
  dynamicWorkArea: true,
};

/* ------------------------------------------------------------------ */
/* 内联 SVG 与 DOM 小工具                                              */
/* ------------------------------------------------------------------ */

const SVG_ICONS = {
  search:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>',
  arrow:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>',
  edit:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4l10-10a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/></svg>',
  settings:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6"/></svg>',
  close:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  plus:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
} as const;

type IconName = keyof typeof SVG_ICONS;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function makeButton(label: string, className = 'btn', title = ''): HTMLButtonElement {
  const button = el('button', className, label);
  button.type = 'button';
  if (title) button.title = title;
  return button;
}

function svgIcon(name: IconName, className = 'icon'): HTMLSpanElement {
  const span = el('span', className);
  span.innerHTML = SVG_ICONS[name];
  return span;
}

function safeLocalStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/* ------------------------------------------------------------------ */
/* 状态类型                                                            */
/* ------------------------------------------------------------------ */

type PanelMode = 'closed' | 'edit' | 'settings';
type EditingState = { mode: 'closed' } | { mode: 'add' } | { mode: 'edit'; id: string };

interface HomeRefs {
  root: HTMLDivElement;
  bg: HTMLDivElement;
  bgOverlay: HTMLDivElement;
  main: HTMLDivElement;
  banner: HTMLDivElement;
  searchForm: HTMLFormElement;
  searchInput: HTMLInputElement;
  navSection: HTMLDivElement;
  envTabs: HTMLDivElement;
  grid: HTMLDivElement;
  empty: HTMLDivElement;
  emptyButton: HTMLButtonElement;
  tools: HTMLDivElement;
  editButton: HTMLButtonElement;
  settingsButton: HTMLButtonElement;
  panel: HTMLDivElement;
  panelTitle: HTMLSpanElement;
  panelBody: HTMLDivElement;
}

const STYLES = `
.home {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  color: var(--sp-fg, #f8fafc);
  font-family: var(--sp-font, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans SC', 'PingFang SC', sans-serif);
  -webkit-font-smoothing: antialiased;
}
.home * { box-sizing: border-box; }
.home-bg {
  position: absolute;
  inset: 0;
  z-index: 0;
  background-color: var(--sp-bg, #0f172a);
  will-change: filter;
}
.home-bg-overlay { position: absolute; inset: 0; z-index: 1; }
.home-scroll {
  position: absolute;
  inset: 0;
  z-index: 2;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--sp-border, rgba(148, 163, 184, 0.4)) transparent;
}
.home-main {
  width: min(100%, 1024px);
  min-height: 100%;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(18px, 3vh, 32px);
  padding: clamp(48px, 13vh, 160px) clamp(16px, 4vw, 40px) 104px;
}
.search-card {
  pointer-events: auto;
  width: min(680px, 100%);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px 8px 18px;
  border: 1px solid var(--sp-card-border, rgba(255, 255, 255, 0.16));
  border-radius: var(--sp-radius, 18px);
  background: var(--sp-card-bg, rgba(15, 23, 42, 0.42));
  box-shadow: var(--sp-shadow, 0 18px 50px rgba(2, 6, 23, 0.35));
  backdrop-filter: blur(18px) saturate(140%);
  -webkit-backdrop-filter: blur(18px) saturate(140%);
  transition: border-color 0.18s ease, background 0.18s ease, box-shadow 0.18s ease;
}
.search-card:focus-within {
  border-color: var(--sp-accent, rgba(96, 165, 250, 0.65));
  background: var(--sp-card-bg, rgba(15, 23, 42, 0.56));
  box-shadow: var(--sp-shadow, 0 20px 60px rgba(2, 6, 23, 0.5));
}
.search-icon {
  flex: 0 0 auto;
  width: 21px;
  height: 21px;
  display: grid;
  place-items: center;
  color: var(--sp-fg-muted, rgba(226, 232, 240, 0.75));
}
.search-icon svg { width: 100%; height: 100%; }
.search-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 10px 2px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--sp-fg, #f8fafc);
  font: inherit;
  font-size: clamp(15px, 1.6vw, 17px);
}
.search-input::placeholder { color: var(--sp-fg-muted, rgba(203, 213, 225, 0.6)); }
.search-submit {
  flex: 0 0 auto;
  width: 40px;
  height: 40px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 12px;
  background: var(--sp-accent, #60a5fa);
  color: var(--sp-accent-fg, #0f172a);
  cursor: pointer;
  transition: transform 0.15s ease, filter 0.15s ease;
}
.search-submit svg { width: 18px; height: 18px; }
.search-submit:hover { filter: brightness(1.08); transform: translateY(-1px); }
.readonly-banner {
  pointer-events: none;
  width: min(680px, 100%);
  padding: 9px 14px;
  border: 1px solid rgba(251, 191, 36, 0.45);
  border-radius: 12px;
  background: rgba(120, 53, 15, 0.55);
  color: #fde68a;
  font-size: 13px;
  line-height: 1.5;
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.nav-section { width: 100%; display: flex; flex-direction: column; align-items: center; gap: 18px; }
.env-tabs {
  pointer-events: auto;
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--sp-card-border, rgba(255, 255, 255, 0.12));
  border-radius: 999px;
  background: var(--sp-card-bg, rgba(15, 23, 42, 0.4));
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}
.env-tab {
  border: 0;
  border-radius: 999px;
  padding: 6px 16px;
  background: transparent;
  color: var(--sp-fg-muted, rgba(226, 232, 240, 0.75));
  font: inherit;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}
.env-tab:hover { color: var(--sp-fg, #fff); background: var(--sp-border, rgba(255, 255, 255, 0.08)); }
.env-tab.is-active {
  background: var(--sp-border, rgba(255, 255, 255, 0.16));
  color: var(--sp-fg, #fff);
  box-shadow: var(--sp-shadow, 0 1px 6px rgba(2, 6, 23, 0.3));
}
.nav-grid {
  width: 100%;
  display: grid;
  gap: 12px clamp(8px, 1.4vw, 18px);
  grid-template-columns: repeat(auto-fill, minmax(clamp(78px, 26vw, var(--tile-min, 96px)), 1fr));
  justify-items: center;
}
.nav-grid[data-cols="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.nav-grid[data-cols="3"] { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.nav-grid[data-cols="4"] { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.nav-grid[data-cols="5"] { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.nav-grid[data-cols="6"] { grid-template-columns: repeat(6, minmax(0, 1fr)); }
.site-card {
  pointer-events: auto;
  position: relative;
  width: 100%;
  max-width: 148px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 10px 6px;
  border: 1px solid var(--sp-card-border, rgba(255, 255, 255, 0.1));
  border-radius: var(--sp-radius, 16px);
  background: var(--sp-card-bg, rgba(15, 23, 42, 0.3));
  color: inherit;
  font: inherit;
  cursor: pointer;
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  transition: transform 0.16s ease, background 0.16s ease, border-color 0.16s ease;
}
.site-card:hover {
  transform: translateY(-3px);
  background: var(--sp-bg-elevated, rgba(30, 41, 59, 0.55));
  border-color: var(--sp-border, rgba(255, 255, 255, 0.24));
}
.site-card:focus-visible { outline: 2px solid var(--sp-accent, #60a5fa); outline-offset: 2px; }
.site-card.is-unavailable { opacity: 0.55; cursor: not-allowed; }
.site-card.is-unavailable:hover {
  transform: none;
  background: var(--sp-card-bg, rgba(15, 23, 42, 0.3));
}
.site-icon {
  width: var(--icon-size, 44px);
  height: var(--icon-size, 44px);
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: 12px;
  background: var(--sp-border, rgba(255, 255, 255, 0.08));
  color: var(--sp-fg, #f8fafc);
}
.site-icon-img { display: block; width: 100%; height: 100%; object-fit: contain; }
.site-icon-text { font-size: calc(var(--icon-size, 44px) * 0.4); font-weight: 600; line-height: 1; user-select: none; }
.site-name {
  max-width: 100%;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--sp-card-bg, rgba(2, 6, 23, 0.5));
  color: var(--sp-fg, #f1f5f9);
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hide-names .site-name { display: none; }
.hide-env-tabs .env-tabs { display: none; }
.empty-state {
  pointer-events: auto;
  width: min(420px, 100%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 28px 22px;
  border: 1px dashed var(--sp-card-border, rgba(255, 255, 255, 0.22));
  border-radius: var(--sp-radius, 18px);
  background: var(--sp-card-bg, rgba(15, 23, 42, 0.35));
  text-align: center;
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
}
.empty-icon { width: 34px; height: 34px; color: var(--sp-accent, #93c5fd); }
.empty-icon svg { width: 100%; height: 100%; }
.empty-title { margin: 0; font-size: 15px; font-weight: 600; color: var(--sp-fg, #f8fafc); }
.empty-text { margin: 0; font-size: 13px; line-height: 1.6; color: var(--sp-fg-muted, rgba(203, 213, 225, 0.75)); }
.home-tools {
  position: absolute;
  right: 18px;
  bottom: 18px;
  z-index: 5;
  display: flex;
  gap: 8px;
  pointer-events: auto;
}
.tool-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 14px;
  border: 1px solid var(--sp-card-border, rgba(255, 255, 255, 0.16));
  border-radius: 999px;
  background: var(--sp-card-bg, rgba(15, 23, 42, 0.5));
  color: var(--sp-fg, #e2e8f0);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}
.tool-btn:hover { background: var(--sp-bg-elevated, rgba(30, 41, 59, 0.7)); }
.tool-btn.is-active {
  border-color: var(--sp-accent, rgba(96, 165, 250, 0.7));
  background: var(--sp-card-bg, rgba(30, 58, 138, 0.45));
  color: var(--sp-accent, #bfdbfe);
}
.tool-btn .icon { width: 16px; height: 16px; display: block; }
.tool-btn .icon svg { width: 100%; height: 100%; }
.panel {
  pointer-events: auto;
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 10;
  width: min(340px, calc(100vw - 32px));
  max-height: calc(100% - 32px);
  display: flex;
  flex-direction: column;
  border: 1px solid var(--sp-border, rgba(255, 255, 255, 0.16));
  border-radius: var(--sp-radius, 18px);
  background: var(--sp-bg-elevated, rgba(10, 15, 28, 0.92));
  box-shadow: var(--sp-shadow, 0 24px 70px rgba(2, 6, 23, 0.6));
  backdrop-filter: blur(20px);
  -webkit-backdrop-filter: blur(20px);
  color: var(--sp-fg, #e2e8f0);
}
.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 16px 10px;
  border-bottom: 1px solid var(--sp-border, rgba(255, 255, 255, 0.08));
}
.panel-title { font-size: 14px; font-weight: 600; color: var(--sp-fg, #f8fafc); }
.panel-close {
  width: 28px;
  height: 28px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sp-fg-muted, rgba(203, 213, 225, 0.8));
  cursor: pointer;
}
.panel-close:hover { background: var(--sp-border, rgba(255, 255, 255, 0.1)); color: var(--sp-fg, #fff); }
.panel-close svg { width: 16px; height: 16px; }
.panel-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px 16px 18px;
  overflow-y: auto;
}
.settings-group { display: flex; flex-direction: column; gap: 10px; }
.section-title { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: 0.04em; color: var(--sp-accent, #93c5fd); }
.field { display: flex; flex-direction: column; gap: 5px; }
.field-label { font-size: 11px; color: var(--sp-fg-muted, rgba(148, 163, 184, 0.95)); }
.field-input {
  width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--sp-border, rgba(255, 255, 255, 0.14));
  border-radius: 9px;
  outline: none;
  background: var(--sp-card-bg, rgba(255, 255, 255, 0.06));
  color: var(--sp-fg, #f1f5f9);
  font: inherit;
  font-size: 12px;
}
.field-input:focus {
  border-color: var(--sp-accent, rgba(96, 165, 250, 0.7));
  background: var(--sp-bg-elevated, rgba(255, 255, 255, 0.1));
}
.field-input:disabled { opacity: 0.5; }
input[type="url"] { font-family: var(--sp-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); }
.field input[type="range"] { width: 100%; accent-color: var(--sp-accent, #60a5fa); }
.range-row { display: flex; align-items: center; gap: 8px; }
.range-row input[type="range"] { flex: 1; }
.range-value { flex: 0 0 46px; text-align: right; font-size: 11px; color: var(--sp-fg-muted, rgba(203, 213, 225, 0.8)); }
.field-inline { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--sp-fg, #cbd5e1); }
.field-inline input[type="checkbox"] { width: 15px; height: 15px; accent-color: var(--sp-accent, #3b82f6); }
.field-hint { font-size: 11px; line-height: 1.5; color: var(--sp-fg-muted, rgba(148, 163, 184, 0.75)); }
.panel-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.panel-hint { font-size: 12px; color: var(--sp-fg-muted, rgba(203, 213, 225, 0.7)); }
.panel-empty { margin: 0; font-size: 12px; line-height: 1.6; color: var(--sp-fg-muted, rgba(148, 163, 184, 0.9)); }
.panel-note {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  border: 1px solid rgba(251, 191, 36, 0.35);
  border-radius: 12px;
  background: rgba(120, 53, 15, 0.4);
}
.note-title { margin: 0; font-size: 12px; font-weight: 600; color: #fcd34d; }
.note-text { margin: 0; font-size: 11px; line-height: 1.5; color: rgba(253, 230, 138, 0.9); }
.edit-list { display: flex; flex-direction: column; gap: 6px; }
.edit-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--sp-card-border, rgba(255, 255, 255, 0.08));
  border-radius: 10px;
  background: var(--sp-card-bg, rgba(255, 255, 255, 0.05));
}
.edit-row-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.edit-row-name { font-size: 12px; color: var(--sp-fg, #f1f5f9); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.edit-row-sub { font-size: 10px; color: var(--sp-fg-muted, rgba(148, 163, 184, 0.85)); }
.edit-row-actions { flex: 0 0 auto; display: flex; gap: 4px; }
.mini-btn {
  padding: 3px 7px;
  border: 1px solid var(--sp-border, rgba(255, 255, 255, 0.14));
  border-radius: 7px;
  background: var(--sp-card-bg, rgba(255, 255, 255, 0.07));
  color: var(--sp-fg-muted, #cbd5e1);
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.mini-btn:hover:not(:disabled) { background: var(--sp-border, rgba(255, 255, 255, 0.14)); color: var(--sp-fg, #fff); }
.mini-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.mini-btn.danger { border-color: rgba(248, 113, 113, 0.35); color: #fca5a5; }
.mini-btn.danger:hover:not(:disabled) { background: rgba(127, 29, 29, 0.4); }
.item-form { display: flex; flex-direction: column; gap: 10px; }
.form-actions { display: flex; gap: 8px; justify-content: flex-end; }
.form-error {
  margin: 0;
  padding: 7px 10px;
  border: 1px solid rgba(248, 113, 113, 0.4);
  border-radius: 8px;
  background: rgba(127, 29, 29, 0.4);
  color: #fecaca;
  font-size: 11px;
  line-height: 1.5;
}
.env-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--sp-border, rgba(255, 255, 255, 0.08));
}
.env-list { display: flex; flex-direction: column; gap: 6px; }
.env-row { display: flex; align-items: center; gap: 6px; }
.env-row .field-input { flex: 1; min-width: 0; }
.env-add { display: flex; gap: 6px; }
.env-add .field-input { flex: 1; }
.btn {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 12px;
  border: 1px solid var(--sp-card-border, rgba(255, 255, 255, 0.16));
  border-radius: 10px;
  background: var(--sp-card-bg, rgba(255, 255, 255, 0.08));
  color: var(--sp-fg, #e2e8f0);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s ease, filter 0.15s ease, opacity 0.15s ease;
}
.btn:hover:not(:disabled) { background: var(--sp-bg-elevated, rgba(255, 255, 255, 0.14)); }
.btn:disabled { opacity: 0.45; cursor: not-allowed; }
.btn-primary {
  border-color: transparent;
  background: var(--sp-accent, #60a5fa);
  color: var(--sp-accent-fg, #0b1220);
  font-weight: 600;
}
.btn-primary:hover:not(:disabled) { filter: brightness(1.08); background: var(--sp-accent, #60a5fa); }
.hidden { display: none !important; }
@media (max-width: 560px) {
  .nav-grid[data-cols] { grid-template-columns: repeat(auto-fill, minmax(clamp(74px, 28vw, 96px), 1fr)); }
  .home-main { padding-top: clamp(90px, 20vh, 150px); }
  .home-tools { right: 12px; bottom: 12px; }
  .tool-btn { padding: 0 11px; }
  .tool-btn .tool-label { display: none; }
  .panel {
    top: auto;
    right: 0;
    bottom: 0;
    left: 0;
    width: auto;
    max-height: 72%;
    border-radius: var(--sp-radius, 18px) var(--sp-radius, 18px) 0 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .site-card, .search-submit, .env-tab { transition: none; }
}
`;

/* ------------------------------------------------------------------ */
/* 插件实现                                                            */
/* ------------------------------------------------------------------ */

class HomePlugin {
  private readonly container: HTMLElement;
  private ctx: PluginContext;
  private refs!: HomeRefs;
  private config: HomeConfig = createDefaultHomeConfig();
  private nav: NavData;
  private readonly storage: StorageLike | null;
  private override: string | null;
  private panel: PanelMode = 'closed';
  private editing: EditingState = { mode: 'closed' };
  private displayEnv = '';
  private writeDenied = false;
  private destroyed = false;
  private navUnsub: (() => void) | null = null;
  private configTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingPatch: PluginConfig = {};
  private reportArea: (() => void) & { cancel(): void };

  constructor(container: HTMLElement, ctx: PluginContext) {
    this.container = container;
    this.ctx = ctx;
    this.nav = ctx.data.nav.read();
    this.storage = safeLocalStorage();
    this.override = readEnvOverride(this.storage);
    this.reportArea = throttle(() => this.reportCurrentArea(), 200);
  }

  /* ---------------- 生命周期 ---------------- */

  mount(): void {
    this.injectStyles();
    if (window.getComputedStyle(this.container).position === 'static') {
      // 为满屏布局提供定位上下文，不改变核心设置的尺寸。
      this.container.style.position = 'relative';
    }
    this.buildDom();
    this.applyContext(this.ctx);
    this.renderNav();
    this.bindGlobalEvents();
    this.reportArea();
    this.ctx.onCleanup(() => this.destroy());
  }

  update(ctx: PluginContext): void {
    if (this.destroyed) return;
    this.applyContext(ctx);
    this.renderNav();
    if (this.panel === 'edit') this.renderPanel();
    else if (this.panel === 'settings') this.syncSettingsValues();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.configTimer) {
      clearTimeout(this.configTimer);
      this.configTimer = null;
    }
    this.navUnsub?.();
    this.navUnsub = null;
    document.removeEventListener('keydown', this.onDocumentKeyDown);
    document.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
    window.removeEventListener('resize', this.onWindowResize);
    this.reportArea.cancel();
    this.refs?.root.remove();
  }

  /* ---------------- 初始化 ---------------- */

  private injectStyles(): void {
    const root = this.container.getRootNode() as ShadowRoot;
    const style = document.createElement('style');
    style.textContent = STYLES;
    root.appendChild(style);
  }

  private applyContext(ctx: PluginContext): void {
    this.ctx = ctx;
    this.config = normalizeHomeConfig(ctx.config);
    this.nav = ctx.data.nav.read();
    this.writeDenied = false;
    this.navUnsub?.();
    this.navUnsub = ctx.data.nav.onChange(() => {
      if (this.destroyed) return;
      this.nav = this.ctx.data.nav.read();
      this.renderNav();
      if (this.panel === 'edit') this.renderPanel();
    });
    this.applyConfig();
  }

  private buildDom(): void {
    const root = el('div', 'home');
    const bg = el('div', 'home-bg');
    const bgOverlay = el('div', 'home-bg-overlay');
    const scroll = el('div', 'home-scroll');
    const main = el('div', 'home-main');
    const banner = el('div', 'readonly-banner hidden');

    const searchForm = el('form', 'search-card');
    searchForm.setAttribute('role', 'search');
    const searchInput = el('input', 'search-input');
    searchInput.type = 'text';
    searchInput.autocomplete = 'off';
    searchInput.spellcheck = false;
    searchInput.setAttribute('aria-label', '搜索');
    const searchSubmit = makeButton('', 'search-submit', '搜索');
    searchSubmit.type = 'submit';
    searchSubmit.append(svgIcon('arrow', 'icon'));
    searchForm.append(svgIcon('search', 'search-icon'), searchInput, searchSubmit);

    const navSection = el('div', 'nav-section');
    const envTabs = el('div', 'env-tabs');
    const grid = el('div', 'nav-grid');
    grid.dataset.cols = '0';
    const empty = el('div', 'empty-state hidden');
    empty.append(svgIcon('plus', 'empty-icon'));
    empty.append(el('p', 'empty-title', '还没有导航站点'));
    empty.append(el('p', 'empty-text', '添加常用站点后，可按环境保存不同的访问地址。'));
    const emptyButton = makeButton('添加站点', 'btn btn-primary');
    empty.append(emptyButton);
    navSection.append(envTabs, grid, empty);
    main.append(banner, searchForm, navSection);
    scroll.append(main);

    const tools = el('div', 'home-tools');
    const editButton = makeButton('', 'tool-btn', '编辑导航');
    editButton.append(svgIcon('edit'), el('span', 'tool-label', '编辑'));
    const settingsButton = makeButton('', 'tool-btn', '主界面设置');
    settingsButton.append(svgIcon('settings'), el('span', 'tool-label', '设置'));
    tools.append(editButton, settingsButton);

    const panel = el('div', 'panel hidden');
    const panelHead = el('div', 'panel-head');
    const panelTitle = el('span', 'panel-title');
    const panelClose = makeButton('', 'panel-close', '关闭');
    panelClose.append(svgIcon('close'));
    panelHead.append(panelTitle, panelClose);
    const panelBody = el('div', 'panel-body');
    panel.append(panelHead, panelBody);

    root.append(bg, bgOverlay, scroll, tools, panel);
    this.container.append(root);

    this.refs = {
      root,
      bg,
      bgOverlay,
      main,
      banner,
      searchForm,
      searchInput,
      navSection,
      envTabs,
      grid,
      empty,
      emptyButton,
      tools,
      editButton,
      settingsButton,
      panel,
      panelTitle,
      panelBody,
    };

    searchForm.addEventListener('submit', (event) => {
      event.preventDefault();
      this.submitSearch();
    });
    editButton.addEventListener('click', () => {
      if (this.panel === 'edit') this.closePanel();
      else this.openPanel('edit');
    });
    settingsButton.addEventListener('click', () => {
      if (this.panel === 'settings') this.closePanel();
      else this.openPanel('settings');
    });
    panelClose.addEventListener('click', () => this.closePanel());
    emptyButton.addEventListener('click', () => {
      this.openPanel('edit');
      if (this.isWritable()) {
        this.editing = { mode: 'add' };
        this.renderPanel();
      }
    });
  }

  private bindGlobalEvents(): void {
    document.addEventListener('keydown', this.onDocumentKeyDown);
    window.addEventListener('resize', this.onWindowResize);
  }

  /* ---------------- 全局事件 ---------------- */

  private readonly onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || !this.refs) return;
    const editable = isEditableTarget(event.target);
    if (
      event.key === '/' &&
      !editable &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      this.refs.searchInput.focus();
      this.refs.searchInput.select();
      return;
    }
    if (event.key !== 'Escape') return;
    if (event.target === this.refs.searchInput) {
      this.refs.searchInput.value = '';
      return;
    }
    if (this.panel !== 'closed') {
      this.closePanel();
      return;
    }
    if (!editable && this.refs.searchInput.value) this.refs.searchInput.value = '';
  };

  private readonly onDocumentPointerDown = (event: PointerEvent): void => {
    if (this.destroyed || !this.refs) return;
    if (!event.composedPath().includes(this.refs.root)) this.closePanel();
  };

  private readonly onWindowResize = (): void => {
    this.reportArea();
  };

  private reportCurrentArea(): void {
    if (this.destroyed || !this.refs) return;
    const rect = this.refs.root.getBoundingClientRect();
    this.ctx.reportWorkArea({
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
  }

  /* ---------------- 渲染：配置 ---------------- */

  private applyConfig(): void {
    if (!this.refs) return;
    const { background, search, view } = this.config;
    const styles = backgroundCss(background);
    this.refs.bg.removeAttribute('style');
    Object.assign(this.refs.bg.style, styles.layer);
    this.refs.bgOverlay.removeAttribute('style');
    Object.assign(this.refs.bgOverlay.style, styles.overlay);
    this.refs.searchInput.placeholder = search.placeholder;
    for (const [key, value] of Object.entries(viewCssVars(view))) {
      this.refs.root.style.setProperty(key, value);
    }
    this.refs.grid.dataset.cols = String(view.columns);
    this.refs.root.classList.toggle('hide-names', !view.showNames);
    this.refs.root.classList.toggle('hide-env-tabs', !view.showEnvTabs);
  }

  /* ---------------- 渲染：导航 ---------------- */

  private renderNav(): void {
    if (!this.refs) return;
    this.nav = this.ctx.data.nav.read();
    this.displayEnv = resolveDisplayEnv(this.nav, this.override);
    this.renderEnvTabs();

    const writable = this.isWritable();
    if (writable) {
      this.refs.banner.classList.add('hidden');
    } else {
      this.refs.banner.textContent = readonlyBannerText(this.ctx.data.nav.getWriteLockHolder());
      this.refs.banner.classList.remove('hidden');
    }

    const cards = buildNavCards(this.nav, this.displayEnv);
    this.refs.grid.replaceChildren(...cards.map((card) => this.createCard(card)));
    const isEmpty = cards.length === 0;
    this.refs.grid.classList.toggle('hidden', isEmpty);
    this.refs.empty.classList.toggle('hidden', !isEmpty);
    this.refs.emptyButton.textContent = writable ? '添加站点' : '查看只读原因';
    this.refs.editButton.classList.toggle('is-active', this.panel === 'edit');
    this.refs.settingsButton.classList.toggle('is-active', this.panel === 'settings');
  }

  private renderEnvTabs(): void {
    const tabs = this.refs.envTabs;
    tabs.replaceChildren();
    if (!this.config.view.showEnvTabs || this.nav.envs.length < 2) {
      tabs.classList.add('hidden');
      return;
    }
    tabs.classList.remove('hidden');
    for (const env of this.nav.envs) {
      const button = makeButton(env.label, 'env-tab');
      button.dataset.envId = env.id;
      if (env.id === this.displayEnv) button.classList.add('is-active');
      button.addEventListener('click', () => {
        this.override = env.id;
        writeEnvOverride(this.storage, env.id);
        this.renderNav();
      });
      tabs.append(button);
    }
  }

  private createCard(card: NavCardModel): HTMLButtonElement {
    const node = makeButton('', 'site-card');
    node.setAttribute(
      'aria-label',
      card.available ? card.name : `${card.name}（未配置可用地址）`,
    );
    if (!card.available) node.classList.add('is-unavailable');

    const iconWrap = el('div', 'site-icon');
    if (card.icon.kind === 'image') {
      const img = new Image();
      img.className = 'site-icon-img';
      img.src = card.icon.src;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.addEventListener('error', () => {
        iconWrap.replaceChildren(el('span', 'site-icon-text', card.icon.text));
      });
      iconWrap.append(img);
    } else {
      iconWrap.append(el('span', 'site-icon-text', card.icon.text));
    }

    node.append(iconWrap, el('span', 'site-name', card.name));
    if (card.fallbackEnv) {
      node.title = `当前环境未配置地址，使用「${navEnvLabel(this.nav, card.fallbackEnv)}」的地址`;
    }
    node.addEventListener('click', () => this.onCardClick(card));
    return node;
  }

  private onCardClick(card: NavCardModel): void {
    if (this.panel === 'edit' && this.isWritable()) {
      this.editing = { mode: 'edit', id: card.id };
      this.renderPanel();
      return;
    }
    if (!card.available) {
      this.ctx.toast('该站点在全部环境下都没有可用地址', 'warn');
      return;
    }
    window.open(card.url, '_blank', 'noopener,noreferrer');
  }

  /* ---------------- 搜索 ---------------- */

  private submitSearch(): void {
    const url = buildSearchUrl(this.refs.searchInput.value, this.config.search);
    if (!url) {
      this.refs.searchInput.focus();
      return;
    }
    if (this.config.search.openInNewTab) window.open(url, '_blank', 'noopener,noreferrer');
    else window.location.assign(url);
  }

  /* ---------------- 面板 ---------------- */

  private openPanel(mode: Exclude<PanelMode, 'closed'>): void {
    this.panel = mode;
    this.editing = { mode: 'closed' };
    this.refs.panel.classList.remove('hidden');
    this.refs.editButton.classList.toggle('is-active', mode === 'edit');
    this.refs.settingsButton.classList.toggle('is-active', mode === 'settings');
    this.renderPanel();
    document.addEventListener('pointerdown', this.onDocumentPointerDown, true);
  }

  private closePanel(): void {
    if (this.panel === 'closed') return;
    this.panel = 'closed';
    this.editing = { mode: 'closed' };
    this.refs.panel.classList.add('hidden');
    this.refs.editButton.classList.remove('is-active');
    this.refs.settingsButton.classList.remove('is-active');
    document.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
  }

  private renderPanel(): void {
    if (this.panel === 'closed') return;
    this.refs.panelTitle.textContent = this.panel === 'edit' ? '编辑导航' : '主界面设置';
    this.refs.panelBody.replaceChildren();
    if (this.panel === 'edit') this.buildEditPanel();
    else this.buildSettingsPanel();
  }

  private isWritable(): boolean {
    if (this.writeDenied) return false;
    try {
      return this.ctx.data.nav.canWrite();
    } catch {
      return false;
    }
  }

  /* ---------------- 导航编辑面板 ---------------- */

  private buildEditPanel(): void {
    const body = this.refs.panelBody;
    const writable = this.isWritable();
    const holder = this.ctx.data.nav.getWriteLockHolder();

    if (!writable) {
      const note = el('div', 'panel-note');
      note.append(el('p', 'note-title', '只读'));
      note.append(el('p', 'note-text', readonlyBannerText(holder)));
      note.append(
        el('p', 'note-text', '请到持有写权的插件中编辑，或调整插件顺序使其获得写权。'),
      );
      body.append(note);
    }

    if (this.editing.mode !== 'closed') {
      body.append(this.buildItemForm());
      return;
    }

    const head = el('div', 'panel-row');
    head.append(el('span', 'panel-hint', `共 ${this.nav.items.length} 个站点`));
    const addButton = makeButton('＋ 添加站点', 'btn btn-primary');
    addButton.disabled = !writable;
    addButton.addEventListener('click', () => {
      this.editing = { mode: 'add' };
      this.renderPanel();
      this.refs.panelBody.querySelector<HTMLInputElement>('.item-form .field-input')?.focus();
    });
    head.append(addButton);
    body.append(head);

    if (this.nav.items.length === 0) {
      body.append(el('p', 'panel-empty', '导航为空。添加第一个站点后即可点击访问。'));
    } else {
      const list = el('div', 'edit-list');
      this.nav.items.forEach((item, index) => {
        list.append(this.buildEditRow(item.id, index, writable));
      });
      body.append(list);
    }

    body.append(this.buildEnvSection(writable));
  }

  private buildEditRow(itemId: string, index: number, writable: boolean): HTMLElement {
    const item = this.nav.items.find((entry) => entry.id === itemId);
    if (!item) return el('div', 'edit-row');
    const row = el('div', 'edit-row');
    const info = el('div', 'edit-row-info');
    info.append(el('span', 'edit-row-name', item.name));
    const urlCount = this.nav.envs.filter((env) => Boolean(item.urls[env.id])).length;
    info.append(
      el(
        'span',
        'edit-row-sub',
        urlCount > 0 ? `${urlCount} 个环境网址` : '未配置网址',
      ),
    );
    row.append(info);

    if (writable) {
      const actions = el('div', 'edit-row-actions');
      const up = makeButton('↑', 'mini-btn', '上移');
      up.disabled = index === 0;
      up.addEventListener('click', () => {
        void this.commitNav(moveNavItem(this.nav, item.id, -1));
      });
      const down = makeButton('↓', 'mini-btn', '下移');
      down.disabled = index === this.nav.items.length - 1;
      down.addEventListener('click', () => {
        void this.commitNav(moveNavItem(this.nav, item.id, 1));
      });
      const edit = makeButton('编辑', 'mini-btn');
      edit.addEventListener('click', () => {
        this.editing = { mode: 'edit', id: item.id };
        this.renderPanel();
      });
      const remove = makeButton('删除', 'mini-btn danger');
      remove.addEventListener('click', () => {
        if (!window.confirm(`删除站点「${item.name}」？`)) return;
        void this.commitNav(removeNavItem(this.nav, item.id));
      });
      actions.append(up, down, edit, remove);
      row.append(actions);
    }
    return row;
  }

  private buildItemForm(): HTMLElement {
    const isEdit = this.editing.mode === 'edit';
    const item = isEdit
      ? this.nav.items.find((entry) => entry.id === (this.editing as { mode: 'edit'; id: string }).id)
      : undefined;
    const initial = draftFromItem(item);
    const form = el('form', 'item-form');

    const nameInput = this.appendField(form, '名称', 'text', initial.name, '如：群晖 NAS');
    const iconInput = this.appendField(
      form,
      '图标',
      'text',
      initial.icon,
      'https://… 或 selfhst:synology-dsm 或文字',
    );

    const urlInputs = new Map<string, HTMLInputElement>();
    const hintNodes = new Map<string, HTMLSpanElement>();
    for (const env of this.nav.envs) {
      const field = el('label', 'field');
      field.append(el('span', 'field-label', `网址（${env.label}）`));
      const input = el('input', 'field-input');
      input.type = 'url';
      input.value = initial.urls[env.id] ?? '';
      input.placeholder = 'https://…';
      field.append(input);
      const hint = el('span', 'field-hint', fallbackHint(this.nav, initial.urls, env.id));
      field.append(hint);
      form.append(field);
      urlInputs.set(env.id, input);
      hintNodes.set(env.id, hint);
    }
    const refreshHints = (): void => {
      const urls: Record<string, string> = {};
      for (const [envId, input] of urlInputs) {
        if (input.value.trim()) urls[envId] = input.value.trim();
      }
      for (const [envId, hint] of hintNodes) {
        hint.textContent = fallbackHint(this.nav, urls, envId);
      }
    };
    for (const input of urlInputs.values()) input.addEventListener('input', refreshHints);

    const errorBox = el('p', 'form-error hidden');
    form.append(errorBox);

    const actions = el('div', 'form-actions');
    const save = makeButton('保存', 'btn btn-primary');
    save.type = 'submit';
    const cancel = makeButton('取消', 'btn');
    cancel.addEventListener('click', () => {
      this.editing = { mode: 'closed' };
      this.renderPanel();
    });
    actions.append(cancel, save);
    form.append(actions);

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const draft: NavItemDraft = { name: nameInput.value, icon: iconInput.value, urls: {} };
      for (const [envId, input] of urlInputs) {
        const value = input.value.trim();
        if (value) draft.urls[envId] = value;
      }
      const errors = validateItemDraft(draft);
      if (errors.length > 0) {
        errorBox.textContent = errors.join('；');
        errorBox.classList.remove('hidden');
        return;
      }
      const nextNav =
        isEdit && item
          ? updateNavItem(this.nav, item.id, draft)
          : createNavItem(this.nav, draft).nav;
      void this.commitNav(nextNav).then((ok) => {
        if (!ok) return;
        this.editing = { mode: 'closed' };
        this.renderPanel();
      });
    });

    return form;
  }

  private appendField(
    container: HTMLElement,
    labelText: string,
    type: 'text' | 'url',
    value: string,
    placeholder = '',
  ): HTMLInputElement {
    const field = el('label', 'field');
    field.append(el('span', 'field-label', labelText));
    const input = el('input', 'field-input');
    input.type = type;
    input.value = value;
    if (placeholder) input.placeholder = placeholder;
    field.append(input);
    container.append(field);
    return input;
  }

  private buildEnvSection(writable: boolean): HTMLElement {
    const section = el('div', 'env-section');
    section.append(el('h4', 'section-title', '环境'));
    const list = el('div', 'env-list');
    for (const env of this.nav.envs) {
      const row = el('div', 'env-row');
      const input = el('input', 'field-input');
      input.type = 'text';
      input.value = env.label;
      input.disabled = !writable;
      input.addEventListener('change', () => {
        const value = input.value.trim();
        if (!value || value === env.label) {
          input.value = env.label;
          return;
        }
        void this.commitNav(renameEnv(this.nav, env.id, value));
      });
      const current = makeButton(env.id === this.nav.activeEnv ? '当前' : '设为当前', 'mini-btn');
      current.disabled = !writable || env.id === this.nav.activeEnv;
      current.addEventListener('click', () => {
        void this.commitNav(setActiveEnv(this.nav, env.id)).then((ok) => {
          if (!ok) return;
          this.override = null;
          writeEnvOverride(this.storage, null);
          this.renderNav();
        });
      });
      const remove = makeButton('删除', 'mini-btn danger');
      remove.disabled = !writable || this.nav.envs.length <= 1;
      remove.addEventListener('click', () => {
        if (!window.confirm(`删除环境「${env.label}」？该环境下的网址会一并清除。`)) return;
        void this.commitNav(removeEnv(this.nav, env.id));
      });
      row.append(input, current, remove);
      list.append(row);
    }
    section.append(list);

    if (writable) {
      const addRow = el('div', 'env-add');
      const input = el('input', 'field-input');
      input.type = 'text';
      input.placeholder = '新环境名称';
      const add = makeButton('添加', 'btn');
      add.addEventListener('click', () => {
        const label = input.value.trim();
        if (!label) {
          input.focus();
          return;
        }
        void this.commitNav(addEnv(this.nav, label).nav);
      });
      addRow.append(input, add);
      section.append(addRow);
    }
    return section;
  }

  /* ---------------- 设置面板 ---------------- */

  private buildSettingsPanel(): void {
    const body = this.refs.panelBody;
    const { background, search, view } = this.config;

    const backgroundGroup = el('section', 'settings-group');
    backgroundGroup.append(el('h4', 'section-title', '背景'));
    backgroundGroup.append(
      this.selectSetting('背景类型', 'bg.type', background.type, [
        ['theme', '跟随主题'],
        ['gradient', '渐变'],
        ['solid', '纯色'],
        ['image', '图片'],
      ]),
      this.textSetting('渐变起始色', 'bg.gradientFrom', background.gradientFrom, '#0f172a'),
      this.textSetting('渐变结束色', 'bg.gradientTo', background.gradientTo, '#1e293b'),
      this.rangeSetting('渐变角度', 'bg.gradientAngle', background.gradientAngle, 0, 360, 1),
      this.textSetting('纯色背景', 'bg.color', background.color, '#0f172a'),
      this.textSetting('图片地址', 'bg.imageUrl', background.imageUrl, 'https://…（http/https）'),
      this.rangeSetting('图片模糊', 'bg.blur', background.blur, 0, 40, 1),
      this.rangeSetting('遮罩浓度', 'bg.overlay', Math.round(background.overlay * 100), 0, 100, 1),
    );

    const searchGroup = el('section', 'settings-group');
    searchGroup.append(el('h4', 'section-title', '搜索'));
    searchGroup.append(
      this.selectSetting('搜索引擎', 'search.engine', search.engine, [
        ['google', 'Google'],
        ['bing', '必应'],
        ['baidu', '百度'],
        ['duckduckgo', 'DuckDuckGo'],
        ['custom', '自定义模板'],
      ]),
      this.textSetting(
        '自定义模板',
        'search.customTemplate',
        search.customTemplate,
        'https://example.com/search?q={q}',
        '需包含 {q}，否则回退到 Google。',
      ),
      this.textSetting('占位文字', 'search.placeholder', search.placeholder, '搜索…'),
      this.checkboxSetting('在新标签页打开', 'search.openInNewTab', search.openInNewTab),
    );

    const viewGroup = el('section', 'settings-group');
    viewGroup.append(el('h4', 'section-title', '视图'));
    viewGroup.append(
      this.checkboxSetting('显示站点名称', 'view.showNames', view.showNames),
      this.rangeSetting('图标大小', 'view.iconSize', view.iconSize, 24, 72, 2),
      this.selectSetting(
        '列数',
        'view.columns',
        String(view.columns),
        [
          ['0', '自适应'],
          ['2', '2 列'],
          ['3', '3 列'],
          ['4', '4 列'],
          ['5', '5 列'],
          ['6', '6 列'],
        ],
      ),
      this.checkboxSetting('显示环境切换', 'view.showEnvTabs', view.showEnvTabs),
    );

    const reset = makeButton('恢复默认外观', 'btn');
    reset.addEventListener('click', () => void this.resetConfig());

    body.append(backgroundGroup, searchGroup, viewGroup, reset);
    this.syncSettingsValues();
  }

  private wrapField(labelText: string, control: HTMLElement, hint = ''): HTMLLabelElement {
    const field = el('label', 'field');
    field.append(el('span', 'field-label', labelText), control);
    if (hint) field.append(el('span', 'field-hint', hint));
    return field;
  }

  private textSetting(
    labelText: string,
    key: string,
    value: string,
    placeholder = '',
    hint = '',
  ): HTMLLabelElement {
    const input = el('input', 'field-input');
    input.type = 'text';
    input.value = value;
    if (placeholder) input.placeholder = placeholder;
    input.dataset.key = key;
    input.addEventListener('change', () => this.applySettingChange(key, input.value, true));
    return this.wrapField(labelText, input, hint);
  }

  private selectSetting(
    labelText: string,
    key: string,
    value: string,
    options: ReadonlyArray<readonly [string, string]>,
  ): HTMLLabelElement {
    const select = el('select', 'field-input');
    select.dataset.key = key;
    for (const [optionValue, optionLabel] of options) {
      const option = el('option', '', optionLabel);
      option.value = optionValue;
      select.append(option);
    }
    select.value = value;
    select.addEventListener('change', () => this.applySettingChange(key, select.value, true));
    return this.wrapField(labelText, select);
  }

  private checkboxSetting(labelText: string, key: string, checked: boolean): HTMLElement {
    const row = el('label', 'field-inline');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.dataset.key = key;
    input.addEventListener('change', () => this.applySettingChange(key, input.checked, true));
    row.append(input, el('span', '', labelText));
    return row;
  }

  private rangeSetting(
    labelText: string,
    key: string,
    value: number,
    min: number,
    max: number,
    step: number,
  ): HTMLLabelElement {
    const input = el('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.dataset.key = key;
    const display = el('span', 'range-value', '');
    display.dataset.keyDisplay = key;
    const updateDisplay = (): void => {
      display.textContent = this.formatRangeValue(key, Number(input.value));
    };
    updateDisplay();
    input.addEventListener('input', () => {
      updateDisplay();
      this.applySettingChange(key, Number(input.value), false);
    });
    input.addEventListener('change', () => this.applySettingChange(key, Number(input.value), true));
    const row = el('div', 'range-row');
    row.append(input, display);
    return this.wrapField(labelText, row);
  }

  private formatRangeValue(key: string, value: number): string {
    if (key === 'bg.gradientAngle') return `${Math.round(value)}°`;
    if (key === 'bg.blur') return `${Math.round(value)}px`;
    if (key === 'bg.overlay') return `${Math.round(value)}%`;
    if (key === 'view.iconSize') return `${Math.round(value)}px`;
    return String(value);
  }

  /** 读取设置项的当前配置值，用于同步控件状态。 */
  private settingValue(key: string): string | number | boolean {
    const { background, search, view } = this.config;
    switch (key) {
      case 'bg.type':
        return background.type;
      case 'bg.gradientFrom':
        return background.gradientFrom;
      case 'bg.gradientTo':
        return background.gradientTo;
      case 'bg.gradientAngle':
        return background.gradientAngle;
      case 'bg.color':
        return background.color;
      case 'bg.imageUrl':
        return background.imageUrl;
      case 'bg.blur':
        return background.blur;
      case 'bg.overlay':
        return Math.round(background.overlay * 100);
      case 'search.engine':
        return search.engine;
      case 'search.customTemplate':
        return search.customTemplate;
      case 'search.placeholder':
        return search.placeholder;
      case 'search.openInNewTab':
        return search.openInNewTab;
      case 'view.showNames':
        return view.showNames;
      case 'view.iconSize':
        return view.iconSize;
      case 'view.columns':
        return String(view.columns);
      case 'view.showEnvTabs':
        return view.showEnvTabs;
      default:
        return '';
    }
  }

  private syncSettingsValues(): void {
    if (this.panel !== 'settings') return;
    const controls = this.refs.panelBody.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      '[data-key]',
    );
    for (const control of controls) {
      const key = control.dataset.key;
      if (!key || document.activeElement === control) continue;
      const value = this.settingValue(key);
      if (control instanceof HTMLInputElement) {
        if (control.type === 'checkbox') control.checked = Boolean(value);
        else control.value = String(value);
        if (control.type === 'range') {
          const display = this.refs.panelBody.querySelector<HTMLElement>(
            `[data-key-display="${key}"]`,
          );
          if (display) display.textContent = this.formatRangeValue(key, Number(control.value));
        }
      } else if (control instanceof HTMLSelectElement) {
        control.value = String(value);
      }
    }
  }

  /** 生成单个配置项的补丁（含完整分节，便于浅合并）。 */
  private buildConfigPatch(key: string, value: string | number | boolean): PluginConfig {
    const background = { ...this.config.background };
    const search = { ...this.config.search };
    const view = { ...this.config.view };
    switch (key) {
      case 'bg.type':
        background.type = value as BackgroundType;
        break;
      case 'bg.gradientFrom':
        background.gradientFrom = String(value);
        break;
      case 'bg.gradientTo':
        background.gradientTo = String(value);
        break;
      case 'bg.gradientAngle':
        background.gradientAngle = Number(value);
        break;
      case 'bg.color':
        background.color = String(value);
        break;
      case 'bg.imageUrl':
        background.imageUrl = String(value);
        break;
      case 'bg.blur':
        background.blur = Number(value);
        break;
      case 'bg.overlay':
        background.overlay = Number(value) / 100;
        break;
      case 'search.engine':
        search.engine = value as SearchEngineId;
        break;
      case 'search.customTemplate':
        search.customTemplate = String(value);
        break;
      case 'search.placeholder':
        search.placeholder = String(value);
        break;
      case 'search.openInNewTab':
        search.openInNewTab = Boolean(value);
        break;
      case 'view.showNames':
        view.showNames = Boolean(value);
        break;
      case 'view.iconSize':
        view.iconSize = Number(value);
        break;
      case 'view.columns':
        view.columns = Number(value);
        break;
      case 'view.showEnvTabs':
        view.showEnvTabs = Boolean(value);
        break;
      default:
        return {};
    }
    if (key.startsWith('bg.')) return { background };
    if (key.startsWith('search.')) return { search };
    return { view };
  }

  /**
   * 应用设置变更：先本地即时生效，再合并写入持久化。
   * 滑块拖动期间合并写入，避免频繁请求。
   */
  private applySettingChange(
    key: string,
    value: string | number | boolean,
    immediate: boolean,
  ): void {
    const patch = this.buildConfigPatch(key, value);
    if (Object.keys(patch).length === 0) return;
    this.config = normalizeHomeConfig({ ...this.config, ...patch });
    this.applyConfig();
    this.renderNav();
    Object.assign(this.pendingPatch, patch);
    if (immediate) {
      void this.flushConfigPatch();
      return;
    }
    if (this.configTimer) clearTimeout(this.configTimer);
    this.configTimer = setTimeout(() => {
      this.configTimer = null;
      void this.flushConfigPatch();
    }, 250);
  }

  private async flushConfigPatch(): Promise<void> {
    if (this.configTimer) {
      clearTimeout(this.configTimer);
      this.configTimer = null;
    }
    const patch = this.pendingPatch;
    this.pendingPatch = {};
    if (Object.keys(patch).length === 0) return;
    try {
      await this.ctx.setConfig(patch);
    } catch (error) {
      this.ctx.log('builtin-home: 配置保存失败', error);
      this.ctx.toast('外观设置保存失败', 'error');
    }
  }

  private async resetConfig(): Promise<void> {
    if (this.configTimer) {
      clearTimeout(this.configTimer);
      this.configTimer = null;
    }
    this.pendingPatch = {};
    const defaults = createDefaultHomeConfig();
    this.config = defaults;
    this.applyConfig();
    this.renderNav();
    this.renderPanel();
    try {
      await this.ctx.setConfig({
        background: { ...defaults.background },
        search: { ...defaults.search },
        view: { ...defaults.view },
      });
      this.ctx.toast('已恢复默认外观', 'info');
    } catch (error) {
      this.ctx.log('builtin-home: 恢复默认外观失败', error);
      this.ctx.toast('恢复默认外观失败', 'error');
    }
  }

  /* ---------------- 导航写入 ---------------- */

  private async commitNav(next: NavData): Promise<boolean> {
    if (!this.isWritable()) {
      this.ctx.toast('当前没有导航写入权限', 'warn');
      this.renderNav();
      if (this.panel === 'edit') this.renderPanel();
      return false;
    }
    try {
      const result = await this.ctx.data.nav.write(next);
      if (result.ok) {
        this.nav = this.ctx.data.nav.read();
        this.renderNav();
        if (this.panel === 'edit') this.renderPanel();
        return true;
      }
      this.ctx.toast(
        navWriteErrorMessage(result, this.ctx.data.nav.getWriteLockHolder()),
        'error',
      );
      if (result.reason === 'no-write-lock') {
        this.writeDenied = true;
        this.renderNav();
        if (this.panel === 'edit') this.renderPanel();
      }
      return false;
    } catch (error) {
      this.ctx.log('builtin-home: 导航写入异常', error);
      this.ctx.toast(navWriteErrorMessage({ ok: false, reason: 'network' }), 'error');
      return false;
    }
  }
}

/* ------------------------------------------------------------------ */
/* 模块导出                                                            */
/* ------------------------------------------------------------------ */

let instance: HomePlugin | null = null;

const plugin: PluginModule = {
  manifest,
  mount(container, ctx) {
    instance = new HomePlugin(container, ctx);
    instance.mount();
  },
  update(ctx) {
    instance?.update(ctx);
  },
  unmount() {
    instance?.destroy();
    instance = null;
  },
};

export default plugin;
