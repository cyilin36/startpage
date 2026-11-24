/**
 * 导航插件：多环境导航展示与基础导航编辑。
 *
 * 只从 `@shared` 与 plugins 内相对路径导入；样式注入自己的 Shadow Root。
 * 全屏容器铺满但指针穿透，只有导航卡片、环境切换、工具条与编辑面板
 * 接收指针事件。
 */
import type { NavData, PluginConfig, PluginContext, PluginManifest, PluginModule } from '@shared';
import { cloneNavData, navEnvLabel, throttle } from '@shared';
import {
  createIconNode,
  el,
  ensurePositioned,
  injectStyles,
  makeButton,
  safeLocalStorage,
  setHidden,
  svgIcon,
} from '../../_shared/dom';
import type { StorageLike } from '../../_shared/dom';
import {
  addEnv,
  buildNavCards,
  createDefaultViewConfig,
  createNavItem,
  draftFromItem,
  fallbackHint,
  moveNavItem,
  navWriteErrorMessage,
  normalizeViewConfig,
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
import type { NavCardModel, NavItemDraft, ViewConfig } from './model';

const manifest: PluginManifest = {
  id: 'builtin-nav',
  name: '导航',
  version: '1.0.0',
  description: '导航展示、多环境切换与基础导航编辑',
  identifiers: ['nav'],
  permissions: ['data.nav'],
  workArea: { anchor: 'fullscreen' },
  dynamicWorkArea: true,
  settings: {
    version: 1,
    sections: [
      {
        id: 'view',
        title: '导航视图',
        description: '调整导航卡片的显示方式。',
        fields: [
          { key: 'view.showNames', type: 'boolean', label: '显示站点名称', default: true },
          {
            key: 'view.iconSize',
            type: 'range',
            label: '图标尺寸（px）',
            min: 24,
            max: 72,
            step: 2,
            default: 44,
          },
          {
            key: 'view.columns',
            type: 'select',
            label: '每行列数',
            options: [
              { value: '0', label: '自适应' },
              { value: '2', label: '2 列' },
              { value: '3', label: '3 列' },
              { value: '4', label: '4 列' },
              { value: '5', label: '5 列' },
              { value: '6', label: '6 列' },
            ],
            default: '0',
          },
          { key: 'view.showEnvTabs', type: 'boolean', label: '显示环境切换条', default: true },
        ],
      },
    ],
  },
};

const STYLES = `
.nav {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  color: var(--sp-fg, #f8fafc);
  font-family: var(--sp-font, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans SC', 'PingFang SC', sans-serif);
  -webkit-font-smoothing: antialiased;
}
.nav * { box-sizing: border-box; }
.nav-scroll {
  position: absolute;
  left: 0;
  right: 0;
  top: clamp(240px, 45vh, 480px);
  bottom: 0;
  z-index: 2;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--sp-border, rgba(148, 163, 184, 0.4)) transparent;
  pointer-events: none;
}
.nav-main {
  width: min(100%, 1024px);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: clamp(14px, 2.2vh, 24px);
  padding: 0 clamp(16px, 4vw, 40px) 104px;
}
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
.nav-tools {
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
[hidden] { display: none !important; }
@media (max-width: 560px) {
  .nav-grid[data-cols] { grid-template-columns: repeat(auto-fill, minmax(clamp(74px, 28vw, 96px), 1fr)); }
  .nav-scroll { top: clamp(200px, 42vh, 420px); }
  .nav-tools { right: 12px; bottom: 12px; }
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
  .site-card, .env-tab { transition: none; }
}
`;

type PanelMode = 'closed' | 'edit' | 'settings';
type EditingState = { mode: 'closed' } | { mode: 'add' } | { mode: 'edit'; id: string };

interface NavRefs {
  root: HTMLDivElement;
  main: HTMLDivElement;
  banner: HTMLDivElement;
  envTabs: HTMLDivElement;
  grid: HTMLDivElement;
  empty: HTMLDivElement;
  emptyButton: HTMLButtonElement;
  editButton: HTMLButtonElement;
  settingsButton: HTMLButtonElement;
  panel: HTMLDivElement;
  panelTitle: HTMLSpanElement;
  panelBody: HTMLDivElement;
}

class NavPlugin {
  private readonly container: HTMLElement;
  private ctx: PluginContext;
  private refs!: NavRefs;
  private config: ViewConfig = createDefaultViewConfig();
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
  private resizeObserver: ResizeObserver | null = null;
  private readonly reportArea: (() => void) & { cancel(): void };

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
    injectStyles(this.container, STYLES);
    ensurePositioned(this.container);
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
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.reportArea.cancel();
    this.refs?.root.remove();
  }

  /* ---------------- 初始化 ---------------- */

  private applyContext(ctx: PluginContext): void {
    this.ctx = ctx;
    this.config = normalizeViewConfig(ctx.config.view);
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
    const root = el('div', 'nav');
    const scroll = el('div', 'nav-scroll');
    const main = el('div', 'nav-main');
    const banner = el('div', 'readonly-banner');
    setHidden(banner, true);

    const navSection = el('div', 'nav-section');
    const envTabs = el('div', 'env-tabs');
    const grid = el('div', 'nav-grid');
    grid.dataset.cols = '0';
    const empty = el('div', 'empty-state');
    setHidden(empty, true);
    empty.append(svgIcon('plus', 'empty-icon'));
    empty.append(el('p', 'empty-title', '还没有导航站点'));
    empty.append(el('p', 'empty-text', '添加常用站点后，可按环境保存不同的访问地址。'));
    const emptyButton = makeButton('添加站点', 'btn btn-primary');
    empty.append(emptyButton);
    navSection.append(envTabs, grid, empty);
    main.append(banner, navSection);
    scroll.append(main);

    const tools = el('div', 'nav-tools');
    const editButton = makeButton('', 'tool-btn', '编辑导航');
    editButton.setAttribute('aria-label', '编辑导航');
    editButton.append(svgIcon('edit'), el('span', 'tool-label', '编辑'));
    const settingsButton = makeButton('', 'tool-btn', '主界面设置');
    settingsButton.setAttribute('aria-label', '主界面设置');
    settingsButton.append(svgIcon('settings'), el('span', 'tool-label', '设置'));
    tools.append(editButton, settingsButton);

    const panel = el('div', 'panel');
    setHidden(panel, true);
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '导航设置');
    const panelHead = el('div', 'panel-head');
    const panelTitle = el('span', 'panel-title');
    const panelClose = makeButton('', 'panel-close', '关闭');
    panelClose.setAttribute('aria-label', '关闭面板');
    panelClose.append(svgIcon('close'));
    panelHead.append(panelTitle, panelClose);
    const panelBody = el('div', 'panel-body');
    panel.append(panelHead, panelBody);

    root.append(scroll, tools, panel);
    this.container.append(root);

    this.refs = {
      root,
      main,
      banner,
      envTabs,
      grid,
      empty,
      emptyButton,
      editButton,
      settingsButton,
      panel,
      panelTitle,
      panelBody,
    };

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

    if (typeof ResizeObserver === 'function') {
      this.resizeObserver = new ResizeObserver(() => this.reportArea());
      this.resizeObserver.observe(main);
    }
  }

  private bindGlobalEvents(): void {
    document.addEventListener('keydown', this.onDocumentKeyDown);
    window.addEventListener('resize', this.onWindowResize);
  }

  /* ---------------- 全局事件 ---------------- */

  private readonly onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || !this.refs) return;
    if (event.key !== 'Escape') return;
    if (this.panel === 'closed') return;
    this.closePanel();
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
    const rect = this.refs.main.getBoundingClientRect();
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
    for (const [key, value] of Object.entries(viewCssVars(this.config))) {
      this.refs.root.style.setProperty(key, value);
    }
    this.refs.grid.dataset.cols = String(this.config.columns);
    this.refs.root.classList.toggle('hide-names', !this.config.showNames);
    this.refs.root.classList.toggle('hide-env-tabs', !this.config.showEnvTabs);
  }

  /* ---------------- 渲染：导航 ---------------- */

  private renderNav(): void {
    if (!this.refs) return;
    this.nav = this.ctx.data.nav.read();
    this.displayEnv = resolveDisplayEnv(this.nav, this.override);
    this.renderEnvTabs();

    const writable = this.isWritable();
    if (writable) {
      setHidden(this.refs.banner, true);
    } else {
      this.refs.banner.textContent = readonlyBannerText(this.ctx.data.nav.getWriteLockHolder());
      setHidden(this.refs.banner, false);
    }

    const cards = buildNavCards(this.nav, this.displayEnv);
    this.refs.grid.replaceChildren(...cards.map((card) => this.createCard(card)));
    const isEmpty = cards.length === 0;
    setHidden(this.refs.grid, isEmpty);
    setHidden(this.refs.empty, !isEmpty);
    this.refs.emptyButton.textContent = '添加站点';
    this.refs.editButton.classList.toggle('is-active', this.panel === 'edit');
    this.refs.settingsButton.classList.toggle('is-active', this.panel === 'settings');
    this.reportArea();
  }

  private renderEnvTabs(): void {
    const tabs = this.refs.envTabs;
    tabs.replaceChildren();
    setHidden(tabs, !this.config.showEnvTabs || this.nav.envs.length < 2);
    for (const env of this.nav.envs) {
      const button = makeButton(env.label, 'env-tab');
      button.dataset.envId = env.id;
      button.textContent = env.label;
      const active = env.id === this.displayEnv;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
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

    const iconWrap = createIconNode(card.icon, { wrapperClass: 'site-icon' });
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

  /* ---------------- 面板 ---------------- */

  private openPanel(mode: Exclude<PanelMode, 'closed'>): void {
    this.panel = mode;
    this.editing = { mode: 'closed' };
    setHidden(this.refs.panel, false);
    this.refs.editButton.classList.toggle('is-active', mode === 'edit');
    this.refs.settingsButton.classList.toggle('is-active', mode === 'settings');
    this.renderPanel();
    document.addEventListener('pointerdown', this.onDocumentPointerDown, true);
  }

  private closePanel(): void {
    if (this.panel === 'closed') return;
    this.panel = 'closed';
    this.editing = { mode: 'closed' };
    setHidden(this.refs.panel, true);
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
      el('span', 'edit-row-sub', urlCount > 0 ? `${urlCount} 个环境网址` : '未配置网址'),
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

    const errorBox = el('p', 'form-error');
    setHidden(errorBox, true);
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
        setHidden(errorBox, false);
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
    const view = this.config;

    const viewGroup = el('section', 'settings-group');
    viewGroup.append(el('h4', 'section-title', '视图'));
    viewGroup.append(
      this.selectSetting('列数', 'view.columns', String(view.columns), [
        ['0', '自适应'],
        ['2', '2 列'],
        ['3', '3 列'],
        ['4', '4 列'],
        ['5', '5 列'],
        ['6', '6 列'],
      ]),
      this.checkboxSetting('显示名称', 'view.showNames', view.showNames),
      this.rangeSetting('图标大小', 'view.iconSize', view.iconSize, 24, 72, 2),
      this.checkboxSetting('显示环境条', 'view.showEnvTabs', view.showEnvTabs),
    );

    body.append(viewGroup);
    this.syncSettingsValues();
  }

  private wrapField(labelText: string, control: HTMLElement, hint = ''): HTMLLabelElement {
    const field = el('label', 'field');
    field.append(el('span', 'field-label', labelText), control);
    if (hint) field.append(el('span', 'field-hint', hint));
    return field;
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
    const display = el('span', 'range-value');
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
    if (key === 'view.iconSize') return `${Math.round(value)}px`;
    return String(value);
  }

  /** 读取设置项的当前配置值，用于同步控件状态。 */
  private settingValue(key: string): string | number | boolean {
    const view = this.config;
    switch (key) {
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
    if (this.panel !== 'settings' || !this.refs) return;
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

  /**
   * 应用设置变更：先本地即时生效，再合并写入持久化。
   * 滑块拖动期间合并写入，避免频繁请求。
   */
  private applySettingChange(
    key: string,
    value: string | number | boolean,
    immediate: boolean,
  ): void {
    const next: ViewConfig = { ...this.config };
    switch (key) {
      case 'view.showNames':
        next.showNames = Boolean(value);
        break;
      case 'view.iconSize':
        next.iconSize = Number(value);
        break;
      case 'view.columns':
        next.columns = Number(value);
        break;
      case 'view.showEnvTabs':
        next.showEnvTabs = Boolean(value);
        break;
      default:
        return;
    }
    this.config = normalizeViewConfig(next);
    this.applyConfig();
    this.renderNav();
    this.pendingPatch = { view: { ...this.config } };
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
      this.ctx.log('builtin-nav: 视图设置保存失败', error);
      this.ctx.toast('视图设置保存失败', 'error');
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
      const result = await this.ctx.data.nav.write(cloneNavData(next));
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
      this.ctx.log('builtin-nav: 导航写入异常', error);
      this.ctx.toast(navWriteErrorMessage({ ok: false, reason: 'network' }), 'error');
      return false;
    }
  }
}

/* ------------------------------------------------------------------ */
/* 模块导出                                                            */
/* ------------------------------------------------------------------ */

let instance: NavPlugin | null = null;

const plugin: PluginModule = {
  manifest,
  mount(container, ctx) {
    instance = new NavPlugin(container, ctx);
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
