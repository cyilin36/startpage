/**
 * 背景插件：全屏背景层与小型背景设置浮层。
 *
 * 只从 `@shared` 与 plugins 内相对路径导入；样式注入自己的 Shadow Root。
 * 背景铺满但指针穿透，只有设置按钮与浮层接收指针事件。
 */
import type { PluginContext, PluginManifest, PluginModule } from '@shared';
import {
  applyInlineStyle,
  bindOverlayDismiss,
  createOverlay,
  el,
  ensurePositioned,
  injectStyles,
  makeButton,
  svgIcon,
} from '../../_shared/dom';
import type { Overlay } from '../../_shared/dom';
import {
  asRecord,
  backgroundCss,
  createDefaultBackgroundConfig,
  normalizeBackgroundConfig,
} from './model';
import type { BackgroundConfig, BackgroundType } from './model';

const manifest: PluginManifest = {
  id: 'builtin-background',
  name: '背景',
  version: '1.0.0',
  description: '基础背景：跟随主题、渐变、纯色或图片',
  identifiers: ['background'],
  workArea: { anchor: 'fullscreen' },
  dynamicWorkArea: false,
  settings: {
    version: 1,
    sections: [
      {
        id: 'appearance',
        title: '背景外观',
        description: '设置背景的呈现方式与配色。',
        fields: [
          {
            key: 'background.type',
            type: 'select',
            label: '背景类型',
            options: [
              { value: 'theme', label: '跟随主题' },
              { value: 'gradient', label: '渐变' },
              { value: 'solid', label: '纯色' },
              { value: 'image', label: '图片' },
            ],
            default: 'theme',
          },
          { key: 'background.color', type: 'color', label: '纯色颜色', default: '#0f172a' },
          {
            key: 'background.gradientFrom',
            type: 'color',
            label: '渐变起始色',
            default: '#0f172a',
          },
          {
            key: 'background.gradientTo',
            type: 'color',
            label: '渐变结束色',
            default: '#1e293b',
          },
          {
            key: 'background.gradientAngle',
            type: 'number',
            label: '渐变角度（deg）',
            min: 0,
            max: 360,
            step: 1,
            default: 135,
          },
          {
            key: 'background.imageUrl',
            type: 'text',
            label: '图片地址',
            description: '仅支持 http(s) 地址。',
            placeholder: 'https://example.com/bg.jpg',
            default: '',
          },
          {
            key: 'imageFile',
            type: 'file',
            label: '上传背景图片',
            description: '从本机选择图片，随设置数据保存并一并导出、导入。',
            accept: 'image/*',
          },
          {
            key: 'background.blur',
            type: 'number',
            label: '图片模糊（px）',
            min: 0,
            max: 40,
            step: 1,
            default: 12,
          },
          {
            key: 'background.overlay',
            type: 'range',
            label: '遮罩不透明度',
            min: 0,
            max: 1,
            step: 0.05,
            default: 0.35,
          },
        ],
      },
    ],
  },
};

const BACKGROUND_TYPE_LABELS: ReadonlyArray<readonly [BackgroundType, string]> = [
  ['theme', '跟随主题'],
  ['gradient', '渐变'],
  ['solid', '纯色'],
  ['image', '图片'],
];

const STYLES = `
.bg-root {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  color: var(--sp-fg, #f8fafc);
  font-family: var(--sp-font, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans SC', 'PingFang SC', sans-serif);
  -webkit-font-smoothing: antialiased;
}
.bg-root * { box-sizing: border-box; }
.bg-layer {
  position: absolute;
  inset: 0;
  z-index: 0;
  background-color: var(--sp-bg, #0f172a);
  will-change: filter;
}
.bg-overlay {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
}
.bg-tools {
  position: absolute;
  left: 18px;
  bottom: 18px;
  z-index: 5;
  display: flex;
  gap: 8px;
  pointer-events: none;
}
.tool-btn {
  pointer-events: auto;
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
.bg-panel {
  position: fixed;
  inset: auto;
  left: 18px;
  bottom: 66px;
  z-index: 20;
  pointer-events: auto;
  margin: 0;
  padding: 0;
  width: min(320px, calc(100vw - 36px));
  max-height: min(70vh, 520px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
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
  gap: 12px;
  padding: 14px 16px 18px;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
}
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
.range-row { display: flex; align-items: center; gap: 8px; }
.range-row input[type="range"] { flex: 1; accent-color: var(--sp-accent, #60a5fa); }
.range-value { flex: 0 0 46px; text-align: right; font-size: 11px; color: var(--sp-fg-muted, rgba(203, 213, 225, 0.8)); }
.field-hint { font-size: 11px; line-height: 1.5; color: var(--sp-fg-muted, rgba(148, 163, 184, 0.75)); }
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
}
.btn:hover:not(:disabled) { background: var(--sp-bg-elevated, rgba(255, 255, 255, 0.14)); }
.hidden { display: none !important; }
[hidden] { display: none !important; }
@media (max-width: 560px) {
  .bg-tools { left: 12px; bottom: 12px; }
  .bg-panel { left: 12px; bottom: 60px; }
  .tool-btn { padding: 0 11px; }
  .tool-btn .tool-label { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .tool-btn { transition: none; }
}
`;

