/**
 * 搜索插件：页面中部偏上的搜索卡片与搜索引擎选择下拉。
 *
 * 只从 `@shared` 与 plugins 内相对路径导入；样式注入自己的 Shadow Root。
 * 全屏容器铺满但指针穿透，只有搜索卡片与下拉接收指针事件。
 */
import type { PluginContext, PluginManifest, PluginModule } from '@shared';
import { LIMITS, throttle } from '@shared';
import {
  bindOverlayDismiss,
  createOverlay,
  el,
  ensurePositioned,
  eventPathIncludes,
  injectStyles,
  isEditableEvent,
  makeButton,
  svgIcon,
} from '../../_shared/dom';
import type { Overlay } from '../../_shared/dom';
import { CARD_HIGHLIGHT_TRANSITION, NAV_SEARCH_QUERY, REQUEST_NAV_SEARCH_QUERY, SEARCH_LAYOUT } from '../../_shared/nav-search';
import { createSearchHeader } from './header';
import { engineIcon } from './icons';
import {
  DEFAULT_PLACEHOLDER,
  DEFAULT_SEARCH_COLORS,
  DEFAULT_SEARCH_HEADER,
  buildSearchUrl,
  availableSearchEngines,
  asRecord,
  normalizeSearchConfig,
  selectedSearchEngine,
} from './model';
import type { SearchConfig, SearchEngineId } from './model';

const manifest: PluginManifest = {
  id: 'builtin-search',
  name: '搜索',
  version: '1.0.0',
  description: '基础搜索框与搜索引擎配置',
  identifiers: ['search'],
  workArea: { anchor: 'fullscreen' },
  dynamicWorkArea: true,
  settings: {
    version: 1,
    sections: [
      {
        id: 'engine',
        title: '搜索引擎',
        description: '选择默认搜索引擎并调整输入框行为。',
        fields: [
          {
            key: 'search.engine',
            type: 'select',
            label: '搜索引擎',
            options: [
              { value: 'google', label: 'Google' },
              { value: 'bing', label: '必应' },
              { value: 'baidu', label: '百度' },
              { value: 'duckduckgo', label: 'DuckDuckGo' },
            ],
            optionsSource: { key: 'search.customEngines', valueKey: 'id', labelKey: 'label' },
            default: 'google',
          },
          {
            key: 'search.placeholder',
            type: 'text',
            label: '输入框提示',
            maxLength: 60,
            default: DEFAULT_PLACEHOLDER,
          },
          {
            key: 'search.openInNewTab',
            type: 'boolean',
            label: '在新标签页打开搜索结果',
            default: false,
          },
        ],
      },
      {
        id: 'custom-engines',
        title: '自定义搜索引擎',
        description: '可添加多个搜索引擎，保存后可在搜索栏左侧菜单中选择。',
        fields: [{
          key: 'search.customEngines',
          type: 'list',
          label: '搜索引擎列表',
          itemLabel: '搜索引擎',
          fields: [
            { key: 'label', type: 'text', label: '名称', required: true, maxLength: 60, placeholder: '例如：维基百科' },
            {
              key: 'template', type: 'text', label: '搜索地址', required: true,
              description: '仅支持 http(s) 地址，使用 {q} 代表搜索内容。',
              placeholder: 'https://example.com/search?q={q}',
              maxLength: LIMITS.urlLength,
              format: 'search-url-template',
            },
            { key: 'icon', type: 'file', label: '图标', accept: 'image/*' },
          ],
        }],
      },
      {
        id: 'header',
        title: '站点名称与时间',
        fields: [
          {
            key: 'search.siteName', type: 'text', label: '站点名称', default: DEFAULT_SEARCH_HEADER.siteName,
            maxLength: LIMITS.nameLength, description: '仅显示在搜索框上方，留空则隐藏；不影响浏览器标签页名称。',
          },
          { key: 'search.showClock', type: 'boolean', label: '显示本地时间', default: DEFAULT_SEARCH_HEADER.showClock },
          { key: 'search.showSeconds', type: 'boolean', label: '显示秒数', default: DEFAULT_SEARCH_HEADER.showSeconds },
          { key: 'search.showDate', type: 'boolean', label: '显示日期和星期', default: DEFAULT_SEARCH_HEADER.showDate },
        ],
      },
      {
        id: 'appearance',
        title: '搜索框外观',
        fields: [
          { key: 'search.textColor', type: 'color', label: '文本颜色', default: DEFAULT_SEARCH_COLORS.textColor },
          { key: 'search.backgroundColor', type: 'color', label: '背景颜色', default: DEFAULT_SEARCH_COLORS.backgroundColor },
        ],
      },
    ],
  },
};

