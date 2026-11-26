import type { NavData, NavItem, PluginContext, PluginManifest, PluginModule } from '@shared';
import { navEnvLabel, throttle } from '@shared';
import { createIconNode, el, ensurePositioned, injectStyles, makeButton, safeLocalStorage, svgIcon } from '../../_shared/dom';
import {
  buildNavCards, createNavItem, moveNavItem, navWriteErrorMessage, normalizeViewConfig,
  readEnvOverride, readonlyBannerText, removeNavItem, updateNavItem, validateItemDraft, viewCssVars, writeEnvOverride,
} from './model';
import type { NavCardModel, NavMode } from './model';
import { openSiteDialog, type SiteDialogValues } from './site-dialog';
import { NAV_STYLES } from './nav-style';

const manifest: PluginManifest = {
  id: 'builtin-nav', name: '导航', version: '1.0.0', description: '站点导航与默认、内网网址切换',
  identifiers: ['nav'], permissions: ['data.nav', 'data.settings'],
  workArea: { anchor: 'fullscreen' }, dynamicWorkArea: true,
  settings: { version: 1, sections: [{ id: 'view', title: '导航视图', description: '调整导航卡片的显示方式。', fields: [
    { key: 'view.showNames', type: 'boolean', label: '显示站点名称', default: true },
    { key: 'view.iconSize', type: 'range', label: '图标尺寸（px）', min: 24, max: 72, step: 2, default: 44 },
    { key: 'view.columns', type: 'select', label: '每行列数', default: '0', options: [
      { value: '0', label: '自适应' }, ...[2, 3, 4, 5, 6].map(n => ({ value: String(n), label: `${n} 列` })),
    ] },
    { key: 'view.showEnvTabs', type: 'boolean', label: '显示网址切换按钮', default: true },
  ] }] },
};

const MODES = { default: { label: '默认网址', icon: 'globe' }, lan: { label: '内网网址', icon: 'network' } } as const;

function siteValues(item: NavItem): SiteDialogValues {
  return { name: item.name, icon: item.icon, defaultUrl: item.urls.default ?? '', lanUrl: item.urls.lan ?? '', color: item.cardColor ?? '' };
}

const fieldLabels = { name: '站点名称', icon: '图标', defaultUrl: '默认地址', lanUrl: '内网地址', color: '卡片背景色' } satisfies Record<keyof SiteDialogValues, string>;

function mergeEdit(base: SiteDialogValues, draft: SiteDialogValues, latest: SiteDialogValues): SiteDialogValues | string {
  const merged = { ...latest };
  for (const key of Object.keys(fieldLabels) as (keyof SiteDialogValues)[]) {
    if (draft[key] === base[key]) continue;
    if (latest[key] !== base[key] && latest[key] !== draft[key]) return `「${fieldLabels[key]}」已被其他操作修改。请取消并重新打开站点，核对后再保存。`;
    merged[key] = draft[key];
  }
  return merged;
}

class NavPlugin {
  private readonly root = el('div', 'nav');
  private readonly main = el('div', 'nav-main');
  private readonly grid = el('div', 'nav-grid');
  private readonly banner = el('p', 'readonly-banner');
  private readonly toggle = makeButton('', 'mode-picker mode-toggle');
  private readonly add = makeButton('', 'empty-add');
  private readonly storage = safeLocalStorage();
  private override: NavMode | null;
  private unsub?: () => void;
  private observer?: ResizeObserver;
  private dialog?: ReturnType<typeof openSiteDialog>;
  private writeDenied = false;
  private destroyed = false;
  private readonly report = throttle(() => {
    const { x, y, width, height } = this.main.getBoundingClientRect();
    this.ctx.reportWorkArea({ x, y, width, height });
  }, 200);

  constructor(private readonly container: HTMLElement, private ctx: PluginContext) {
    const saved = readEnvOverride(this.storage);
    this.override = saved === 'default' || saved === 'lan' ? saved : null;
  }

