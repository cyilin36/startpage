/**
 * 系统层挂载：常驻设置入口与设置面板。
 *
 * 核心通过 `mountSystemLayer(deps)` 挂载，并把 `open(panel?)` / `close()` 接到
 * `host.openSettings` / `host.closeSettings`。系统层只依赖 `StartpageHost` 门面，
 * 不直接访问服务端接口，也不参与插件叠放与冲突检测。
 */
import { SYSTEM_LAYER_Z_INDEX } from '@shared';
import type { HostState, SettingsPanelId } from '@shared';
import type { SystemLayerDeps, SystemLayerHandle } from '@shared';
import { createConfirmController } from './confirm';
import type { ConfirmController } from './confirm';
import type { Panel, PanelFactory, UiContext } from './context';
import { el, gearIcon } from './dom';
import { createAboutPanel } from './panels/about';
import { createConflictsPanel } from './panels/conflicts';
import { createDataPanel } from './panels/data';
import { createPluginSettingsPanel } from './panels/plugin-settings';
import { createPluginsPanel } from './panels/plugins';
import { createRecoveryPanel } from './panels/recovery';
import { acquireStyles, releaseStyles } from './styles';
import { createToastService } from './toast';
import type { ToastService } from './toast';

interface PanelDefinition {
  id: SettingsPanelId;
  label: string;
  create: PanelFactory;
}

const PANEL_DEFS: readonly PanelDefinition[] = [
  { id: 'plugins', label: '插件管理', create: createPluginsPanel },
  { id: 'plugin-settings', label: '插件设置', create: createPluginSettingsPanel },
  { id: 'conflicts', label: '冲突', create: createConflictsPanel },
  { id: 'data', label: '数据', create: createDataPanel },
  { id: 'recovery', label: '恢复', create: createRecoveryPanel },
  { id: 'about', label: '关于', create: createAboutPanel },
];

let mountSequence = 0;

function focusableWithin(container: HTMLElement): HTMLElement[] {
  const nodes = container.querySelectorAll<HTMLElement>(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
  );
  return Array.from(nodes).filter((node) => {
    if (node.hasAttribute('disabled') || node.hasAttribute('hidden')) return false;
    if (node.getAttribute('aria-hidden') === 'true') return false;
    if (node.closest('[hidden]')) return false;
    return true;
  });
}