type SettingKey =
  | 'type'
  | 'gradientFrom'
  | 'gradientTo'
  | 'gradientAngle'
  | 'color'
  | 'imageUrl'
  | 'blur'
  | 'overlay';

interface BackgroundRefs {
  root: HTMLDivElement;
  layer: HTMLDivElement;
  overlay: HTMLDivElement;
  button: HTMLButtonElement;
  panel: HTMLDivElement;
  panelBody: HTMLDivElement;
}

class BackgroundPlugin {
  private readonly container: HTMLElement;
  private ctx: PluginContext;
  private config: BackgroundConfig = createDefaultBackgroundConfig();
  private refs!: BackgroundRefs;
  private overlay!: Overlay;
  private dismissOverlay: (() => void) | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingConfig: BackgroundConfig | null = null;
  private rangeFormatters = new Map<string, (value: number) => string>();
  private destroyed = false;

  constructor(container: HTMLElement, ctx: PluginContext) {
    this.container = container;
    this.ctx = ctx;
  }

  mount(): void {
    this.injectStyles();
    ensurePositioned(this.container);
    this.buildDom();
    this.config = this.readConfig(this.ctx);
    this.applyConfig();
    this.bindEvents();
    this.ctx.onCleanup(() => this.destroy());
  }

  update(ctx: PluginContext): void {
    if (this.destroyed) return;
    this.ctx = ctx;
    this.config = this.readConfig(ctx);
    this.applyConfig();
    this.syncSettingsValues();
  }

  /**
   * 从插件配置读取背景。上传图片存放在顶层 `imageFile`，
   * 与 `background` 分开保存，避免其它设置写回时重复传输文件内容。
   */
  private readConfig(ctx: PluginContext): BackgroundConfig {
    const background = asRecord(ctx.config.background);
    return normalizeBackgroundConfig({ ...background, image: ctx.config.imageFile });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.pendingConfig = null;
    this.dismissOverlay?.();
    this.dismissOverlay = null;
    this.overlay?.dispose();
    this.refs?.root.remove();
  }

  /* ---------------- 初始化 ---------------- */

  private injectStyles(): void {
    injectStyles(this.container, STYLES);
  }