const searchBarHighlight = `
  box-shadow: 0 0 14px 4px rgb(64 57 76 / 42%);
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
`;

const STYLES = `
${SEARCH_LAYOUT}
.search-root {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  color: var(--sp-fg, #f8fafc);
  font-family: var(--sp-font, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans SC', 'PingFang SC', sans-serif);
  -webkit-font-smoothing: antialiased;
}
.search-root * { box-sizing: border-box; }
.search-wrap {
  position: absolute;
  bottom: calc(100% - var(--search-card-top) - var(--search-card-height));
  left: 0;
  right: 0;
  margin: 0 auto;
  width: min(756px, calc(100% - 32px));
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 10px;
  pointer-events: none;
}
.search-name, .search-clock {
  color: var(--search-text);
  text-shadow: 0 1px 4px rgb(0 0 0 / 45%);
}
.search-name {
  text-align: center;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 40px;
  font-weight: 600;
  line-height: 1.15;
}
.search-clock {
  display: flex;
  justify-content: center;
  align-items: baseline;
  gap: 8px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.search-time { font-size: 18px; line-height: 1.3; font-weight: 600; }
.search-date { font-size: 14px; line-height: 1.3; }
.search-date::before { content: ''; display: inline-block; width: 3px; height: 3px; border-radius: 50%; background: currentColor; margin-right: 8px; vertical-align: middle; }
.search-card {
  pointer-events: auto;
  width: 100%;
  height: var(--search-card-height);
  display: flex;
  align-items: center;
  overflow: hidden;
  --button-highlight: color-mix(in srgb, currentColor 12%, transparent);
  border: 0;
  border-radius: 16px;
  background-color: var(--search-background);
  color: var(--search-text);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
  ${CARD_HIGHLIGHT_TRANSITION}
}
.search-card:focus-within { ${searchBarHighlight} }
@media (forced-colors: active) {
  .search-card:focus-within { outline: 2px solid Highlight; }
}
.search-input {
  flex: 1;
  min-width: 0;
  padding: 0 4px;
  border: 0;
  outline: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 16px;
}
.search-input::placeholder { color: currentColor; opacity: .68; }
.search-engine, .search-submit, .search-clear {
  flex: none;
  display: grid;
  place-items: center;
  width: 48px;
  align-self: stretch;
  padding: 0;
  border: 0;
  border-radius: 15px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.search-engine { padding-left: 4px; }
.search-submit { padding-right: 4px; }
.search-clear { width: 32px; }
.search-clear .icon, .search-clear svg { display: block; width: 16px; height: 16px; }
@media (hover: hover) {
  .search-card:hover { ${searchBarHighlight} }
  .search-card button:hover { background: var(--button-highlight); }
}
.search-engine[aria-expanded="true"], .search-engine:active, .search-submit:active { background: var(--button-highlight); }
.search-card button:focus-visible { outline: 2px solid currentColor; outline-offset: -4px; }
.engine-icon, .search-submit .icon { display: grid; width: 22px; height: 22px; }
.engine-icon svg, .engine-icon img, .search-submit svg { width: 100%; height: 100%; }
.engine-icon img { object-fit: contain; }
.engine-option-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.engine-icon { flex: none; }
.engine-menu {
  position: fixed;
  inset: auto;
  z-index: 30;
  pointer-events: auto;
  overflow-y: auto;
  margin: 0;
  padding: 8px;
  width: min(248px, calc(100vw - 24px));
  display: flex;
  flex-direction: column;
  gap: 4px;
  border: 1px solid var(--sp-border, rgba(255, 255, 255, 0.16));
  border-radius: 14px;
  background: var(--sp-bg-elevated, rgba(10, 15, 28, 0.94));
  box-shadow: var(--sp-shadow, 0 20px 60px rgba(2, 6, 23, 0.6));
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  color: var(--sp-fg, #e2e8f0);
}
.engine-option {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--sp-fg, #e2e8f0);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.engine-option:hover { background: var(--sp-border, rgba(255, 255, 255, 0.1)); }
.engine-option .engine-icon { width: 18px; height: 18px; }
.engine-option.is-active::after { content: '✓'; margin-left: auto; }
.engine-option:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
.engine-option.is-active {
  background: var(--sp-card-bg, rgba(30, 58, 138, 0.4));
  color: var(--sp-accent, #bfdbfe);
}
.hidden { display: none !important; }
[hidden] { display: none !important; }
@media (max-width: 560px) {
  .search-wrap { width: calc(100% - 24px); }
  .search-wrap { gap: 8px; }
  .search-name { font-size: 28px; }
  .search-time { font-size: 16px; }
  .search-date { font-size: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .search-submit, .search-card, .search-engine { transition: none; }
}
`;