  mount(): void {
    ensurePositioned(this.container);
    injectStyles(this.container, NAV_STYLES);
    this.add.append(svgIcon('plus'), el('span', '', '添加站点'));
    this.add.addEventListener('click', () => this.openEditor());
    this.main.append(this.banner, this.grid, this.add);
    const scroll = el('div', 'nav-scroll');
    scroll.append(this.main);
    this.toggle.addEventListener('click', () => {
      this.override = this.displayMode(this.ctx.data.nav.read()) === 'lan' ? 'default' : 'lan';
      writeEnvOverride(this.storage, this.override);
      this.render();
    });
    this.root.append(scroll, this.toggle);
    this.container.append(this.root);
    document.addEventListener('pointerdown', this.dismissOutside, true);
    this.root.addEventListener('keydown', this.onEscape);
    if (typeof ResizeObserver === 'function') {
      this.observer = new ResizeObserver(this.report);
      this.observer.observe(this.main);
    }
    window.addEventListener('resize', this.report);
    this.update(this.ctx);
    this.ctx.onCleanup(() => this.destroy());
  }

  update(ctx: PluginContext): void {
    if (this.destroyed) return;
    this.ctx = ctx;
    this.writeDenied = false;
    this.unsub?.();
    this.unsub = ctx.data.nav.onChange(() => this.render());
    this.render();
  }

