import type { NavData, NavGroup, NavItem, PluginContext, PluginManifest, PluginModule } from '@shared';
import { navEnvLabel, throttle, UNGROUPED_ID } from '@shared';
import { createIconNode, el, ensurePositioned, injectStyles, makeButton, safeLocalStorage, svgIcon } from '../../_shared/dom';
import { NAV_SEARCH_QUERY, REQUEST_NAV_SEARCH_QUERY } from '../../_shared/nav-search';
import { buildNavCards, createNavItem, navWriteErrorMessage, normalizeViewConfig, readEnvOverride, readonlyBannerText, removeNavItem, updateNavItem, validateItemDraft, viewCssVars, writeEnvOverride } from './model';
import type { NavCardModel, NavMode } from './model';
import { addGroup, deleteGroup, groupList, moveGroup, moveSite, renameGroup, siteGroup } from './groups';
import { openSiteDialog, type SiteDialogValues } from './site-dialog';
import { openGroupDialog, openGroupRemovalDialog } from './group-dialog';
import { bindNavDrag, type NavDrop } from './nav-drag';
import { NAV_STYLES } from './nav-style';
import { navSettings } from './view-settings';

const manifest: PluginManifest = {
  id: 'builtin-nav', name: '导航', version: '1.0.0', description: '分组站点导航与默认、内网网址切换',
  identifiers: ['nav'], permissions: ['data.nav', 'data.settings'],
  workArea: { anchor: 'fullscreen' }, dynamicWorkArea: true, settings: navSettings,
};
const MODES = { default: { label: '默认网址', icon: 'globe' }, lan: { label: '内网网址', icon: 'network' } } as const;

function siteValues(item: NavItem): SiteDialogValues {
  return { name: item.name, icon: item.icon, defaultUrl: item.urls.default ?? '', lanUrl: item.urls.lan ?? '', color: item.cardColor ?? '', openMode: item.openMode ?? 'inherit' };
}
const fieldLabels = { name: '站点名称', icon: '图标', defaultUrl: '默认地址', lanUrl: '内网地址', color: '卡片背景色', openMode: '打开方式' } satisfies Record<keyof SiteDialogValues, string>;
function mergeEdit(base: SiteDialogValues, draft: SiteDialogValues, latest: SiteDialogValues): SiteDialogValues | string {
  const merged = { ...latest };
  for (const key of Object.keys(fieldLabels) as (keyof SiteDialogValues)[]) {
    if (draft[key] === base[key]) continue;
    if (latest[key] !== base[key] && latest[key] !== draft[key]) return `「${fieldLabels[key]}」已被其他操作修改。请取消并重新打开站点，核对后再保存。`;
    Object.assign(merged, { [key]: draft[key] });
  }
  return merged;
}

function iconButton(label: string, icon: Parameters<typeof svgIcon>[0], css: string): HTMLButtonElement {
  const button = makeButton('', css, label);
  button.setAttribute('aria-label', label);
  button.append(svgIcon(icon));
  return button;
}

