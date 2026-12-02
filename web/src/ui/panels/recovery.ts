/**
 * 恢复面板：安全模式、运行信息、访问密码与登出。
 */
import type { HostState } from '@shared';
import type { Panel, Tone, UiContext } from '../context';
import { el, messageOf, setBusy } from '../dom';

let sequence = 0;

export function createRecoveryPanel(ctx: UiContext): Panel {
  const { host } = ctx;
  const seq = (sequence += 1);

  const element = el('div', 'sp-panel sp-recovery');
  const head = el('div', 'sp-panel-head');
  const headText = el('div');
  headText.append(
    el('h3', 'sp-panel-title', '恢复'),
    el('p', 'sp-panel-desc', '异常排查与访问控制。安全模式仅加载系统层与内置基础层插件。'),
  );
  head.append(headText);

  const status = el('div', 'sp-status');
  status.hidden = true;
  status.dataset.role = 'panel-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');

  function setStatus(message: string, tone: Tone): void {
    status.textContent = message;
    status.className = `sp-status sp-status-${tone}`;
    status.dataset.tone = tone;
    status.hidden = false;
  }

  // ── 安全模式 ─────────────────────────────────────────────────────────
  const safeSection = el('section', 'sp-section sp-section-flat');
  safeSection.appendChild(el('h4', 'sp-section-title', '安全模式'));

  const safeRow = el('div', 'sp-safe-mode-row');
  const safeText = el('div', 'sp-safe-mode-text');
  const safeState = el('strong', undefined, '已关闭');
  safeText.append(
    safeState,
    el(
      'p',
      undefined,
      '开启后仅加载系统层与内置基础层插件，用于排查第三方插件导致的异常。刷新页面后完整生效。',
    ),
  );
  const safeSwitch = el('label', 'sp-switch');
  const safeToggle = el('input', 'sp-switch-input');
  safeToggle.type = 'checkbox';
  safeToggle.dataset.action = 'safe-mode';
  safeToggle.setAttribute('aria-label', '安全模式');
  const safeSlider = el('span', 'sp-switch-slider');
  safeSwitch.append(safeToggle, safeSlider);
  safeRow.append(safeText, safeSwitch);
  safeSection.appendChild(safeRow);

  const restoreBaseActions = el('div', 'sp-row');
  restoreBaseActions.style.marginTop = '12px';
  const restoreBaseButton = el('button', 'sp-btn sp-btn-sm', '恢复启用全部基础插件');
  restoreBaseButton.type = 'button';
  restoreBaseButton.dataset.action = 'restore-base-plugins';
  const restoreBaseHint = el('span', 'sp-muted', '');
  restoreBaseActions.append(restoreBaseButton, restoreBaseHint);
  safeSection.appendChild(restoreBaseActions);

  safeToggle.addEventListener('change', () => {
    void runSafeMode(safeToggle.checked);
  });

  restoreBaseButton.addEventListener('click', () => {
    void runRestoreBasePlugins();
  });

  // ── 运行信息 ─────────────────────────────────────────────────────────
  const infoSection = el('section', 'sp-section');
  infoSection.appendChild(el('h4', 'sp-section-title', '运行信息'));
  const infoList = el('dl', 'sp-kv');
  const versionValue = el('dd');
  const authRequiredValue = el('dd');
  const authSessionValue = el('dd');
  const authMethodValue = el('dd');
  infoList.append(
    el('dt', undefined, '应用版本'),
    versionValue,
    el('dt', undefined, '鉴权状态'),
    authRequiredValue,
    el('dt', undefined, '当前会话'),
    authSessionValue,
    el('dt', undefined, '鉴权方式'),
    authMethodValue,
  );
  infoSection.appendChild(infoList);

  // ── 访问密码 ─────────────────────────────────────────────────────────
  const passwordSection = el('section', 'sp-section');
  passwordSection.append(
    el('h4', 'sp-section-title', '访问密码'),
    el(
      'p',
      'sp-section-desc',
      '未设置密码时任何人可直接访问；设置或更换后下次访问需要登录。',
    ),
  );
  const passwordForm = el('form', 'sp-stack');
  passwordForm.dataset.role = 'password-form';
  passwordForm.noValidate = true;

  const passwordLabel = el('label', 'sp-label', '新密码');
  passwordLabel.htmlFor = `sp-password-new-${seq}`;
  const passwordInput = el('input', 'sp-input');
  passwordInput.type = 'password';
  passwordInput.id = `sp-password-new-${seq}`;
  passwordInput.autocomplete = 'new-password';
  passwordInput.dataset.role = 'password-new';

  const confirmLabel = el('label', 'sp-label', '确认新密码');
  confirmLabel.htmlFor = `sp-password-confirm-${seq}`;
  const confirmInput = el('input', 'sp-input');
  confirmInput.type = 'password';
  confirmInput.id = `sp-password-confirm-${seq}`;
  confirmInput.autocomplete = 'new-password';
  confirmInput.dataset.role = 'password-confirm';

  const passwordSubmit = el('button', 'sp-btn sp-btn-primary', '保存密码');
  passwordSubmit.type = 'submit';
  passwordSubmit.dataset.action = 'save-password';

  const passwordActions = el('div', 'sp-row');
  passwordActions.appendChild(passwordSubmit);
  passwordForm.append(passwordLabel, passwordInput, confirmLabel, confirmInput, passwordActions);
  passwordSection.appendChild(passwordForm);

  // ── 登出 ─────────────────────────────────────────────────────────────
  const logoutSection = el('section', 'sp-section');
  logoutSection.append(
    el('h4', 'sp-section-title', '当前会话'),
    el('p', 'sp-section-desc', '登出后本次会话失效，需要重新输入访问密码。'),
  );
  const logoutButton = el('button', 'sp-btn', '登出当前会话');
  logoutButton.type = 'button';
  logoutButton.dataset.action = 'logout';
  logoutSection.appendChild(logoutButton);

  element.append(head, status, safeSection, infoSection, passwordSection, logoutSection);

  async function runRestoreBasePlugins(): Promise<void> {
    const disabledBase = host.getState().plugins.filter((plugin) => plugin.baseLayer && !plugin.enabled);
    if (disabledBase.length === 0) return;
    setBusy(restoreBaseButton, true, '恢复中…');
    try {
      for (const plugin of disabledBase) {
        await host.setEnabled(plugin.id, true);
      }
      setStatus(`已重新启用 ${disabledBase.length} 个基础插件。`, 'success');
      ctx.toast('已恢复启用全部基础插件', 'success');
      ctx.refresh();
    } catch (error) {
      setStatus(`恢复基础插件失败：${messageOf(error)}`, 'error');
    } finally {
      setBusy(restoreBaseButton, false);
    }
  }

  async function runSafeMode(enabled: boolean): Promise<void> {
    safeToggle.disabled = true;
    try {
      await host.setSafeMode(enabled);
      setStatus(
        enabled
          ? '已开启安全模式：仅加载系统层与内置基础层插件。刷新页面后完整生效。'
          : '已关闭安全模式，刷新页面后恢复完整加载。',
        'success',
      );
      ctx.toast(enabled ? '安全模式已开启' : '安全模式已关闭', 'success');
      ctx.refresh();
    } catch (error) {
      safeToggle.checked = !enabled;
      setStatus(`切换安全模式失败：${messageOf(error)}`, 'error');
    } finally {
      safeToggle.disabled = false;
    }
  }

  passwordForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void savePassword();
  });

  async function savePassword(): Promise<void> {
    const password = passwordInput.value;
    const confirmation = confirmInput.value;
    if (!password) {
      setStatus('请输入新密码。', 'error');
      passwordInput.focus();
      return;
    }
    if (password !== confirmation) {
      setStatus('两次输入的密码不一致。', 'error');
      confirmInput.focus();
      return;
    }
    setBusy(passwordSubmit, true, '保存中…');
    try {
      const result = await host.setPassword(password);
      if (result.ok) {
        passwordInput.value = '';
        confirmInput.value = '';
        setStatus('访问密码已更新。', 'success');
        ctx.toast('访问密码已更新', 'success');
        ctx.refresh();
      } else {
        setStatus(`设置密码失败：${result.error ?? '未知错误'}`, 'error');
      }
    } catch (error) {
      setStatus(`设置密码失败：${messageOf(error)}`, 'error');
    } finally {
      setBusy(passwordSubmit, false);
    }
  }

  logoutButton.addEventListener('click', () => {
    void runLogout();
  });

  async function runLogout(): Promise<void> {
    setBusy(logoutButton, true, '登出中…');
    try {
      await host.logout();
      ctx.toast('已登出', 'success');
      ctx.close();
    } catch (error) {
      setStatus(`登出失败：${messageOf(error)}`, 'error');
    } finally {
      setBusy(logoutButton, false);
    }
  }

  function refresh(state: HostState): void {
    const safeMode = host.isSafeMode();
    safeToggle.checked = safeMode;
    safeToggle.disabled = false;
    safeState.textContent = safeMode ? '已开启' : '已关闭';
    const disabledBaseCount = state.plugins.filter((plugin) => plugin.baseLayer && !plugin.enabled).length;
    restoreBaseButton.disabled = disabledBaseCount === 0;
    restoreBaseHint.textContent =
      disabledBaseCount > 0 ? `当前有 ${disabledBaseCount} 个基础插件处于禁用状态` : '全部基础插件均已启用';
    versionValue.textContent = state.version || '未知';
    authRequiredValue.textContent = state.auth.required
      ? '已启用，访问需要密码'
      : '未启用，可直接访问';
    authSessionValue.textContent = state.auth.authenticated
      ? '已登录'
      : state.auth.required
        ? '未登录'
        : '无需登录';
    authMethodValue.textContent = state.auth.method === 'password' ? '密码' : '无';
    logoutButton.disabled = !state.auth.required;
    logoutButton.title = state.auth.required ? '登出当前会话' : '当前未启用访问密码';
  }

  return { element, refresh, activate: refresh };
}
