/**
 * 搜索插件：页面中部偏上的搜索卡片与搜索引擎选择下拉。
 *
 * 只从 `@shared` 与 plugins 内相对路径导入；样式注入自己的 Shadow Root。
 * 全屏容器铺满但指针穿透，只有搜索卡片与下拉接收指针事件。
 */
import type { PluginContext, PluginManifest, PluginModule } from '@shared';
import { throttle } from '@shared';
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
import { engineIcon } from './icons';
import {
  DEFAULT_PLACEHOLDER,
  DEFAULT_SEARCH_COLORS,
  buildSearchUrl,
  isUsableSearchTemplate,
  normalizeSearchConfig,
  searchEngineLabel,
  SEARCH_ENGINES,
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
              { value: 'custom', label: '自定义模板' },
            ],
            default: 'google',
          },
          {
            key: 'search.customTemplate',
            type: 'text',
            label: '自定义模板',
            description: '需包含 {q} 占位符，仅支持 http(s)。',
            placeholder: 'https://example.com/search?q={q}',
            default: '',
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
            default: true,
          },
        ],
      },
      {
        id: 'appearance',
        title: '搜索框外观',
        fields: [
          { key: 'search.textColor', type: 'color', label: '文本颜色', default: DEFAULT_SEARCH_COLORS.textColor },
          { key: 'search.borderColor', type: 'color', label: '边框颜色', default: DEFAULT_SEARCH_COLORS.borderColor },
          { key: 'search.backgroundColor', type: 'color', label: '背景颜色', default: DEFAULT_SEARCH_COLORS.backgroundColor },
        ],
      },
    ],
  },
};

const STYLES = `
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
  top: clamp(140px, 30vh, 340px);
  left: 0;
  right: 0;
  z-index: 2;
  display: flex;
  justify-content: center;
  padding: 0 16px;
  pointer-events: none;
}
.search-card {
  pointer-events: auto;
  width: min(756px, 100%);
  height: 46px;
  display: flex;
  align-items: center;
  padding: 0 4px;
  border: 1px solid var(--search-border);
  border-radius: 16px;
  background-color: var(--search-background);
  color: var(--search-text);
  backdrop-filter: blur(3px);
  -webkit-backdrop-filter: blur(3px);
}
.search-card:focus-within { outline: 1px solid var(--search-border); }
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
.search-engine, .search-submit {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.search-engine:hover, .search-engine.is-active, .search-submit:hover { background: rgba(255, 255, 255, .1); }
.search-engine:focus-visible, .search-submit:focus-visible { outline: 2px solid currentColor; outline-offset: -4px; }
.engine-icon, .search-submit .icon { display: grid; width: 22px; height: 22px; }
.engine-icon svg, .search-submit svg { width: 100%; height: 100%; }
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
.engine-custom {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 4px 2px;
  border-top: 1px solid var(--sp-border, rgba(255, 255, 255, 0.08));
}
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
.field-hint { font-size: 11px; line-height: 1.5; color: var(--sp-fg-muted, rgba(148, 163, 184, 0.75)); }
.hidden { display: none !important; }
[hidden] { display: none !important; }
@media (max-width: 560px) {
  .search-wrap { top: clamp(96px, 20vh, 190px); padding: 0 12px; }
}
@media (prefers-reduced-motion: reduce) {
  .search-submit, .search-card, .search-engine { transition: none; }
}
`;