export function mountSystemLayer(deps: SystemLayerDeps): SystemLayerHandle {
  const { host } = deps;
  acquireStyles(document);

  const mountId = (mountSequence += 1);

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

  const toastsContainer = el('div', 'sp-toasts');
  toastsContainer.setAttribute('aria-live', 'polite');
  const toasts: ToastService = createToastService(toastsContainer);

  root.append(fab, toastsContainer);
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

  let overlay: HTMLElement | null = null;
  let dialog: HTMLElement | null = null;
  let tabs: HTMLElement | null = null;
  let content: HTMLElement | null = null;
  let confirm: ConfirmController | null = null;
  const panelContentId = `sp-tabpanel-${mountId}`;

  const panels = new Map<SettingsPanelId, Panel>();
  const tabButtons = new Map<SettingsPanelId, HTMLButtonElement>();
  const tabIds = new Map<SettingsPanelId, string>();

  let activePanelId: SettingsPanelId = 'plugins';
  let isOpen = false;
  let destroyed = false;
  let lastFocus: HTMLElement | null = null;
  let previousOverflow: string | null = null;

  const ctx: UiContext = {
    host,
    confirm: (options) => (isOpen && !destroyed && confirm ? confirm.ask(options) : Promise.resolve(false)),
    toast: (message, tone) => toasts.show(message, tone),
    refresh: () => refreshActive(),
    close: () => closeModal(),
  };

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

  function getPanel(id: SettingsPanelId): Panel {
    const existing = panels.get(id);
    if (existing) return existing;
    const definition = PANEL_DEFS.find((entry) => entry.id === id) ?? PANEL_DEFS[0];
    const panel = definition.create({
      ...ctx,
      confirm: (options) => activePanelId === id ? ctx.confirm(options) : Promise.resolve(false),
    });
    panels.set(definition.id, panel);
    return panel;
  }

  function selectPanel(id: SettingsPanelId): void {
    if (id !== activePanelId) confirm?.cancel();
    activePanelId = id;
    for (const [panelId, button] of tabButtons) {
      const selected = panelId === id;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
      button.classList.toggle('sp-tab-active', selected);
    }
    const panel = getPanel(id);
    if (content) {
      content.setAttribute('aria-labelledby', tabIds.get(id) ?? '');
      content.replaceChildren(panel.element);
    }
    const state = host.getState();
    syncChrome(state);
    panel.refresh(state);
    panel.activate?.(state);
  }

  function refreshActive(): void {
    if (destroyed) return;
    const state = host.getState();
    syncChrome(state);
    if (!isOpen) return;
    panels.get(activePanelId)?.refresh(state);
  }

  function onTabKeydown(event: KeyboardEvent): void {
    const currentIndex = PANEL_DEFS.findIndex((definition) => definition.id === activePanelId);
    let nextIndex = -1;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % PANEL_DEFS.length;
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + PANEL_DEFS.length) % PANEL_DEFS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = PANEL_DEFS.length - 1;
    }
    if (nextIndex < 0) return;
    event.preventDefault();
    const next = PANEL_DEFS[nextIndex];
    selectPanel(next.id);
    tabButtons.get(next.id)?.focus();
  }

  function onDialogKeydown(event: KeyboardEvent): void {
    if (!dialog || event.key !== 'Tab') return;
    if (confirm?.isOpen) return;
    const nodes = focusableWithin(dialog);
    if (nodes.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    }
  }

  function onDocumentKeydown(event: KeyboardEvent): void {
    if (!isOpen || destroyed) return;
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (confirm?.isOpen) {
      event.preventDefault();
      confirm.cancel();
      return;
    }
    event.preventDefault();
    closeModal();
  }

  function ensureDialog(): void {
    if (overlay) return;

    overlay = el('div', 'sp-modal-layer');
    overlay.hidden = true;
    overlay.dataset.role = 'settings-modal';

    const backdrop = el('div', 'sp-backdrop');
    backdrop.dataset.action = 'backdrop';
    backdrop.addEventListener('click', () => {
      closeModal();
    });

    dialog = el('div', 'sp-dialog');
    dialog.tabIndex = -1;
    dialog.dataset.role = 'settings-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', `sp-dialog-title-${mountId}`);
    dialog.addEventListener('keydown', onDialogKeydown);

    const header = el('div', 'sp-dialog-head');
    const title = el('h2', 'sp-dialog-title', '设置');
    title.id = `sp-dialog-title-${mountId}`;
    const closeButton = el('button', 'sp-icon-btn', '×');
    closeButton.type = 'button';
    closeButton.dataset.action = 'close-settings';
    closeButton.setAttribute('aria-label', '关闭设置');
    closeButton.title = '关闭设置（Esc）';
    closeButton.addEventListener('click', () => {
      closeModal();
    });
    header.append(title, closeButton);

    tabs = el('div', 'sp-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-orientation', 'vertical');
    tabs.setAttribute('aria-label', '设置分类');

    content = el('div', 'sp-content');
    content.id = panelContentId;
    content.setAttribute('role', 'tabpanel');
    content.tabIndex = 0;

    for (const definition of PANEL_DEFS) {
      const button = el('button', 'sp-tab', definition.label);
      button.type = 'button';
      button.id = `sp-tab-${definition.id}-${mountId}`;
      button.dataset.tab = definition.id;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', panelContentId);
      button.setAttribute('aria-selected', 'false');
      button.tabIndex = -1;
      button.addEventListener('click', () => {
        selectPanel(definition.id);
      });
      button.addEventListener('keydown', onTabKeydown);
      tabButtons.set(definition.id, button);
      tabIds.set(definition.id, button.id);
      tabs.appendChild(button);
    }

    const body = el('div', 'sp-dialog-body');
    body.append(tabs, content);

    confirm = createConfirmController();

    dialog.append(header, body, confirm.element);
    overlay.append(backdrop, dialog);
    root.appendChild(overlay);

    document.addEventListener('keydown', onDocumentKeydown);
  }

  function openModal(panel?: SettingsPanelId): void {
    if (destroyed) return;
    ensureDialog();
    if (!overlay || !dialog) return;
    const requested =
      panel && PANEL_DEFS.some((definition) => definition.id === panel) ? panel : null;
    if (!isOpen) {
      lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      previousOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      overlay.hidden = false;
      root.classList.add('sp-open');
      fab.setAttribute('aria-expanded', 'true');
      isOpen = true;
    }
    selectPanel(requested ?? activePanelId);
    if (!confirm?.isOpen) tabButtons.get(activePanelId)?.focus();
  }

  function closeModal(): void {
    if (!isOpen) return;
    isOpen = false;
    confirm?.cancel();
    if (overlay) overlay.hidden = true;
    root.classList.remove('sp-open');
    fab.setAttribute('aria-expanded', 'false');
    if (previousOverflow !== null) {
      document.documentElement.style.overflow = previousOverflow;
      previousOverflow = null;
    }
    const target = lastFocus;
    lastFocus = null;
    if (target && target.isConnected) target.focus();
    else if (fab.isConnected) fab.focus();
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    unsubscribe();
    document.removeEventListener('keydown', onDocumentKeydown);
    for (const panel of panels.values()) panel.destroy?.();
    panels.clear();
    confirm?.destroy();
    toasts.destroy();
    fabObserver?.disconnect();
    document.documentElement.style.removeProperty(occupiedWidth);
    root.remove();
    if (isOpen) {
      isOpen = false;
      if (previousOverflow !== null) {
        document.documentElement.style.overflow = previousOverflow;
      }
    }
    releaseStyles(document);
  }

  fab.addEventListener('click', () => {
    openModal();
  });

  const unsubscribe = host.subscribe((state) => {
    if (destroyed) return;
    syncChrome(state);
    if (isOpen) panels.get(activePanelId)?.refresh(state);
  });

  syncChrome(host.getState());

  return {
    open(panel?: SettingsPanelId): void {
      openModal(panel);
    },
    close(): void {
      closeModal();
    },
    destroy,
  };
}
