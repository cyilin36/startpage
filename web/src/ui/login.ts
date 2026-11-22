/**
 * 登录界面：居中卡片、自动聚焦、加载态与错误提示，成功后回调核心。
 *
 * 核心在 `phase === 'auth-required'` 时动态 import 本模块并挂载；
 * 鉴权成功后调用 `onAuthenticated`，由核心销毁本界面并进入装载流程。
 */
import { APP_NAME, SYSTEM_LAYER_Z_INDEX } from '@shared';
import type { SystemLayerDeps } from '@shared';
import { el, messageOf } from './dom';
import { acquireStyles, releaseStyles } from './styles';

let sequence = 0;

export function mountLoginScreen(
  deps: SystemLayerDeps,
  onAuthenticated: () => void,
): () => void {
  const { host } = deps;
  acquireStyles(document);

  const seq = (sequence += 1);

  const root = el('div', 'sp-login-root');
  root.dataset.role = 'login-screen';
  root.style.zIndex = String(SYSTEM_LAYER_Z_INDEX);

  const card = el('div', 'sp-login-card');
  const brand = el('span', 'sp-login-brand', APP_NAME);
  const title = el('h1', 'sp-login-title', '访问验证');
  const description = el('p', 'sp-login-desc', '该起始页已启用访问密码，请输入后继续。');

  const form = el('form', 'sp-login-form');
  form.dataset.role = 'login-form';
  form.noValidate = true;

  const label = el('label', 'sp-login-label', '访问密码');
  label.htmlFor = `sp-login-password-${seq}`;
  const input = el('input', 'sp-input sp-login-input');
  input.type = 'password';
  input.id = `sp-login-password-${seq}`;
  input.name = 'password';
  input.autocomplete = 'current-password';
  input.required = true;
  input.dataset.role = 'login-password';
  input.placeholder = '请输入访问密码';

  const error = el('p', 'sp-login-error');
  error.hidden = true;
  error.setAttribute('role', 'alert');
  error.dataset.role = 'login-error';

  const submit = el('button', 'sp-btn sp-btn-primary sp-login-submit', '进入');
  submit.type = 'submit';
  submit.dataset.action = 'login-submit';

  form.append(label, input, error, submit);

  const hint = el(
    'p',
    'sp-login-hint',
    '密码由部署者在系统层「恢复 → 访问密码」中设置。',
  );

  card.append(brand, title, description, form, hint);
  root.appendChild(card);
  (document.body ?? document.documentElement).appendChild(root);

  let busy = false;
  let destroyed = false;
  const idleSubmitText = submit.textContent ?? '进入';

  function showError(message: string): void {
    error.textContent = message;
    error.hidden = false;
  }

  function clearError(): void {
    error.textContent = '';
    error.hidden = true;
  }

  function setLoading(loading: boolean): void {
    busy = loading;
    submit.disabled = loading;
    input.disabled = loading;
    submit.textContent = loading ? '验证中…' : idleSubmitText;
    form.setAttribute('aria-busy', String(loading));
  }

  async function submitForm(): Promise<void> {
    if (busy || destroyed) return;
    const password = input.value;
    if (!password) {
      showError('请输入访问密码。');
      input.focus();
      return;
    }
    clearError();
    setLoading(true);
    try {
      const result = await host.login(password);
      if (destroyed) return;
      if (result.ok) {
        setLoading(false);
        onAuthenticated();
        return;
      }
      showError(result.error || '密码错误，请重试。');
    } catch (caught) {
      if (!destroyed) showError(`登录失败：${messageOf(caught)}`);
    } finally {
      if (!destroyed && busy) setLoading(false);
      if (!destroyed) input.focus();
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void submitForm();
  });

  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void submitForm();
  });

  input.focus();

  return (): void => {
    if (destroyed) return;
    destroyed = true;
    root.remove();
    releaseStyles(document);
  };
}