interface SearchRefs {
  root: HTMLDivElement;
  card: HTMLFormElement;
  input: HTMLInputElement;
  engineButton: HTMLButtonElement;
  menu: HTMLDivElement;
  templateInput: HTMLInputElement;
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
    this.reportArea();
    this.ctx.onCleanup(() => this.destroy());
  }

  update(ctx: PluginContext): void {
    if (this.destroyed) return;
    this.ctx = ctx;
    this.config = normalizeSearchConfig(ctx.config.search);
    this.applyConfig();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.dismissOverlay?.();
    this.dismissOverlay = null;
    this.overlay?.dispose();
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

    card.append(engineButton, input, submit);
    wrap.append(card);

    const menu = el('div', 'engine-menu');
    menu.id = 'engine-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '搜索引擎');
    const options = el('div', 'engine-options');
    for (const engine of SEARCH_ENGINES) {
      const option = makeButton(engine.label, 'engine-option');
      option.prepend(engineIcon(engine.id));
      option.dataset.engine = engine.id;
      option.setAttribute('role', 'menuitemradio');
      option.setAttribute('aria-checked', 'false');
      option.addEventListener('click', () => this.selectEngine(engine.id));
      options.append(option);
    }
    const custom = el('label', 'engine-custom');
    custom.append(el('span', 'field-label', '自定义模板'));
    const templateInput = el('input', 'field-input engine-template');
    templateInput.type = 'text';
    templateInput.placeholder = 'https://example.com/search?q={q}';
    templateInput.setAttribute('aria-label', '自定义搜索模板');
    templateInput.addEventListener('change', () => this.applyCustomTemplate());
    custom.append(templateInput);
    custom.append(el('span', 'field-hint', '需包含 {q}，否则回退到 Google。'));
    menu.append(options, custom);

    root.append(wrap, menu);
    this.container.append(root);

    this.refs = { root, card, input, engineButton, menu, templateInput };

    this.overlay = createOverlay(menu, {
      onToggle: (open) => {
        engineButton.classList.toggle('is-active', open);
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

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') input.value = '';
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
    this.refs.card.style.setProperty('--search-text', this.config.textColor);
    this.refs.card.style.setProperty('--search-border', this.config.borderColor);
    this.refs.card.style.setProperty('--search-background', this.config.backgroundColor);
    this.refs.input.placeholder = this.config.placeholder;
    const label = `切换搜索引擎：${searchEngineLabel(this.config.engine)}`;
    this.refs.engineButton.replaceChildren(engineIcon(this.config.engine));
    this.refs.engineButton.title = label;
    this.refs.engineButton.setAttribute('aria-label', label);
    if (document.activeElement !== this.refs.templateInput) {
      this.refs.templateInput.value = this.config.customTemplate;
    }
    for (const option of this.refs.menu.querySelectorAll<HTMLButtonElement>('.engine-option')) {
      const active = option.dataset.engine === this.config.engine;
      option.classList.toggle('is-active', active);
      option.setAttribute('aria-checked', String(active));
    }
  }

  private selectEngine(engine: SearchEngineId): void {
    this.config = normalizeSearchConfig({ ...this.config, engine });
    this.applyConfig();
    this.overlay.hide();
    void this.saveConfig();
    this.refs.input.focus();
  }

  private applyCustomTemplate(): void {
    const value = this.refs.templateInput.value.trim();
    this.config = normalizeSearchConfig({ ...this.config, customTemplate: value });
    this.applyConfig();
    if (value && !isUsableSearchTemplate(value)) {
      this.ctx.toast('自定义模板需包含 {q} 且为 http(s) 地址，否则回退到 Google', 'warn');
    }
    void this.saveConfig();
  }

  private async saveConfig(): Promise<void> {
    try {
      await this.ctx.setConfig({ search: { ...this.config } });
    } catch (error) {
      this.ctx.log('builtin-search: 搜索设置保存失败', error);
      this.ctx.toast('搜索设置保存失败', 'error');
    }
  }

  /* ---------------- 交互 ---------------- */

  private submitSearch(): void {
    const url = buildSearchUrl(this.refs.input.value, this.config);
    if (!url) {
      this.refs.input.focus();
      return;
    }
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
    if (event.key !== 'Escape') return;
    if (this.overlay.isOpen()) {
      this.overlay.hide();
      this.refs.engineButton.focus();
      return;
    }
    if (eventPathIncludes(event, this.refs.input)) {
      this.refs.input.value = '';
      return;
    }
    if (!editable && this.refs.input.value) this.refs.input.value = '';
  };

  private reportCurrentArea(): void {
    if (this.destroyed || !this.refs) return;
    const rect = this.refs.card.getBoundingClientRect();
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
