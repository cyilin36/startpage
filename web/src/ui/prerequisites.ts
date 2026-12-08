import type { PluginPrerequisite, PluginRuntimeView } from '@shared';
import { el } from './dom';

function prerequisiteState(plugin: PluginRuntimeView | undefined): string {
  if (!plugin) return '未安装';
  return plugin.enabled ? '已安装' : '已安装 · 已禁用';
}

/** 列表只显示本机状态，不会触发安装或启用。 */
export function prerequisiteDetails(
  prerequisites: PluginPrerequisite[],
  installed: ReadonlyMap<string, PluginRuntimeView>,
  title = '前置插件',
): HTMLElement {
  const group = el('div', 'sp-prerequisites');
  group.append(el('strong', 'sp-prerequisites-title', title));
  const list = el('ul', 'sp-prerequisites-list');
  for (const prerequisite of prerequisites) {
    const item = el('li', 'sp-prerequisite');
    const plugin = installed.get(prerequisite.id);
    if (prerequisite.name && prerequisite.name !== prerequisite.id) {
      item.append(el('span', undefined, prerequisite.name));
    }
    item.append(el('code', 'sp-plugin-id', prerequisite.id));
    const state = el('span', 'sp-prerequisite-state', prerequisiteState(plugin));
    state.dataset.prerequisiteId = prerequisite.id;
    item.append(state);
    if (prerequisite.url && /^https?:\/\//i.test(prerequisite.url)) {
      const link = el('a', 'sp-plugin-link', '获取地址');
      link.href = prerequisite.url;
      link.title = prerequisite.url;
      link.setAttribute('aria-label', `${prerequisite.name ?? prerequisite.id} 的获取地址（在新标签页打开）`);
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      item.append(link);
    }
    list.append(item);
  }
  group.append(list);
  return group;
}

/** 只刷新状态文字，保留预览的勾选、链接焦点及安装按钮状态。 */
export function refreshPrerequisiteStates(
  container: HTMLElement,
  installed: ReadonlyMap<string, PluginRuntimeView>,
): void {
  for (const node of container.querySelectorAll<HTMLElement>('[data-prerequisite-id]')) {
    const label = prerequisiteState(installed.get(node.dataset.prerequisiteId!));
    if (node.textContent !== label) node.textContent = label;
  }
}

/** 安装完成后展示。无确认、计时器、焦点切换或全屏遮罩。 */
export function createInstallNotice() {
  const element = el('section', 'sp-install-notice');
  element.dataset.role = 'install-prerequisite-notice';
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-label', '已安装插件的前置提醒');
  element.hidden = true;

  const header = el('div', 'sp-install-notice-head');
  const close = el('button', 'sp-icon-btn', '×');
  close.type = 'button';
  close.dataset.action = 'dismiss-install-notice';
  close.title = '关闭前置提醒';
  close.setAttribute('aria-label', close.title);
  const body = el('div', 'sp-install-notice-body');
  close.addEventListener('click', () => {
    element.hidden = true;
    body.replaceChildren();
  });
  header.append(el('h4', undefined, '已安装插件的前置提醒'), close);
  element.append(header, body);

  return {
    element,
    show(ids: readonly string[], plugins: readonly PluginRuntimeView[]): void {
      const installed = new Map(plugins.map((plugin) => [plugin.id, plugin]));
      const groups = document.createDocumentFragment();
      for (const id of new Set(ids)) {
        const plugin = installed.get(id);
        if (!plugin?.info?.prerequisites?.length) continue;
        const title = plugin.name && plugin.name !== id ? `${plugin.name}（${id}）` : id;
        groups.append(prerequisiteDetails(plugin.info.prerequisites, installed, title));
      }
      if (!groups.childElementCount) return;
      body.replaceChildren(groups);
      element.hidden = false;
      body.scrollTop = 0;
      body.scrollLeft = 0;
    },
  };
}
