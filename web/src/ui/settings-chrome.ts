import { SYSTEM_LAYER_Z_INDEX, type HostState, type SystemLayerDeps } from '@shared';
import { el, gearIcon } from './dom';
import { CHROME_STYLE } from './chrome-style';

/** 常驻入口与弹窗共用同一根节点，保留焦点、样式令牌和占位宽度。 */
export function mountSettingsChrome({ host }: SystemLayerDeps) {
  const root = el('div', 'sp-root');
  root.dataset.spRoot = '';
  root.style.zIndex = String(SYSTEM_LAYER_Z_INDEX);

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

  const style = document.createElement('style');
  style.textContent = CHROME_STYLE;
  root.append(style, fab);
  (document.body ?? document.documentElement).appendChild(root);

  // 仅公开实际占用的宽度，设置页样式令牌仍限定在系统层内。
  const occupiedWidth = '--sp-system-fab-width';
  const reportFabWidth = () => {
    const width = fab.offsetWidth;
    if (width) document.documentElement.style.setProperty(occupiedWidth, `${width}px`);
  };
  const fabObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(reportFabWidth) : null;
  fabObserver?.observe(fab);
  reportFabWidth();

  function syncChrome(state: HostState): void {
    const conflicts = state.conflicts?.conflicts.length ?? 0;
    conflictDot.hidden = conflicts === 0;
    const label = conflicts > 0 ? `打开设置（${conflicts} 项标识冲突）` : '打开设置';
    fab.setAttribute('aria-label', label);
    fab.title = conflicts > 0 ? `设置 · ${conflicts} 项标识冲突` : '设置';
    fab.dataset.conflicts = String(conflicts);
    root.dataset.spTheme = state.theme;
    root.dataset.spSafeMode = String(state.safeMode);
  }

  syncChrome(host.getState());
  const unsubscribe = host.subscribe(syncChrome);
  return { root, fab, destroy() {
    unsubscribe();
    fabObserver?.disconnect();
    document.documentElement.style.removeProperty(occupiedWidth);
    root.remove();
  } };
}