  private buildDom(): void {
    const root = el('div', 'bg-root');
    const layer = el('div', 'bg-layer');
    const overlayLayer = el('div', 'bg-overlay');

    const tools = el('div', 'bg-tools');
    const button = makeButton('', 'tool-btn', '背景设置');
    button.setAttribute('aria-label', '背景设置');
    button.setAttribute('aria-expanded', 'false');
    button.append(svgIcon('background'), el('span', 'tool-label', '背景'));
    tools.append(button);

    const panel = el('div', 'bg-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '背景设置');
    const head = el('div', 'panel-head');
    head.append(el('span', 'panel-title', '背景设置'));
    const close = makeButton('', 'panel-close', '关闭');
    close.setAttribute('aria-label', '关闭背景设置');
    close.append(svgIcon('close'));
    head.append(close);
    const body = el('div', 'panel-body');
    panel.append(head, body);

    root.append(layer, overlayLayer, tools, panel);
    this.container.append(root);

    this.refs = { root, layer, overlay: overlayLayer, button, panel, panelBody: body };

    this.buildSettings(body);
    this.overlay = createOverlay(panel, {
      onToggle: (open) => {
        button.classList.toggle('is-active', open);
        button.setAttribute('aria-expanded', String(open));
      },
    });
  }

  private bindEvents(): void {
    const { button, panel } = this.refs;
    button.addEventListener('click', () => this.overlay.toggle());
    panel.querySelector<HTMLButtonElement>('.panel-close')?.addEventListener('click', () => {
      this.overlay.hide();
    });
    this.dismissOverlay = bindOverlayDismiss(this.overlay, { trigger: button });
  }

  /* ---------------- 设置项 ---------------- */

  private buildSettings(body: HTMLElement): void {
    const select = el('select', 'field-input');
    select.dataset.setting = 'type';
    for (const [value, label] of BACKGROUND_TYPE_LABELS) {
      const option = el('option', '', label);
      option.value = value;
      select.append(option);
    }
    select.addEventListener('change', () => this.applyChange('type', select.value, true));
    body.append(this.wrapField('背景类型', select));

    body.append(
      this.textSetting('渐变起始色', 'gradientFrom', '#0f172a'),
      this.textSetting('渐变结束色', 'gradientTo', '#1e293b'),
      this.rangeSetting('渐变角度', 'gradientAngle', 0, 360, 1, (value) => `${Math.round(value)}°`),
      this.textSetting('纯色背景', 'color', '#0f172a'),
      this.textSetting('图片地址', 'imageUrl', 'https://…（仅 http/https）'),
      this.rangeSetting('图片模糊', 'blur', 0, 40, 1, (value) => `${Math.round(value)}px`),
      this.rangeSetting('遮罩浓度', 'overlay', 0, 100, 1, (value) => `${Math.round(value)}%`),
    );

    this.buildImageStatus(body);

    const reset = makeButton('恢复默认背景', 'btn');
    reset.addEventListener('click', () => void this.resetConfig());
    body.append(reset);
  }

  /** 上传图片状态与移除入口；上传本身在系统设置页的「插件设置」中完成。 */
  private buildImageStatus(body: HTMLElement): void {
    const status = el('p', 'field-hint');
    status.dataset.imageStatus = '1';
    const remove = makeButton('移除上传图片', 'btn');
    remove.addEventListener('click', () => void this.removeUploadedImage());
    body.append(status, remove);
  }

  private async removeUploadedImage(): Promise<void> {
    this.config = normalizeBackgroundConfig({ ...this.config, image: null });
    this.applyConfig();
    try {
      await this.ctx.setConfig({ imageFile: null });
      this.ctx.toast('已移除上传图片', 'info');
    } catch (error) {
      this.ctx.log('builtin-background: 移除上传图片失败', error);
      this.ctx.toast('移除上传图片失败', 'error');
    }
  }

  private wrapField(labelText: string, control: HTMLElement, hint = ''): HTMLLabelElement {
    const field = el('label', 'field');
    field.append(el('span', 'field-label', labelText), control);
    if (hint) field.append(el('span', 'field-hint', hint));
    return field;
  }

  private textSetting(
    labelText: string,
    key: SettingKey,
    placeholder = '',
  ): HTMLLabelElement {
    const input = el('input', 'field-input');
    input.type = 'text';
    input.dataset.setting = key;
    if (placeholder) input.placeholder = placeholder;
    input.addEventListener('change', () => this.applyChange(key, input.value, true));
    return this.wrapField(labelText, input);
  }

  private rangeSetting(
    labelText: string,
    key: SettingKey,
    min: number,
    max: number,
    step: number,
    format: (value: number) => string,
  ): HTMLLabelElement {
    const input = el('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.dataset.setting = key;
    const display = el('span', 'range-value');
    display.dataset.settingDisplay = key;
    const updateDisplay = (): void => {
      display.textContent = format(Number(input.value));
    };
    this.rangeFormatters.set(key, format);
    updateDisplay();
    input.addEventListener('input', () => {
      updateDisplay();
      this.applyChange(key, Number(input.value), false);
    });
    input.addEventListener('change', () => {
      this.applyChange(key, Number(input.value), true);
    });
    const row = el('div', 'range-row');
    row.append(input, display);
    return this.wrapField(labelText, row);
  }

  /** 当前配置值；用于初始化与外部更新后同步控件。 */
  private settingValue(key: string): string | number {
    const config = this.config;
    switch (key) {
      case 'type':
        return config.type;
      case 'gradientFrom':
        return config.gradientFrom;
      case 'gradientTo':
        return config.gradientTo;
      case 'gradientAngle':
        return config.gradientAngle;
      case 'color':
        return config.color;
      case 'imageUrl':
        return config.imageUrl;
      case 'blur':
        return config.blur;
      case 'overlay':
        return Math.round(config.overlay * 100);
      default:
        return '';
    }
  }

  private syncSettingsValues(): void {
    if (!this.refs) return;
    const controls = this.refs.panelBody.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      '[data-setting]',
    );
    for (const control of controls) {
      const key = control.dataset.setting;
      if (!key || document.activeElement === control) continue;
      const value = this.settingValue(key);
      control.value = String(value);
      if (control instanceof HTMLInputElement && control.type === 'range') {
        const display = this.refs.panelBody.querySelector<HTMLElement>(
          `[data-setting-display="${key}"]`,
        );
        if (display) display.textContent = this.rangeFormatters.get(key)?.(Number(value)) ?? '';
      }
    }
  }

  /* ---------------- 配置应用与持久化 ---------------- */

  private applyConfig(): void {
    if (!this.refs) return;
    const styles = backgroundCss(this.config);
    applyInlineStyle(this.refs.layer, styles.layer);
    applyInlineStyle(this.refs.overlay, styles.overlay);
    this.syncSettingsValues();
    const status = this.refs.panelBody.querySelector<HTMLElement>('[data-image-status]');
    if (status) {
      status.textContent = this.config.image
        ? `已上传：${this.config.image.name}`
        : '未上传图片';
    }
  }

  private applyChange(key: SettingKey, rawValue: string | number, immediate: boolean): void {
    const patch: Partial<BackgroundConfig> = {};
    switch (key) {
      case 'type':
        patch.type = String(rawValue) as BackgroundType;
        break;
      case 'gradientFrom':
        patch.gradientFrom = String(rawValue);
        break;
      case 'gradientTo':
        patch.gradientTo = String(rawValue);
        break;
      case 'gradientAngle':
        patch.gradientAngle = Number(rawValue);
        break;
      case 'color':
        patch.color = String(rawValue);
        break;
      case 'imageUrl':
        patch.imageUrl = String(rawValue);
        break;
      case 'blur':
        patch.blur = Number(rawValue);
        break;
      case 'overlay':
        patch.overlay = Number(rawValue) / 100;
        break;
    }

    const next = normalizeBackgroundConfig({ ...this.config, ...patch });
    this.config = next;
    this.applyConfig();

    if (key === 'imageUrl' && String(rawValue).trim() && !next.imageUrl) {
      this.ctx.toast('图片地址需为 http(s) 地址，已忽略', 'warn');
    }
    this.queueSave(immediate);
  }

  private queueSave(immediate: boolean): void {
    this.pendingConfig = { ...this.config };
    if (immediate) {
      void this.flushSave();
      return;
    }
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flushSave();
    }, 250);
  }

  private async flushSave(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const next = this.pendingConfig;
    this.pendingConfig = null;
    if (!next) return;
    try {
      // 上传图片单独存放在 imageFile，写回背景设置时排除，避免重复传输文件内容。
      const { image: _image, ...background } = next;
      await this.ctx.setConfig({ background });
    } catch (error) {
      this.ctx.log('builtin-background: 背景设置保存失败', error);
      this.ctx.toast('背景设置保存失败', 'error');
    }
  }

  private async resetConfig(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.pendingConfig = null;
    this.config = createDefaultBackgroundConfig();
    this.applyConfig();
    try {
      const { image: _image, ...background } = this.config;
      await this.ctx.setConfig({ background, imageFile: null });
      this.ctx.toast('已恢复默认背景', 'info');
    } catch (error) {
      this.ctx.log('builtin-background: 恢复默认背景失败', error);
      this.ctx.toast('恢复默认背景失败', 'error');
    }
  }
}

/* ------------------------------------------------------------------ */
/* 模块导出                                                            */
/* ------------------------------------------------------------------ */

let instance: BackgroundPlugin | null = null;

const plugin: PluginModule = {
  manifest,
  mount(container, ctx) {
    instance = new BackgroundPlugin(container, ctx);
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

