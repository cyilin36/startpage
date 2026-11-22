/**
 * 关于面板：应用版本、主题切换与项目文档提示。
 */
import { APP_NAME } from '@shared';
import type { HostState, ThemeName } from '@shared';
import type { Panel, UiContext } from '../context';
import { el } from '../dom';

const THEME_LABEL: Record<ThemeName, string> = {
  light: '浅色',
  dark: '深色',
};

export function createAboutPanel(ctx: UiContext): Panel {
  const { host } = ctx;

  const element = el('div', 'sp-panel sp-about');
  const head = el('div', 'sp-panel-head');
  const headText = el('div');
  headText.append(
    el('h3', 'sp-panel-title', '关于'),
    el('p', 'sp-panel-desc', '应用信息、主题与文档入口。'),
  );
  head.append(headText);

  const infoSection = el('section', 'sp-section sp-section-flat');
  infoSection.appendChild(el('h4', 'sp-section-title', '应用信息'));
  const infoList = el('dl', 'sp-kv');
  const versionValue = el('dd');
  const themeValue = el('dd');
  const safeModeValue = el('dd');
  infoList.append(
    el('dt', undefined, '应用名称'),
    el('dd', undefined, APP_NAME),
    el('dt', undefined, '应用版本'),
    versionValue,
    el('dt', undefined, '当前主题'),
    themeValue,
    el('dt', undefined, '安全模式'),
    safeModeValue,
  );
  infoSection.appendChild(infoList);

  const themeSection = el('section', 'sp-section');
  themeSection.appendChild(el('h4', 'sp-section-title', '主题'));
  themeSection.appendChild(
    el('p', 'sp-section-desc', '主题由核心持久化，并在 documentElement 上设置 data-theme。'),
  );
  const themeButtons = el('div', 'sp-inline');
  themeButtons.setAttribute('role', 'group');
  themeButtons.setAttribute('aria-label', '主题切换');

  const buttons = new Map<ThemeName, HTMLButtonElement>();
  for (const theme of ['light', 'dark'] as const) {
    const button = el('button', 'sp-btn', THEME_LABEL[theme]);
    button.type = 'button';
    button.dataset.theme = theme;
    button.dataset.action = 'theme';
    button.addEventListener('click', () => {
      host.setTheme(theme);
      syncTheme(theme);
      ctx.refresh();
    });
    buttons.set(theme, button);
    themeButtons.appendChild(button);
  }
  themeSection.appendChild(themeButtons);

  const docsSection = el('section', 'sp-section');
  docsSection.append(
    el('h4', 'sp-section-title', '项目文档'),
    el(
      'p',
      'sp-section-desc',
      '本应用为可自托管的插件化起始页系统。完整文档位于仓库 docs/ 目录：architecture.md（架构与叠放）、plugin-protocol.md（插件协议）、api.md（服务端接口）。',
    ),
    el(
      'p',
      'sp-hint',
      '系统层始终位于插件之上，提供设置、冲突提示与异常恢复通道；插件功能由各插件自行实现。',
    ),
  );

  element.append(head, infoSection, themeSection, docsSection);

  function syncTheme(active: ThemeName): void {
    themeValue.textContent = THEME_LABEL[active] ?? active;
    for (const [theme, button] of buttons) {
      const selected = theme === active;
      button.classList.toggle('sp-btn-primary', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
  }

  function refresh(state: HostState): void {
    versionValue.textContent = state.version || '未知';
    safeModeValue.textContent = state.safeMode ? '已开启' : '已关闭';
    syncTheme(host.getTheme());
  }

  return { element, refresh, activate: refresh };
}
