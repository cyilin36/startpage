/** 背景层只负责显示；全部选项由系统的插件设置页管理。 */
import type { PluginContext, PluginManifest, PluginModule } from '@shared';
import { applyInlineStyle, el, ensurePositioned, injectStyles } from '../../_shared/dom';
import { createTabAppearance } from './tab-appearance';
import { asRecord, backgroundCss, createDefaultBackgroundConfig, normalizeBackgroundConfig } from './model';

const defaults = createDefaultBackgroundConfig();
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
        id: 'appearance', title: '背景外观',
        fields: [{
          key: 'background.type', type: 'select', label: '背景类型', default: defaults.type,
          options: [
            { value: 'theme', label: '跟随主题' }, { value: 'gradient', label: '渐变' },
            { value: 'solid', label: '纯色' }, { value: 'image', label: '图片' },
          ],
        }],
      },
      {
        id: 'palette', title: '配色', fields: [
          { key: 'background.color', type: 'color', label: '纯色背景', default: defaults.color },
          { key: 'background.gradientFrom', type: 'color', label: '渐变起始色', default: defaults.gradientFrom },
          { key: 'background.gradientTo', type: 'color', label: '渐变结束色', default: defaults.gradientTo },
          { key: 'background.gradientAngle', type: 'range', label: '渐变角度（°）', min: 0, max: 360, step: 1, default: defaults.gradientAngle },
        ],
      },
      {
        id: 'image', title: '背景图片', description: '图片模式优先使用上传的图片；移除后使用图片地址。', layout: 'vertical', fields: [
          { key: 'imageFile', type: 'file', label: '上传图片', accept: 'image/*' },
          { key: 'background.imageUrl', type: 'text', label: '图片地址', placeholder: 'https://example.com/bg.jpg', default: '' },
        ],
      },
      {
        id: 'tab', title: '浏览器标签页', fields: [
          { key: 'tabTitle', type: 'text', label: '标签页名称', placeholder: '起始页', default: '' },
          { key: 'faviconFile', type: 'file', label: '网站图标', accept: 'image/*', description: '支持 SVG、PNG 等图片。' },
        ],
      },
      {
        id: 'effects', title: '背景效果', fields: [
          { key: 'background.overlay', type: 'range', label: '遮罩不透明度', min: 0, max: 1, step: 0.01, default: defaults.overlay },
          { key: 'background.blur', type: 'range', label: '背景模糊（px）', min: 0, max: 40, step: 1, default: defaults.blur },
        ],
      },
    ],
  },
};

const STYLES = `
.bg-root, .bg-layer, .bg-overlay { position: absolute; inset: 0; pointer-events: none; }
.bg-root { overflow: hidden; background: var(--sp-bg, #17181c); }
.bg-root[data-mode="image"] { background-color: var(--sp-wallpaper-fallback, #363636); }
`;

let view: { root: HTMLElement; layer: HTMLElement; overlay: HTMLElement; tab: ReturnType<typeof createTabAppearance> } | null = null;
function render(ctx: PluginContext): void {
  if (!view) return;
  view.tab.update(ctx.config.tabTitle, ctx.config.faviconFile);
  const config = normalizeBackgroundConfig({ ...asRecord(ctx.config.background), image: ctx.config.imageFile });
  const { layer, overlay, mode } = backgroundCss(config);
  view.root.dataset.mode = mode;
  applyInlineStyle(view.layer, layer);
  applyInlineStyle(view.overlay, overlay);
}

const plugin: PluginModule = {
  manifest,
  mount(container, ctx) {
    ensurePositioned(container);
    injectStyles(container, STYLES);
    // 复用文档首次绘制的图层；插件仍独立支持纯静态部署。
    const initial = container.ownerDocument.getElementById('sp-initial-wallpaper');
    const root = initial ?? el('div');
    root.removeAttribute('id');
    root.className = 'bg-root';
    root.setAttribute('aria-hidden', 'true');
    const layer = initial?.querySelector<HTMLElement>('.bg-layer') ?? el('div', 'bg-layer');
    const overlay = initial?.querySelector<HTMLElement>('.bg-overlay') ?? el('div', 'bg-overlay');
    root.append(layer, overlay);
    container.append(root);
    view = { root, layer, overlay, tab: createTabAppearance(container.ownerDocument) };
    render(ctx);
  },
  update: render,
  unmount() {
    view?.tab.dispose();
    view?.root.remove();
    view = null;
  },
};
export default plugin;
