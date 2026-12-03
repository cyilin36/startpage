import type {
  PluginActionInvocation,
  PluginActionPlacement,
  PluginActionResult,
  PluginActionSpec,
  PluginConfig,
  StartpageHost,
} from '@shared';
import type { ConfirmOptions, Tone } from './context';
import { el, messageOf } from './dom';

export interface ActionButtonOptions {
  pluginId: string;
  spec: PluginActionSpec;
  placement: PluginActionPlacement | 'settings-field';
  small?: boolean;
  host: StartpageHost;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  toast: (message: string, tone?: Tone) => void;
  getDraft?: () => PluginConfig;
  fieldKey?: string;
  onStart?: () => void;
  onResult?: (result: PluginActionResult) => void;
  onError?: (message: string) => void;
}

const IMAGE_ICON_URL = /^(?:https?:\/\/|\/|data:image\/)/i;

export function buildActionIconNode(icon: string, className: string): HTMLElement {
  const trimmed = icon.trim();
  if (IMAGE_ICON_URL.test(trimmed)) {
    const img = el('img', `${className} ${className}-img`);
    img.alt = '';
    img.src = trimmed;
    return img;
  }
  return el('span', className, trimmed);
}

function toneClass(tone: PluginActionSpec['tone']): string {
  if (tone === 'primary') return ' sp-btn-primary';
  if (tone === 'danger') return ' sp-btn-danger';
  if (tone === 'ghost') return ' sp-btn-ghost';
  return '';
}

function normalizeConfirm(spec: PluginActionSpec): ConfirmOptions | null {
  if (!spec.confirm) return null;
  if (typeof spec.confirm === 'string') {
    return {
      title: spec.label,
      message: spec.confirm,
      danger: spec.tone === 'danger',
    };
  }
  return {
    title: spec.confirm.title ?? spec.label,
    message: spec.confirm.message,
    ...(spec.confirm.confirmLabel ? { confirmLabel: spec.confirm.confirmLabel } : {}),
    ...(spec.confirm.cancelLabel ? { cancelLabel: spec.confirm.cancelLabel } : {}),
    danger: spec.confirm.danger ?? spec.tone === 'danger',
  };
}

export function createPluginActionButton(options: ActionButtonOptions): HTMLButtonElement {
  const { pluginId, spec, placement, small = false, host } = options;
  const button = el(
    'button',
    `sp-btn${small ? ' sp-btn-sm' : ''}${toneClass(spec.tone)}${spec.active ? ' sp-btn-active' : ''}`,
  );
  button.type = 'button';
  button.dataset.action = 'plugin-action';
  button.dataset.actionId = spec.id;
  button.dataset.pluginId = pluginId;
  button.disabled = Boolean(spec.disabled);
  if (spec.active) button.setAttribute('aria-pressed', 'true');
  if (spec.description) button.title = spec.description;

  if (spec.icon) {
    button.appendChild(buildActionIconNode(spec.icon, 'sp-btn-icon'));
  }
  button.appendChild(el('span', 'sp-btn-label', spec.label));
  if (spec.badge) {
    button.appendChild(el('span', 'sp-btn-badge', spec.badge));
  }

  let busy = false;
  button.addEventListener('click', () => {
    if (busy || button.disabled) return;
    void (async () => {
      const confirmOpts = normalizeConfirm(spec);
      if (confirmOpts && !(await options.confirm(confirmOpts))) return;

      busy = true;
      const idleNodes = Array.from(button.childNodes);
      const idleDisabled = button.disabled;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      button.textContent = spec.busyLabel ?? '执行中…';
      options.onStart?.();

      const invocation: PluginActionInvocation = {
        actionId: spec.id,
        placement,
        ...(options.getDraft ? { draft: options.getDraft() } : {}),
        ...(options.fieldKey ? { fieldKey: options.fieldKey } : {}),
      };

      try {
        const result = await host.invokePluginAction(pluginId, invocation, spec);
        if (result.message) {
          const toastTone: Tone = result.tone ?? (result.ok === false ? 'error' : 'info');
          options.toast(result.message, toastTone);
        } else if (result.ok === false) {
          options.toast('操作失败', 'error');
        }
        options.onResult?.(result);
      } catch (error) {
        const msg = messageOf(error);
        options.toast(`操作失败：${msg}`, 'error');
        options.onError?.(msg);
      } finally {
        busy = false;
        button.removeAttribute('aria-busy');
        button.disabled = Boolean(spec.disabled) || idleDisabled;
        button.replaceChildren(...idleNodes);
      }
    })();
  });

  return button;
}