class NavPlugin {
  private readonly root = el('div', 'nav');
  private readonly main = el('div', 'nav-main');
  private readonly groups = el('div', 'nav-groups');
  private readonly noMatches = el('p', 'readonly-banner', '未找到匹配的导航站点');
  private readonly searchText = new Map<string, string>();
  private query = '';
  private readonly banner = el('p', 'readonly-banner');
  private readonly toggle = makeButton('', 'nav-fab mode-picker mode-toggle');
  private readonly editToggle = makeButton('', 'nav-fab edit-toggle');
  private readonly storage = safeLocalStorage();
  private override: NavMode | null;
  private unsub?: () => void;
  private unbindDrag?: () => void;
  private observer?: ResizeObserver;
  private dialog?: { close(): void };
  private editing = false;
  private saving = false;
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
    this.noMatches.setAttribute('role', 'status');
    this.noMatches.hidden = true;
    this.main.append(this.banner, this.groups, this.noMatches);
    const scroll = el('div', 'nav-scroll');
    scroll.append(this.main);
    this.toggle.addEventListener('click', () => {
      this.override = this.displayMode(this.ctx.data.nav.read()) === 'lan' ? 'default' : 'lan';
      writeEnvOverride(this.storage, this.override);
      this.render();
    });
    this.editToggle.onclick = () => this.toggleEdit();
    this.root.append(this.editToggle, scroll, this.toggle);
    this.container.append(this.root);
    this.unbindDrag = bindNavDrag(this.root, () => this.canReorder, move => { void this.drop(move); });
    this.root.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.defaultPrevented && !this.dialog && this.editing && !this.saving) this.toggleEdit();
    });
    if (typeof ResizeObserver === 'function') {
      this.observer = new ResizeObserver(this.report);
      this.observer.observe(this.main);
    }
    window.addEventListener('resize', this.report);
    this.update(this.ctx);
    this.ctx.bus.on(NAV_SEARCH_QUERY, value => {
      if (typeof value !== 'string') return;
      const query = value.trim().toLowerCase();
      if (query === this.query) return;
      this.query = query;
      this.filterSites();
    });
    this.ctx.bus.emit(REQUEST_NAV_SEARCH_QUERY);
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
  private get writable(): boolean { return !this.writeDenied && this.ctx.data.nav.canWrite(); }
  private get canEdit(): boolean { return !this.destroyed && this.editing && this.writable; }
  private get canReorder(): boolean { return this.canEdit && !this.query && !this.saving && !this.dialog; }
  private displayMode(nav: NavData): NavMode {
    return this.override ?? (nav.activeEnv === 'lan' ? 'lan' : 'default');
  }
  private toggleEdit(): void {
    if (!this.writable || this.dialog || this.saving) return;
    this.editing = !this.editing;
    this.render();
    this.editToggle.focus({ preventScroll: true });
  }
  private focus(key?: string): void {
    const target = key && Array.from(this.groups.querySelectorAll<HTMLElement>('[data-focus]')).find(node => node.dataset.focus === key);
    (target && !target.closest('[hidden]') ? target : this.editToggle).focus({ preventScroll: true });
  }

  private render(): void {
    if (this.destroyed) return;
    const nav = this.ctx.data.nav.read();
    const settings = this.ctx.data.settings;
    const view = normalizeViewConfig(settings.isEffective() ? settings.getOwn().data.view : undefined);
    this.root.classList.toggle('hide-names', !view.showNames);
    for (const [key, value] of Object.entries(viewCssVars(view))) this.root.style.setProperty(key, value);
    this.root.style.setProperty('--columns', String(view.columns));
    this.toggle.hidden = !view.showEnvTabs;
    const active = this.displayMode(nav);
    this.toggle.replaceChildren(svgIcon(MODES[active].icon));
    this.toggle.title = `当前为${MODES[active].label}，点击切换到${active === 'lan' ? MODES.default.label : MODES.lan.label}`;
    this.toggle.setAttribute('aria-label', this.toggle.title);
    if (!this.writable) this.editing = false;
    this.root.classList.toggle('is-editing', this.editing);
    this.editToggle.hidden = !this.writable;
    this.editToggle.title = this.editing ? '完成编辑' : '编辑导航';
    this.editToggle.setAttribute('aria-label', this.editToggle.title);
    this.editToggle.setAttribute('aria-pressed', String(this.editing));
    this.editToggle.replaceChildren(svgIcon(this.editing ? 'check' : 'edit'));
    this.banner.hidden = this.writable;
    this.banner.textContent = this.writable ? '' : readonlyBannerText(this.ctx.data.nav.getWriteLockHolder());
    const focused = (this.root.getRootNode() as Document | ShadowRoot).activeElement as HTMLElement | null;
    const key = focused?.dataset.focus;
    const list = groupList(nav);
    const byGroup = new Map(list.map(group => [group.id, [] as NavCardModel[]]));
    const cards = buildNavCards(nav, active, view.openMode);
    this.searchText.clear();
    nav.items.forEach((item, i) => {
      const groupId = byGroup.has(item.groupId ?? '') ? item.groupId! : UNGROUPED_ID;
      byGroup.get(groupId)?.push(cards[i]);
      this.searchText.set(item.id, [item.name, ...Object.values(item.urls)].join('\n').toLowerCase());
    });
    this.groups.replaceChildren(...list.map((group, i) => this.group(group, i, list, byGroup.get(group.id)!, view.columns, nav)));
    if (this.editing) {
      const add = makeButton('', 'add-group');
      add.append(svgIcon('plus'), el('span', '', '新增分组'));
      add.dataset.focus = 'add-group';
      add.onclick = () => this.editGroup();
      this.groups.append(add);
    }
    this.filterSites();
    if (key && !this.dialog) this.focus(key);
    this.report();
  }

  private filterSites(): void {
    const query = this.query;
    this.root.classList.toggle('is-filtering', !!query);
    let any = false;
    for (const group of this.groups.querySelectorAll<HTMLElement>('.nav-group')) {
      const groupMatches = !query || group.getAttribute('aria-label')!.toLowerCase().includes(query);
      let matched = false;
      for (const site of group.querySelectorAll<HTMLElement>('.site-slot')) {
        const visible = groupMatches || !!this.searchText.get(site.dataset.siteId!)?.includes(query);
        site.hidden = !visible;
        matched ||= visible;
      }
      group.hidden = !!query && !matched;
      any ||= matched;
    }
    this.noMatches.hidden = !query || any;
  }

  private group(group: NavGroup, index: number, list: NavGroup[], cards: NavCardModel[], columns: number, nav: NavData): HTMLElement {
    const section = el('section', 'nav-group');
    section.dataset.groupId = group.id;
    section.setAttribute('aria-label', group.name);
    const header = el('div', 'group-header');
    header.draggable = this.editing;
    if (this.editing) {
      const handle = this.handle(`拖动分组「${group.name}」；上下方向键调整顺序`, 'group-drag', `group-drag:${group.id}`);
      handle.onkeydown = event => {
        if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const d = event.key === 'ArrowUp' ? -1 : 1;
        if (list[index + d]) void this.drop({ kind:'group', id:group.id, beforeId:list[d < 0 ? index - 1 : index + 2]?.id ?? null });
      };
      header.append(handle);
    }
    header.append(el('h2', 'group-title', group.name));
    const tools = el('div', 'group-tools');
    if (this.editing) {
      const manage = iconButton(`编辑分组「${group.name}」`, 'edit', 'group-action');
      manage.dataset.focus = `manage:${group.id}`;
      manage.onclick = () => this.editGroup(group);
      const remove = iconButton(`删除分组「${group.name}」`, 'trash', 'group-action');
      remove.dataset.focus = `delete:${group.id}`;
      if (group.id === UNGROUPED_ID) remove.title = '直接删除「未分组」及其中的所有站点';
      remove.onclick = () => this.requestGroupRemoval(group);
      tools.append(manage, remove);
    }
    header.append(tools);
    const grid = el('div', 'nav-grid');
    grid.dataset.cols = String(columns);
    for (const [i, card] of cards.entries()) {
      const slot = el('div', 'site-slot');
      slot.dataset.siteId = card.id;
      slot.draggable = this.editing;
      const open = makeButton('', 'site-card');
      open.dataset.focus = `site:${card.id}`;
      open.setAttribute('aria-label', this.editing ? `编辑站点「${card.name}」` : card.name);
      open.classList.toggle('is-unavailable', !card.available);
      if (card.cardColor) open.style.setProperty('--card-color', card.cardColor);
      const copy = el('span', 'site-copy');
      copy.append(el('span', 'site-name', card.name), el('span', 'site-url', card.defaultUrl || '未设置默认地址'));
      open.append(createIconNode(card.icon), copy);
      open.title = this.editing ? `编辑${card.name}` : card.fallbackEnv ? `使用「${navEnvLabel(nav, card.fallbackEnv)}」的网址：${card.url}` : card.url;
      open.onclick = () => {
        if (this.editing) return this.openEditor(group.id, card.id);
        if (!card.available) return this.ctx.toast('该站点没有可用网址', 'warn');
        if (card.openMode === 'new-tab') window.open(card.url, '_blank', 'noopener,noreferrer');
        else window.location.assign(card.url);
      };
      slot.append(open);
      if (this.editing) {
        const drag = this.handle(`拖动站点「${card.name}」；左右键排序，上下键移动到其他分组`, 'site-drag', `site-drag:${card.id}`);
        drag.onkeydown = event => {
          if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) return;
          event.preventDefault();
          const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown';
          const delta = event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1;
          if (vertical ? !list[index + delta] : !cards[i + delta]) return;
          void this.drop({ kind:'site', id:card.id, groupId:vertical ? list[index + delta].id : group.id, beforeId:vertical ? null : cards[delta < 0 ? i-1 : i+2]?.id ?? null });
        };
        slot.append(drag);
      }
      grid.append(slot);
    }
    if (this.editing) {
      const add = makeButton('', 'add-tile');
      add.append(svgIcon('plus'), el('span', '', '添加站点'));
      add.setAttribute('aria-label', `在「${group.name}」添加站点`);
      add.dataset.focus = `add:${group.id}`;
      add.onclick = () => this.openEditor(group.id);
      grid.append(add);
    }
    section.append(header, grid);
    return section;
  }

  private handle(label: string, css: string, key: string): HTMLButtonElement {
    const button = iconButton(label, 'grip', css);
    button.dataset.focus = key;
    return button;
  }
  private async drop(move: NavDrop): Promise<void> {
    if (!this.canReorder) return;
    const nav = this.ctx.data.nav.read();
    const next = move.kind === 'group' ? moveGroup(nav, move.id, move.beforeId) : moveSite(nav, move.id, move.groupId, move.beforeId);
    if (next === nav) return;
    const error = await this.commit(next);
    if (error) this.ctx.toast(error, 'warn');
  }
  private requestGroupRemoval(group: NavGroup): void {
    if (!this.canEdit || this.saving || this.dialog) return;
    const initial = this.ctx.data.nav.read();
    if (groupList(initial).find(g => g.id === group.id)?.name !== group.name) {
      this.ctx.toast('此分组已变更，请重新打开。', 'warn');
      return;
    }
    if (group.id === UNGROUPED_ID) {
      if (this.query && this.groups.querySelector(`[data-group-id="${UNGROUPED_ID}"] .site-slot[hidden]`)) {
        this.ctx.toast('「未分组」中还有未显示的站点，请清空搜索后再删除分组。', 'warn');
        return;
      }
      void this.commit(deleteGroup(initial, group.id, 'delete')).then(error => { if (error) this.ctx.toast(error, 'warn'); });
      return;
    }
    const memberIds = (nav: NavData) => nav.items.filter(item => siteGroup(nav, item) === group.id).map(item => item.id);
    const expected = new Set(memberIds(initial));
    this.dialog = openGroupRemovalDialog(this.root, {
      name: group.name, count: expected.size,
      onRemove: async mode => {
        const nav = this.ctx.data.nav.read();
        const ids = memberIds(nav);
        if (groupList(nav).find(g => g.id === group.id)?.name !== group.name ||
            ids.length !== expected.size || ids.some(id => !expected.has(id))) return '分组或组内站点已变更，请取消后重新确认。';
        return this.commit(deleteGroup(nav, group.id, mode));
      },
      onClose: () => { this.dialog = undefined; if (!this.destroyed) this.focus(`delete:${group.id}`); },
    });
  }
  private editGroup(group?: NavGroup): void {
    if (!this.canEdit || this.dialog || this.saving) return;
    this.dialog = openGroupDialog(this.root, {
      name:group?.name,
      save: async name => {
        const nav = this.ctx.data.nav.read();
        const list = groupList(nav);
        if (group && list.find(g => g.id === group.id)?.name !== group.name) return '此分组已变更，请重新打开。';
        if (list.some(g => g.id !== group?.id && g.name === name)) return '此分组名称已存在。';
        return this.commit(group ? renameGroup(nav, group.id, name) : addGroup(nav, name));
      },
      onRemove: group ? () => {
        this.dialog?.close();
        this.requestGroupRemoval(group);
      } : undefined,
      onClose:() => { this.dialog = undefined; if (!this.destroyed) this.focus(group ? `manage:${group.id}` : 'add-group'); },
    });
  }
  private openEditor(groupId: string, id?: string): void {
    if (!this.canEdit || this.dialog || this.saving) return;
    const nav = this.ctx.data.nav.read();
    const item = nav.items.find(entry => entry.id === id);
    if (id && !item) return;
    const initial = item && siteValues(item);
    let focusId = id;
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
        const draft = { icon: values.icon, name: values.name, cardColor: values.color, openMode: values.openMode, urls: { default: values.defaultUrl, lan: values.lanUrl } };
        const errors = validateItemDraft(draft);
        if (errors.length) return errors.join('；');
        if (id) return this.commit(updateNavItem(current, id, draft));
        if (!groupList(current).some(g => g.id === groupId)) return '目标分组已被删除。';
        const added = createNavItem(current, draft);
        const error = await this.commit(moveSite(added.nav, added.itemId, groupId, null));
        if (!error) focusId = added.itemId;
        return error;
      },
      onDelete: id ? () => this.commit(removeNavItem(this.ctx.data.nav.read(), id)) : undefined,
      onClose: () => {
        this.dialog = undefined;
        if (!this.destroyed) this.focus(focusId ? `site:${focusId}` : `add:${groupId}`);
      },
    });
  }
  private async commit(nav: NavData): Promise<string | undefined> {
    if (!this.canEdit) return '当前不能编辑导航';
    if (this.saving) return '上一次修改正在保存，请稍后重试。';
    this.saving = true;
    try {
      const result = await this.ctx.data.nav.write(nav);
      if (result.ok) { this.render(); return; }
      if (result.reason === 'no-write-lock' || result.reason === 'no-permission') { this.writeDenied = true; this.render(); }
      return navWriteErrorMessage(result, this.ctx.data.nav.getWriteLockHolder());
    } catch (error) {
      this.ctx.log('builtin-nav: 导航写入异常', error);
      return '导航保存失败：无法连接服务端';
    } finally { this.saving = false; }
  }
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.dialog?.close();
    this.unbindDrag?.();
    this.unsub?.();
    this.observer?.disconnect();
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
