/**
 * 启动入口。
 *
 * 流程：
 * 1. 首屏同步应用主题（注入 `--sp-*` 变量与 `data-theme`），避免闪烁；
 * 2. 动态 `import('./ui/index')` 获取 `mountSystemLayer` / `mountLoginScreen`；
 *    界面模块不可用时降级为仅渲染插件并记录错误，绝不白屏；
 * 3. 读取鉴权状态：需要登录时挂载登录界面，成功后再进入正常启动；
 * 4. 正常启动：挂载系统层 → `host.start()` 拉取状态并装载插件；
 * 5. 加载失败进入 fatal 时仍尝试挂载系统层，保留恢复通道。
 */
import { ApiError, SYSTEM_LAYER_Z_INDEX } from '@shared';
import type { SystemLayerUi } from '@shared';
import { HttpStartpageApi } from './core/http';
import { StartpageHostRuntime } from './core/host';
import { applyInitialTheme } from './core/theme';

type UiModule = Pick<SystemLayerUi, 'mountSystemLayer' | 'mountLoginScreen'>;

function getStorage(): Storage | null {
  try {
    return typeof globalThis.localStorage === 'undefined' ? null : globalThis.localStorage;
  } catch {
    return null;
  }
}

function ensureRoot(): HTMLElement {
  const existing = document.getElementById('app');
  if (existing) return existing;
  const root = document.createElement('div');
  root.id = 'app';
  document.body.appendChild(root);
  return root;
}

function isUiModule(value: unknown): value is UiModule {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.mountSystemLayer === 'function' &&
    typeof candidate.mountLoginScreen === 'function'
  );
}

/** 系统层界面不可用时的最小降级提示，避免白屏。 */
function renderFallbackNotice(root: HTMLElement, message: string): void {
  if (root.querySelector('[data-sp-fallback]')) return;
  const box = document.createElement('div');
  box.dataset.spFallback = '1';
  box.setAttribute('role', 'alert');
  box.textContent = message;
  Object.assign(box.style, {
    position: 'fixed',
    top: '24px',
    left: '50%',
    transform: 'translateX(-50%)',
    maxWidth: 'min(560px, calc(100vw - 32px))',
    padding: '14px 18px',
    borderRadius: 'var(--sp-radius, 12px)',
    background: 'var(--sp-card-bg, #ffffff)',
    color: 'var(--sp-fg, #1f2328)',
    border: '1px solid var(--sp-danger, #d83931)',
    boxShadow: 'var(--sp-shadow, 0 8px 30px rgba(15, 23, 42, 0.16))',
    fontFamily: 'var(--sp-font, system-ui, sans-serif)',
    fontSize: '14px',
    lineHeight: '1.5',
    zIndex: String(SYSTEM_LAYER_Z_INDEX - 1),
  });
  root.appendChild(box);
}

async function loadUiModule(): Promise<UiModule | null> {
  try {
    // 系统层界面由并行模块提供；缺失时下方 catch 降级为仅插件渲染。
    const module = (await import('./ui/index')) as unknown;
    if (!isUiModule(module)) {
      throw new Error('系统层界面导出不完整：需要 mountSystemLayer 与 mountLoginScreen');
    }
    return module;
  } catch (error) {
    console.error('[startpage] 系统层界面不可用，降级为仅渲染插件：', error);
    return null;
  }
}

async function main(): Promise<void> {
  // 首屏尽快应用主题，避免闪烁。
  applyInitialTheme(document, getStorage());

  const root = ensureRoot();
  const api = new HttpStartpageApi();
  const host = new StartpageHostRuntime({ api, root, storage: getStorage() });
  api.setUnauthorizedHandler(() => host.handleUnauthorized());

  const ui = await loadUiModule();
  let loginDispose: (() => void) | null = null;
  let entering = false;
  let systemMounted = false;
  let disposed = false;

  const ensureSystemLayer = (): void => {
    if (!ui || systemMounted || disposed) return;
    try {
      host.attachSystemLayer(ui.mountSystemLayer({ host }));
      systemMounted = true;
    } catch (error) {
      console.error('[startpage] 系统层挂载失败', error);
    }
  };

  const enterApp = async (): Promise<void> => {
    if (entering || disposed) return;
    entering = true;
    try {
      ensureSystemLayer();
      await host.start();
    } catch (error) {
      console.error('[startpage] 启动失败：', error);
      // fatal / auth-required 时仍尽量提供系统层恢复通道。
      ensureSystemLayer();
      if (!systemMounted) {
        renderFallbackNotice(
          root,
          `起始页启动失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    } finally {
      entering = false;
    }
  };

  const showLogin = (): void => {
    if (disposed) return;
    if (!ui) {
      renderFallbackNotice(root, '需要登录，但系统层界面不可用，请检查前端资源是否完整。');
      return;
    }
    if (loginDispose) return;
    const handle = (() => {
      try {
        return ui.mountLoginScreen({ host }, () => {
          const dispose = loginDispose;
          loginDispose = null;
          try {
            dispose?.();
          } catch (error) {
            console.error('[startpage] 登录界面销毁失败', error);
          }
          void enterApp();
        });
      } catch (error) {
        console.error('[startpage] 登录界面挂载失败', error);
        renderFallbackNotice(root, '登录界面挂载失败，请刷新页面重试。');
        return null;
      }
    })();
    if (handle) loginDispose = handle;
  };

  // 401 / 注销等导致进入 auth-required 时挂载登录界面。
  host.subscribe((state) => {
    if (state.phase === 'auth-required') showLogin();
  });

  window.addEventListener(
    'pagehide',
    () => {
      disposed = true;
      host.destroy();
    },
    { once: true },
  );

  try {
    await host.init();
  } catch (error) {
    console.error('[startpage] 初始化失败：', error);
    // fatal 状态下系统层仍作为逃生通道。
    ensureSystemLayer();
    if (!systemMounted) {
      renderFallbackNotice(
        root,
        `起始页初始化失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return;
  }

  if (host.getState().phase === 'auth-required') {
    showLogin();
    return;
  }

  await enterApp();
}

function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

void main().catch((error: unknown) => {
  console.error('[startpage] 启动入口异常：', isUnauthorized(error) ? '未通过鉴权' : error);
});