  private readonly dismissOutside = (event: PointerEvent): void => {
    for (const menu of this.root.querySelectorAll<HTMLDetailsElement>('details[open]')) {
      if (!event.composedPath().includes(menu)) menu.open = false;
    }
  };
  private readonly onEscape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || this.dialog) return;
    const menu = this.root.querySelector<HTMLDetailsElement>('details[open]');
    if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); }
  };

  private get writable(): boolean { return !this.writeDenied && this.ctx.data.nav.canWrite(); }

  private displayMode(nav: NavData): NavMode {
    return this.override ?? (nav.activeEnv === 'lan' ? 'lan' : 'default');
  }

  private focusCard(id?: string, selector = '.card-options'): void {
    const slot = Array.from(this.grid.querySelectorAll<HTMLElement>('.site-slot')).find(node => node.dataset.siteId === id);
    const target = slot?.querySelector<HTMLElement>(selector) ?? slot?.querySelector<HTMLElement>('.site-card')
      ?? (!this.add.hidden ? this.add : this.grid.querySelector<HTMLElement>('.site-card'))
      ?? (!this.toggle.hidden ? this.toggle : null);
    target?.focus({ preventScroll: true });
  }

  private render(): void {
    if (this.destroyed) return;
    const nav = this.ctx.data.nav.read();
    const settings = this.ctx.data.settings;
    const view = normalizeViewConfig(settings.isEffective() ? settings.getOwn().data.view : undefined);
    this.root.classList.toggle('hide-names', !view.showNames);
    for (const [key, value] of Object.entries(viewCssVars(view))) this.root.style.setProperty(key, value);
    this.grid.style.setProperty('--columns', String(view.columns));
    this.grid.dataset.cols = String(view.columns);
    this.toggle.hidden = !view.showEnvTabs;
    const active = this.displayMode(nav);
    const mode = MODES[active];
    this.toggle.replaceChildren(svgIcon(mode.icon));
    this.toggle.title = `当前为${mode.label}，点击切换到${active === 'lan' ? MODES.default.label : MODES.lan.label}`;
    this.toggle.setAttribute('aria-label', this.toggle.title);
    const writable = this.writable;
    this.banner.hidden = writable;
    this.banner.textContent = writable ? '' : readonlyBannerText(this.ctx.data.nav.getWriteLockHolder());
    const cards = buildNavCards(nav, active);
    const root = this.root.getRootNode() as Document | ShadowRoot;
    const focused = root.activeElement;
    const focusedSite = focused?.closest<HTMLElement>('.site-slot')?.dataset.siteId;
    const restoreAdd = focused === this.add;
    this.grid.replaceChildren(...cards.map((card, index) => this.card(card, nav, writable, index)));
    this.grid.hidden = cards.length === 0;
    this.add.hidden = !writable;
    this.add.className = cards.length ? 'add-tile' : 'empty-add';
    if (cards.length) this.grid.append(this.add);
    else this.main.append(this.add);
    if (focusedSite) this.focusCard(focusedSite, focused?.matches('.site-card') ? '.site-card' : '.card-options');
    else if (restoreAdd) this.focusCard();
    this.report();
  }

  private card(card: NavCardModel, nav: NavData, writable: boolean, index: number): HTMLElement {
    const slot = el('div', 'site-slot');
    const open = makeButton('', 'site-card');
    slot.dataset.siteId = card.id;
    open.setAttribute('aria-label', card.name);
    open.classList.toggle('is-unavailable', !card.available);
    if (card.cardColor) open.style.setProperty('--card-color', card.cardColor);
    open.append(createIconNode(card.icon), el('span', 'site-name', card.name));
    if (card.fallbackEnv) open.title = `使用「${navEnvLabel(nav, card.fallbackEnv)}」的网址`;
    open.addEventListener('click', () => {
      if (card.available) window.open(card.url, '_blank', 'noopener,noreferrer');
      else this.ctx.toast('该站点没有可用网址', 'warn');
    });
    slot.append(open);
    if (!writable) return slot;
    const actions = el('details', 'site-actions');
    const trigger = el('summary', 'card-options');
    trigger.title = `${card.name}的操作`;
    trigger.setAttribute('aria-label', trigger.title);
    trigger.append(svgIcon('more'));
    const list = el('div', 'action-list');
    const edit = makeButton('编辑站点');
    edit.addEventListener('click', () => { actions.open = false; trigger.focus(); this.openEditor(card.id); });
    list.append(edit);
    for (const delta of [-1, 1] as const) {
      const move = makeButton(delta < 0 ? '前移' : '后移');
      move.disabled = index + delta < 0 || index + delta >= nav.items.length;
      move.addEventListener('click', async () => {
        actions.open = false;
        const error = await this.commit(moveNavItem(this.ctx.data.nav.read(), card.id, delta));
        if (error) this.ctx.toast(error, 'warn');
      });
      list.append(move);
    }
    actions.append(trigger, list);
    slot.append(actions);
    return slot;
  }

  private openEditor(id?: string): void {
    if (this.dialog || !this.writable) return;
    const nav = this.ctx.data.nav.read();
    const item = nav.items.find(entry => entry.id === id);
    if (id && !item) return;
    const initial = item && siteValues(item);
    this.dialog = openSiteDialog(this.root, {
      initial,
      onSave: async values => {
        const current = this.ctx.data.nav.read();
        if (initial) {
          const latest = current.items.find(entry => entry.id === id);
          if (!latest) return '此站点已被删除';
          const merged = mergeEdit(initial, values, siteValues(latest));
          if (typeof merged === 'string') return merged;
          values = merged;
        }
        const draft = { icon: values.icon, name: values.name, cardColor: values.color, urls: { default: values.defaultUrl, lan: values.lanUrl } };
        const errors = validateItemDraft(draft);
        if (errors.length) return errors.join('；');
        return this.commit(id ? updateNavItem(current, id, draft) : createNavItem(current, draft).nav);
      },
      onDelete: id ? () => this.commit(removeNavItem(this.ctx.data.nav.read(), id)) : undefined,
      onClose: () => {
        this.dialog = undefined;
        if (this.destroyed) return;
        this.focusCard(id);
      },
    });
  }

  private async commit(nav: NavData): Promise<string | undefined> {
    if (this.destroyed || !this.writable) return '当前没有导航写入权限';
    try {
      const result = await this.ctx.data.nav.write(nav);
      if (result.ok) { this.render(); return; }
      if (result.reason === 'no-write-lock') { this.writeDenied = true; this.render(); }
      return navWriteErrorMessage(result, this.ctx.data.nav.getWriteLockHolder());
    } catch (error) {
      this.ctx.log('builtin-nav: 导航写入异常', error);
      return '导航保存失败：无法连接服务端';
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.dialog?.close();
    this.unsub?.();
    this.observer?.disconnect();
    document.removeEventListener('pointerdown', this.dismissOutside, true);
    window.removeEventListener('resize', this.report);
    this.report.cancel();
    this.root.remove();
  }
}

let instance: NavPlugin | null = null;
const plugin: PluginModule = {
  manifest,
  mount(container, ctx) { instance = new NavPlugin(container, ctx); instance.mount(); },
  update(ctx) { instance?.update(ctx); },
  unmount() { instance?.destroy(); instance = null; },
};
export default plugin;