interface SearchRefs {
  root: HTMLDivElement;
  wrap: HTMLDivElement;
  header: ReturnType<typeof createSearchHeader>;
  card: HTMLFormElement;
  input: HTMLInputElement;
  clear: HTMLButtonElement;
  engineButton: HTMLButtonElement;
  menu: HTMLDivElement;
}

class SearchPlugin {
  private readonly container: HTMLElement;
  private ctx: PluginContext;
  private config: SearchConfig = normalizeSearchConfig(undefined);
  private refs!: SearchRefs;
  private overlay!: Overlay;
  private dismissOverlay: (() => void) | null = null;
  private readonly reportArea: (() => void) & { cancel(): void };
  private destroyed = false;

  constructor(container: HTMLElement, ctx: PluginContext) {
    this.container = container;
    this.ctx = ctx;
    this.reportArea = throttle(() => this.reportCurrentArea(), 200);
  }

  mount(): void {
    injectStyles(this.container, STYLES);
    ensurePositioned(this.container);
    this.buildDom();
    this.config = normalizeSearchConfig(this.ctx.config.search);
    this.applyConfig();
    this.bindEvents();
    this.migrateLegacyConfig();
    this.reportArea();
    this.ctx.onCleanup(() => this.destroy());
  }

  update(ctx: PluginContext): void {
    if (this.destroyed) return;
    this.ctx = ctx;
    this.config = normalizeSearchConfig(ctx.config.search);
    this.applyConfig();
    this.reportArea();
    this.migrateLegacyConfig();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.refs?.input.value) this.clearQuery();
    this.dismissOverlay?.();
    this.dismissOverlay = null;
    this.overlay?.dispose();
    this.refs?.header.stop();
    this.reportArea.cancel();
    document.removeEventListener('keydown', this.onDocumentKeyDown, true);
    window.removeEventListener('resize', this.onWindowResize);
    this.refs?.root.remove();
  }

  /* ---------------- 初始化 ---------------- */

  private buildDom(): void {
    const root = el('div', 'search-root');
    const wrap = el('div', 'search-wrap');

    const card = el('form', 'search-card');
    card.setAttribute('role', 'search');
    const input = el('input', 'search-input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', '搜索');

    const engineButton = makeButton('', 'search-engine', '搜索引擎');
    engineButton.setAttribute('aria-haspopup', 'menu');
    engineButton.setAttribute('aria-controls', 'engine-menu');
    engineButton.setAttribute('aria-expanded', 'false');

    const submit = makeButton('', 'search-submit', '搜索');
    submit.type = 'submit';
    submit.setAttribute('aria-label', '搜索');
    submit.append(svgIcon('search'));

    const clear = makeButton('', 'search-clear', '清空搜索');
    clear.setAttribute('aria-label', '清空搜索');
    clear.append(svgIcon('close'));
    clear.hidden = true;
    card.append(engineButton, input, clear, submit);
    const header = createSearchHeader();
    wrap.append(header.name, header.clock, card);

    const menu = el('div', 'engine-menu');
    menu.id = 'engine-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '搜索引擎');
    root.append(wrap, menu);
    this.container.append(root);

    this.refs = { root, wrap, header, card, input, clear, engineButton, menu };

    this.overlay = createOverlay(menu, {
      onToggle: (open) => {
        engineButton.setAttribute('aria-expanded', String(open));
      },
    });
  }

  private bindEvents(): void {
    const { card, input, engineButton } = this.refs;

    card.addEventListener('submit', (event) => {
      event.preventDefault();
      this.submitSearch();
    });

    input.addEventListener('input', () => this.publishQuery());
    this.ctx.bus.on(REQUEST_NAV_SEARCH_QUERY, () => this.publishQuery());
    this.refs.clear.addEventListener('click', () => {
      this.clearQuery();
      input.focus();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !event.isComposing && input.value) this.clearQuery();
    });

    engineButton.addEventListener('click', () => {
      if (this.overlay.isOpen()) {
        this.overlay.hide();
        return;
      }
      this.positionMenu();
      this.overlay.show();
      this.refs.menu.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    });

    this.refs.menu.addEventListener('keydown', (event) => {
      const options = Array.from(this.refs.menu.querySelectorAll<HTMLButtonElement>('.engine-option'));
      const index = options.indexOf(event.target as HTMLButtonElement);
      if (index < 0) return;
      const key = event.key;
      const next = key === 'Home' ? 0 : key === 'End' ? options.length - 1
        : key === 'ArrowDown' ? (index + 1) % options.length
        : key === 'ArrowUp' ? (index + options.length - 1) % options.length : -1;
      if (next !== -1) {
        event.preventDefault();
        options[next]?.focus();
      }
    });

    this.dismissOverlay = bindOverlayDismiss(this.overlay, {
      trigger: engineButton,
      handleEscape: false,
    });
    document.addEventListener('keydown', this.onDocumentKeyDown, true);
    window.addEventListener('resize', this.onWindowResize);
  }

  /* ---------------- 配置 ---------------- */

  private applyConfig(): void {
    if (!this.refs) return;
    this.refs.header.update(this.config);
    this.refs.wrap.style.setProperty('--search-text', this.config.textColor);
    this.refs.card.style.setProperty('--search-background', this.config.backgroundColor);
    this.refs.input.placeholder = this.config.placeholder;
    const selected = selectedSearchEngine(this.config);
    const label = `切换搜索引擎：${selected.label}`;
    this.refs.engineButton.replaceChildren(engineIcon(selected.id, selected.icon));
    this.refs.engineButton.title = label;
    this.refs.engineButton.setAttribute('aria-label', label);
    const focusedId = this.refs.menu.querySelector<HTMLButtonElement>(':focus')?.dataset.engine;
    this.refs.menu.replaceChildren();
    for (const engine of availableSearchEngines(this.config)) {
      const option = makeButton('', 'engine-option', engine.label);
      option.append(engineIcon(engine.id, engine.icon), el('span', 'engine-option-label', engine.label));
      option.dataset.engine = engine.id;
      option.setAttribute('role', 'menuitemradio');
      const active = engine.id === this.config.engine;
      option.classList.toggle('is-active', active);
      option.setAttribute('aria-checked', String(active));
      option.addEventListener('click', () => this.selectEngine(engine.id));
      this.refs.menu.append(option);
      if (focusedId === engine.id) option.focus();
    }
  }

  private migrateLegacyConfig(): void {
    const raw = asRecord(this.ctx.config.search);
    if (!Array.isArray(raw.customEngines) && typeof raw.customTemplate === 'string') {
      void this.saveConfig();
    }
  }

  private selectEngine(engine: SearchEngineId): void {
    this.overlay.hide();
    this.refs.input.focus();
    // 保存成功后宿主会调用 update，拒写时仍使用原引擎。
    if (engine !== this.config.engine) void this.saveConfig({ ...this.config, engine });
  }

  private async saveConfig(config = this.config): Promise<void> {
    try {
      await this.ctx.setConfig({ search: { ...config } });
    } catch (error) {
      this.ctx.log('builtin-search: 搜索设置保存失败', error);
      const reason = error instanceof Error && error.message ? `：${error.message}` : '';
      this.ctx.toast(`搜索设置保存失败${reason}`, 'error');
    }
  }

  /* ---------------- 交互 ---------------- */

  private publishQuery(): void {
    const { input, clear } = this.refs;
    clear.hidden = !input.value;
    this.ctx.bus.emit(NAV_SEARCH_QUERY, input.value);
  }

  private clearQuery(): void {
    this.refs.input.value = '';
    this.publishQuery();
  }

  private submitSearch(): void {
    const url = buildSearchUrl(this.refs.input.value, this.config);
    if (!url) {
      this.refs.input.focus();
      return;
    }
    this.clearQuery();
    if (this.config.openInNewTab) window.open(url, '_blank', 'noopener,noreferrer');
    else window.location.assign(url);
  }

  private positionMenu(): void {
    const rect = this.refs.card.getBoundingClientRect();
    const viewportWidth = window.innerWidth || 1024;
    const viewportHeight = window.innerHeight || 768;
    const menuWidth = Math.min(248, viewportWidth - 24);
    const left = Math.min(
      Math.max(rect.left, 12),
      Math.max(12, viewportWidth - menuWidth - 12),
    );
    this.refs.menu.style.width = `${menuWidth}px`;
    this.refs.menu.style.left = `${left}px`;
    const top = rect.bottom + 6;
    this.refs.menu.style.top = `${top}px`;
    this.refs.menu.style.maxHeight = `${Math.max(0, viewportHeight - top - 8)}px`;
  }

  private readonly onWindowResize = (): void => {
    if (this.destroyed) return;
    if (this.overlay?.isOpen()) this.overlay.hide();
    this.reportArea();
  };

  private readonly onDocumentKeyDown = (event: KeyboardEvent): void => {
    if (this.destroyed || !this.refs) return;
    const editable = isEditableEvent(event);
    if (
      event.key === '/' &&
      !editable &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      this.refs.input.focus();
      this.refs.input.select();
      return;
    }
    if (event.key !== 'Escape' || event.isComposing) return;
    if (this.overlay.isOpen()) {
      this.overlay.hide();
      this.refs.engineButton.focus();
      return;
    }
    if (this.refs.input.value && (!editable || eventPathIncludes(event, this.refs.input))) {
      this.clearQuery();
    }
  };

  private reportCurrentArea(): void {
    if (this.destroyed || !this.refs) return;
    const rect = this.refs.wrap.getBoundingClientRect();
    this.ctx.reportWorkArea({
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
  }
}

/* ------------------------------------------------------------------ */
/* 模块导出                                                            */
/* ------------------------------------------------------------------ */

let instance: SearchPlugin | null = null;

const plugin: PluginModule = {
  manifest,
  mount(container, ctx) {
    instance = new SearchPlugin(container, ctx);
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
