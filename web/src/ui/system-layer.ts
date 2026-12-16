/**
 * 系统层挂载：常驻设置入口与设置面板。
 *
 * 核心通过 `mountSystemLayer(deps)` 挂载，并把 `open(panel?)` / `close()` 接到
 * `host.openSettings` / `host.closeSettings`。系统层只依赖 `StartpageHost` 门面，
 * 不直接访问服务端接口，也不参与插件叠放与冲突检测。
 */
import { setModalOpen } from '../core/modal-stack';
import { mountSettingsChrome } from './settings-chrome';
import type { OpenSettingsOptions, SettingsPanelId, SystemLayerDeps, SystemLayerHandle } from '@shared';
import { createConfirmController } from './confirm';
import type { ConfirmController } from './confirm';
import type { Panel, PanelFactory, UiContext } from './context';
import { el } from './dom';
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
  const chrome = mountSettingsChrome(deps);
  const dialog = mountSettingsDialog(deps, chrome);
  chrome.fab.addEventListener('click', () => dialog.open());
  return { ...dialog, destroy() { dialog.destroy(); chrome.destroy(); } };
}

export function mountSettingsDialog(deps: SystemLayerDeps, { root, fab }: ReturnType<typeof mountSettingsChrome>): SystemLayerHandle {
  const { host } = deps;
  acquireStyles(document);

  const mountId = (mountSequence += 1);

  const toastsContainer = el('div', 'sp-toasts');
  toastsContainer.setAttribute('aria-live', 'polite');
  const toasts: ToastService = createToastService(toastsContainer);

  root.append(toastsContainer);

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

  function resetContentScroll(): void {
    if (!content) return;
    content.scrollTop = 0;
    content.scrollLeft = 0;
  }

  const ctx: UiContext = {
    host,
    confirm: (options) => (isOpen && !destroyed && confirm ? confirm.ask(options) : Promise.resolve(false)),
    toast: (message, tone) => toasts.show(message, tone),
    refresh: () => refreshActive(),
    close: () => closeModal(),
    resetScroll: () => resetContentScroll(),
  };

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

  function selectPanel(
    id: SettingsPanelId,
    options?: OpenSettingsOptions,
    { resetScroll = false }: { resetScroll?: boolean } = {},
  ): void {
    const panelChanged = id !== activePanelId;
    if (panelChanged) {
      confirm?.cancel();
      panels.get(activePanelId)?.deactivate?.();
    }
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
      if (panelChanged || resetScroll) {
        resetContentScroll();
      }
    }
    const state = host.getState();
    panel.refresh(state);
    panel.activate?.(state, options);
    if (panelChanged || resetScroll) {
      resetContentScroll();
    }
  }

  function refreshActive(): void {
    if (destroyed) return;
    const state = host.getState();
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

  function onEscape(event: KeyboardEvent): void {
    if (!isOpen || destroyed || root.inert) return;
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.stopPropagation();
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
    dialog.addEventListener('keydown', onEscape);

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

    document.addEventListener('keydown', onEscape);
    window.addEventListener('pagehide', closeModal);
  }

  function openModal(panel?: SettingsPanelId, options?: OpenSettingsOptions): void {
    if (destroyed) return;
    ensureDialog();
    if (!overlay || !dialog) return;
    const requested =
      panel && PANEL_DEFS.some((definition) => definition.id === panel) ? panel : null;
    const wasOpen = isOpen;
    if (!isOpen) {
      lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      previousOverflow = document.documentElement.style.overflow;
      document.documentElement.style.overflow = 'hidden';
      overlay.hidden = false;
      setModalOpen(root, true);
      fab.setAttribute('aria-expanded', 'true');
      isOpen = true;
    }
    selectPanel(requested ?? activePanelId, options, { resetScroll: !wasOpen });
    if (!confirm?.isOpen) tabButtons.get(activePanelId)?.focus();
  }

  function closeModal(): void {
    if (!isOpen) return;
    isOpen = false;
    confirm?.cancel();
    panels.get(activePanelId)?.deactivate?.();
    if (overlay) overlay.hidden = true;
    setModalOpen(root, false);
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
    document.removeEventListener('keydown', onEscape);
    window.removeEventListener('pagehide', closeModal);
    for (const panel of panels.values()) panel.destroy?.();
    panels.clear();
    confirm?.destroy();
    toasts.destroy();
    setModalOpen(root, false);
    overlay?.remove();
    toastsContainer.remove();
    if (isOpen) {
      isOpen = false;
      if (previousOverflow !== null) {
        document.documentElement.style.overflow = previousOverflow;
      }
    }
    releaseStyles(document);
  }

  const unsubscribe = host.subscribe((state) => {
    if (destroyed) return;
    if (isOpen) panels.get(activePanelId)?.refresh(state);
  });

  return {
    open(panel?: SettingsPanelId, options?: OpenSettingsOptions): void {
      openModal(panel, options);
    },
    close(): void {
      closeModal();
    },
    destroy,
  };
}
