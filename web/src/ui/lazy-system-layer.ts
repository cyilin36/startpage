import type { OpenSettingsOptions, SettingsPanelId, SystemLayerDeps, SystemLayerHandle } from '@shared';
import { mountSettingsChrome } from './settings-chrome';

/** 入口常驻。异步导入期间以最后一次打开或关闭请求为准。 */
export function mountLazySystemLayer(deps: SystemLayerDeps, load = () => import('./system-layer')) {
  const chrome = mountSettingsChrome(deps);
  let dialog: SystemLayerHandle | undefined;
  let loading: Promise<void> | undefined;
  let requested: { panel?: SettingsPanelId; options?: OpenSettingsOptions } | undefined;
  let destroyed = false;
  let reportFailure = false;
  const error = document.createElement('span');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  chrome.root.append(error);

  function ensureLoaded() {
    reportFailure = true;
    if (loading || dialog || destroyed) return;
    error.hidden = true;
    chrome.fab.setAttribute('aria-busy', 'true');
    loading = load().then(({ mountSettingsDialog }) => {
      if (destroyed) return;
      dialog = mountSettingsDialog(deps, chrome);
      if (requested) dialog.open(requested.panel, requested.options);
    }).catch(() => {
      if (destroyed || !reportFailure) return;
      error.textContent = '设置加载失败，请重新打开设置或刷新页面。';
      error.hidden = false;
    }).finally(() => {
      loading = undefined;
      chrome.fab.removeAttribute('aria-busy');
    });
  }

  function open(panel?: SettingsPanelId, options?: OpenSettingsOptions) {
    if (destroyed) return;
    requested = { panel, options };
    if (dialog) dialog.open(panel, options);
    else ensureLoaded();
  }
  chrome.fab.addEventListener('click', () => open());
  return {
    open,
    preload: ensureLoaded,
    close() {
      requested = undefined;
      reportFailure = false;
      error.hidden = true;
      dialog?.close();
    },
    destroy() { destroyed = true; dialog?.destroy(); chrome.destroy(); },
  };
}
