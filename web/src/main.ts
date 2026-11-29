import { HttpStartpageApi } from './core/http';
import { discardInitialTab } from '@shared';
import { StartpageHostRuntime } from './core/host';
import { applyInitialTheme } from './core/theme';
import { mountLazySystemLayer } from './ui/lazy-system-layer';

async function main(): Promise<void> {
  let storage: Storage | null = null;
  try { storage = window.localStorage; } catch { /* 浏览器可能禁用存储。 */ }
  applyInitialTheme(document, storage);
  const root = document.getElementById('app') ?? document.body.appendChild(document.createElement('div'));
  const api = new HttpStartpageApi();
  const host = new StartpageHostRuntime({ api, root, storage });
  api.setUnauthorizedHandler(() => host.handleUnauthorized());
  let ui: ReturnType<typeof mountLazySystemLayer> | undefined;
  let initialTabPending = true;
  host.subscribe(({ phase }) => {
    if (initialTabPending && phase !== 'booting') {
      initialTabPending = false;
      discardInitialTab(document);
      document.getElementById('sp-initial-wallpaper')?.remove();
    }
    if (phase === 'auth-required') { ui = undefined; return; }
    if (phase !== 'ready' && phase !== 'fatal') return;
    if (!host.hasSystemLayer()) {
      ui = mountLazySystemLayer({ host });
      host.attachSystemLayer(ui);
    }
    if (phase === 'fatal') ui?.preload();
  });
  try {
    await host.init();
    if (host.getState().phase !== 'auth-required') await host.start();
  } catch (error) {
    if (host.getState().phase === 'auth-required') return;
    console.error('[startpage] 启动失败', error);
    if (!host.hasSystemLayer()) {
      const notice = document.createElement('p');
      notice.setAttribute('role', 'alert');
      notice.textContent = '起始页启动失败，请刷新重试。';
      root.append(notice);
    }
  }
}

void main();
