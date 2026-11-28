import { HttpStartpageApi } from './core/http';
import { StartpageHostRuntime } from './core/host';
import { applyInitialTheme } from './core/theme';

async function main(): Promise<void> {
  let storage: Storage | null = null;
  try { storage = window.localStorage; } catch { /* 浏览器可能禁用存储。 */ }
  applyInitialTheme(document, storage);
  const root = document.getElementById('app') ?? document.body.appendChild(document.createElement('div'));
  const api = new HttpStartpageApi();
  const host = new StartpageHostRuntime({ api, root, storage });
  api.setUnauthorizedHandler(() => host.handleUnauthorized());
  let disposed = false;
  let loadingUi = false;
  async function ensureSystemLayer() {
    if (loadingUi || host.hasSystemLayer() || disposed) return;
    loadingUi = true;
    try {
      const ui = await import('./ui/index');
      if (!disposed && host.getState().phase !== 'auth-required') host.attachSystemLayer(ui.mountSystemLayer({ host }));
    } catch (error) {
      console.error('[startpage] 系统设置界面加载失败', error);
    } finally { loadingUi = false; }
  }
  host.subscribe(({ phase }) => {
    if (phase === 'ready' || phase === 'fatal') void ensureSystemLayer();
  });
  window.addEventListener('pagehide', (event) => {
    // 进入前进/后退缓存时保留插件，返回时浏览器会恢复同一页面。
    if (event.persisted) return;
    disposed = true;
    host.destroy();
  });
  try {
    await host.init();
    if (!disposed && host.getState().phase !== 'auth-required') await host.start();
  } catch (error) {
    if (disposed || host.getState().phase === 'auth-required') return;
    console.error('[startpage] 启动失败', error);
    await ensureSystemLayer();
    if (!host.hasSystemLayer()) {
      const notice = document.createElement('p');
      notice.setAttribute('role', 'alert');
      notice.textContent = '起始页启动失败，请刷新重试。';
      root.append(notice);
    }
  }
}

void main();
