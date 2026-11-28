import { LOGIN_SUBMIT_EVENT, type LoginSubmission, type PluginModule } from '@shared';
import { LOGIN_STYLES } from './styles';

let sequence = 0;
let dispose: (() => void) | undefined;

export default {
  manifest: {
    id: 'builtin-login', name: '访问验证', version: '1.0.0', description: '起始页访问密码登录界面',
    identifiers: ['login'], workArea: { anchor: 'fullscreen' },
  },
  mount(container, ctx) {
    dispose?.();
    const doc = container.ownerDocument;
    const root = doc.createElement('main');
    root.className = 'login';
    root.dataset.role = 'login-screen';
    const style = doc.createElement('style');
    style.textContent = LOGIN_STYLES;

    const form = doc.createElement('form');
    form.dataset.role = 'login-form';
    form.noValidate = true;
    const brand = doc.createElement('span');
    brand.className = 'brand';
    brand.textContent = '起始页';
    const title = doc.createElement('h1');
    title.textContent = '访问验证';
    const prefix = `login-${++sequence}`;
    title.id = `${prefix}-title`;
    form.setAttribute('aria-labelledby', title.id);
    const label = doc.createElement('label');
    label.textContent = '访问密码';
    const input = doc.createElement('input');
    input.id = label.htmlFor = `${prefix}-password`;
    input.type = 'password';
    input.name = 'password';
    input.autocomplete = 'current-password';
    input.placeholder = '请输入访问密码';
    input.required = true;
    input.dataset.role = 'login-password';

    const error = doc.createElement('p');
    error.id = `${prefix}-error`;
    error.dataset.role = 'login-error';
    error.setAttribute('role', 'alert');
    error.hidden = true;
    const submit = doc.createElement('button');
    submit.type = 'submit';
    submit.dataset.action = 'login-submit';
    submit.textContent = '进入';
    form.append(brand, title, label, input, error, submit);
    root.append(style, form);
    container.append(root);

    let busy = false;
    let disposed = false;
    function showError(message: string) {
      error.textContent = message;
      error.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', error.id);
      input.focus();
    }
    function clearError() {
      error.hidden = true;
      error.textContent = '';
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
    function setBusy(value: boolean) {
      busy = value;
      form.setAttribute('aria-busy', String(value));
      submit.disabled = input.disabled = value;
      submit.textContent = value ? '验证中…' : '进入';
    }
    async function login() {
      if (busy || disposed) return;
      if (!input.value) return showError('请输入访问密码。');
      clearError();
      setBusy(true);
      let message: string;
      try {
        const result = await new Promise<Parameters<LoginSubmission['respond']>[0]>(respond => {
          ctx.bus.emit(LOGIN_SUBMIT_EVENT, { password: input.value, respond } satisfies LoginSubmission);
        });
        if (disposed) return;
        if (result.ok) {
          input.value = '';
          return; // 核心负责卸载当前界面并进入主界面。
        }
        message = result.error || '密码错误，请重试。';
      } catch {
        message = '登录失败，请稍后重试。';
      }
      if (disposed) return;
      setBusy(false);
      showError(message);
    }
    function onSubmit(event: SubmitEvent) {
      event.preventDefault();
      void login();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      void login();
    }
    form.addEventListener('submit', onSubmit);
    input.addEventListener('keydown', onKeyDown);
    input.addEventListener('input', clearError);
    input.focus({ preventScroll: true });
    dispose = () => {
      if (disposed) return;
      disposed = true;
      form.removeEventListener('submit', onSubmit);
      input.removeEventListener('keydown', onKeyDown);
      input.removeEventListener('input', clearError);
      input.value = '';
      root.remove();
    };
  },
  unmount() {
    dispose?.();
    dispose = undefined;
  },
} satisfies PluginModule;
