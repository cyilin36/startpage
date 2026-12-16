import { SYSTEM_LAYER_Z_INDEX, type HostState, type PluginToolbarActionView, type SystemLayerDeps } from '@shared';
import { buildActionIconNode } from './action-button';
import { el, gearIcon, messageOf } from './dom';
import { CHROME_STYLE } from './chrome-style';

/** 常驻入口与弹窗共用同一根节点，保留焦点、样式令牌和占位宽度。 */
export function mountSettingsChrome({ host }: SystemLayerDeps) {
  const root = el('div', 'sp-root');
  root.dataset.spRoot = '';
  root.style.zIndex = `var(--sp-modal-z, ${SYSTEM_LAYER_Z_INDEX})`;

  const bar = el('div', 'sp-fab-bar');
  const pluginBar = el('div', 'sp-fab-plugins');
  pluginBar.setAttribute('role', 'toolbar');
  pluginBar.setAttribute('aria-label', '插件快捷动作');

  const fab = el('button', 'sp-fab');
  fab.type = 'button';
  fab.dataset.action = 'open-settings';
  fab.setAttribute('aria-label', '打开设置');
  fab.setAttribute('aria-haspopup', 'dialog');
  fab.setAttribute('aria-expanded', 'false');
  fab.title = '设置';
  fab.appendChild(gearIcon());
  const conflictDot = el('span', 'sp-fab-dot');
  conflictDot.hidden = true;
  conflictDot.setAttribute('aria-hidden', 'true');
  fab.appendChild(conflictDot);

  bar.append(fab, pluginBar);

  const style = document.createElement('style');
  style.textContent = CHROME_STYLE;
  root.append(style, bar);
  (document.body ?? document.documentElement).appendChild(root);

  // 仅公开实际占用的宽度，设置页样式令牌仍限定在系统层内。
  const occupiedWidth = '--sp-system-fab-width';
  const reportBarWidth = () => {
    const width = bar.offsetWidth || fab.offsetWidth;
    if (width) document.documentElement.style.setProperty(occupiedWidth, `${width}px`);
  };
  const fabObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(reportBarWidth) : null;
  fabObserver?.observe(bar);
  reportBarWidth();

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let toastNode: HTMLElement | null = null;
  function showChromeToast(message: string, tone: 'info' | 'success' | 'warn' | 'error' = 'info'): void {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toastNode?.remove();
    toastNode = el('div', `sp-chrome-toast sp-chrome-toast-${tone}`, message);
    toastNode.setAttribute('role', 'status');
    root.appendChild(toastNode);
    toastTimer = setTimeout(() => {
      toastNode?.remove();
      toastNode = null;
      toastTimer = null;
    }, 3200);
  }

  let toolbarSignature = '';
  function buildToolbarButton(action: PluginToolbarActionView): HTMLButtonElement {
    const button = el(
      'button',
      `sp-fab-plugin${action.active ? ' sp-fab-plugin-active' : ''}`,
    );
    button.type = 'button';
    button.dataset.action = 'plugin-toolbar-action';
    button.dataset.pluginId = action.pluginId;
    button.dataset.actionId = action.id;
    if (action.tone) button.dataset.tone = action.tone;
    if (action.active) button.setAttribute('aria-pressed', 'true');
    button.disabled = Boolean(action.disabled);
    const title = action.description
      ? `${action.pluginName} · ${action.label}：${action.description}`
      : `${action.pluginName} · ${action.label}`;
    button.title = title;
    button.setAttribute('aria-label', title);

    if (action.icon) {
      button.appendChild(buildActionIconNode(action.icon, 'sp-fab-plugin-icon'));
    }
    button.appendChild(el('span', 'sp-fab-plugin-label', action.label));
    if (action.badge) {
      button.appendChild(el('span', 'sp-fab-badge', action.badge));
    }

    let busy = false;
    button.addEventListener('click', () => {
      if (busy || button.disabled) return;
      if (action.confirm) {
        const msg = typeof action.confirm === 'string' ? action.confirm : action.confirm.message;
        if (typeof globalThis.confirm === 'function' && !globalThis.confirm(msg)) return;
      }
      busy = true;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      void host
        .invokePluginAction(
          action.pluginId,
          { actionId: action.id, placement: 'toolbar' },
          action,
        )
        .then((result) => {
          if (result.message) {
            showChromeToast(result.message, result.tone ?? (result.ok === false ? 'error' : 'info'));
          } else if (result.ok === false) {
            showChromeToast('操作失败', 'error');
          }
        })
        .catch((error: unknown) => {
          showChromeToast(`操作失败：${messageOf(error)}`, 'error');
        })
        .finally(() => {
          busy = false;
          button.removeAttribute('aria-busy');
          button.disabled = Boolean(action.disabled);
        });
    });

    return button;
  }

  function syncToolbar(actions: readonly PluginToolbarActionView[] | undefined): void {
    const items = actions ?? [];
    const signature = JSON.stringify(items);
    if (signature === toolbarSignature) return;
    toolbarSignature = signature;
    pluginBar.replaceChildren(...items.map(buildToolbarButton));
    pluginBar.hidden = items.length === 0;
    reportBarWidth();
  }

  function syncChrome(state: HostState): void {
    const conflicts = state.conflicts?.conflicts.length ?? 0;
    conflictDot.hidden = conflicts === 0;
    const label = conflicts > 0 ? `打开设置（${conflicts} 项标识冲突）` : '打开设置';
    fab.setAttribute('aria-label', label);
    fab.title = conflicts > 0 ? `设置 · ${conflicts} 项标识冲突` : '设置';
    fab.dataset.conflicts = String(conflicts);
    root.dataset.spTheme = state.theme;
    root.dataset.spSafeMode = String(state.safeMode);
    syncToolbar(state.toolbarActions);
  }

  syncChrome(host.getState());
  const unsubscribe = host.subscribe(syncChrome);
  return { root, fab, destroy() {
    unsubscribe();
    fabObserver?.disconnect();
    if (toastTimer) clearTimeout(toastTimer);
    toastNode?.remove();
    document.documentElement.style.removeProperty(occupiedWidth);
    root.remove();
  } };
}
