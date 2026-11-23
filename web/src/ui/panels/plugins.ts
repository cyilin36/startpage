/**
 * 插件管理面板：有序列表、排序（按钮 + 拖动）、启用开关、重载、卸载、安装与内置插件库。
 *
 * 列表按插件 ID 做键控增量更新：状态订阅触发刷新时复用已有行元素，
 * 避免整页重建导致焦点与输入状态丢失。
 */
import { BUILTIN_PLUGINS, isBaseLayerPlugin } from '@shared';
import type { HostState, PluginRuntimeView } from '@shared';
import type { Panel, Tone, UiContext } from '../context';
import {
  el,
  formatSource,
  isBaseIdentifier,
  messageOf,
  pluginStateBadge,
  setBusy,
} from '../dom';

interface RowState {
  plugin: PluginRuntimeView;
}

interface RowRefs {
  root: HTMLLIElement;
  state: RowState;
  index: HTMLElement;
  name: HTMLElement;
  id: HTMLElement;
  chips: HTMLElement;
  meta: HTMLElement;
  error: HTMLElement;
  toggle: HTMLInputElement;
  moveUp: HTMLButtonElement;
  moveDown: HTMLButtonElement;
  reload: HTMLButtonElement;
  uninstall: HTMLButtonElement;
}

/** 将 `draggedId` 移动到 `targetId` 之前或之后，返回新顺序；输入不合法时原样返回。 */
export function reorderIds(
  ids: readonly string[],
  draggedId: string,
  targetId: string,
  after: boolean,
): string[] {
  const from = ids.indexOf(draggedId);
  if (from < 0) return [...ids];
  const rest = [...ids.slice(0, from), ...ids.slice(from + 1)];
  const targetIndex = rest.indexOf(targetId);
  if (targetIndex < 0) return [...ids];
  rest.splice(after ? targetIndex + 1 : targetIndex, 0, draggedId);
  return rest;
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

export function createPluginsPanel(ctx: UiContext): Panel {
  const { host } = ctx;

  const element = el('div', 'sp-panel sp-plugins');
  const head = el('div', 'sp-panel-head');
  const headText = el('div');
  headText.append(
    el('h3', 'sp-panel-title', '插件管理'),
    el('p', 'sp-panel-desc', '序号越大层级越高；可拖动或使用箭头调整叠放顺序。'),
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

  const list = el('ol', 'sp-plugin-list');
  list.setAttribute('aria-label', '已安装插件列表');

  // ── 安装表单 ─────────────────────────────────────────────────────────
  const installSection = el('section', 'sp-section');
  installSection.append(
    el('h4', 'sp-section-title', '安装插件'),
    el(
      'p',
      'sp-section-desc',
      '输入远程 URL 或同源相对路径。远程插件由服务端镜像到本地后装载，只允许 http/https。',
    ),
  );
  const installForm = el('form', 'sp-inline');
  installForm.dataset.role = 'install-form';
  const installInput = el('input', 'sp-input');
  installInput.type = 'text';
  installInput.inputMode = 'url';
  installInput.autocomplete = 'off';
  installInput.placeholder = 'https://example.com/plugin.js 或 /plugins/example.js';
  installInput.dataset.role = 'install-url';
  installInput.setAttribute('aria-label', '插件地址');
  const installSubmit = el('button', 'sp-btn sp-btn-primary', '安装');
  installSubmit.type = 'submit';
  installForm.append(installInput, installSubmit);
  installSection.append(installForm);

  // ── 内置插件库 ───────────────────────────────────────────────────────
  const builtinSection = el('section', 'sp-section');
  builtinSection.append(
    el('h4', 'sp-section-title', '内置插件库'),
    el('p', 'sp-section-desc', '尚未添加的内置插件可一键加入列表。'),
  );
  const builtinList = el('div', 'sp-builtin-list');
  builtinSection.append(builtinList);

  element.append(head, status, list, installSection, builtinSection);

  // ── 状态与行管理 ─────────────────────────────────────────────────────
  const rows = new Map<string, RowRefs>();
  let current: HostState = host.getState();
  let dragId: string | null = null;
  let dropTargetId: string | null = null;
  let builtinSignature = '';

  function currentOrder(): string[] {
    return [...current.plugins].sort((a, b) => a.order - b.order).map((plugin) => plugin.id);
  }

  function clearDropTarget(): void {
    if (!dropTargetId) return;
    const row = rows.get(dropTargetId);
    row?.root.classList.remove('sp-drop-target');
    row?.root.removeAttribute('data-drop');
    dropTargetId = null;
  }

  function cleanupDrag(): void {
    if (dragId) rows.get(dragId)?.root.classList.remove('sp-dragging');
    dragId = null;
    clearDropTarget();
  }

  async function applyOrder(ids: string[], successMessage: string): Promise<void> {
    setStatus('正在保存排序…', 'info');
    try {
      await host.setOrder(ids);
      setStatus(successMessage, 'success');
    } catch (error) {
      setStatus(`排序失败：${messageOf(error)}`, 'error');
    } finally {
      ctx.refresh();
    }
  }

  async function runMove(pluginId: string, delta: -1 | 1): Promise<void> {
    try {
      await host.move(pluginId, delta);
    } catch (error) {
      setStatus(`调整顺序失败：${messageOf(error)}`, 'error');
    } finally {
      ctx.refresh();
    }
  }

  async function runToggle(pluginId: string, enabled: boolean): Promise<void> {
    try {
      await host.setEnabled(pluginId, enabled);
    } catch (error) {
      setStatus(`切换启用状态失败：${messageOf(error)}`, 'error');
    } finally {
      ctx.refresh();
    }
  }

  async function runReload(plugin: PluginRuntimeView): Promise<void> {
    const name = plugin.name || plugin.id;
    setStatus(`正在重新加载「${name}」…`, 'info');
    try {
      await host.reload(plugin.id);
      setStatus(`已重新加载「${name}」。`, 'success');
    } catch (error) {
      setStatus(`重新加载失败：${messageOf(error)}`, 'error');
    } finally {
      ctx.refresh();
    }
  }

  async function runUninstall(plugin: PluginRuntimeView): Promise<void> {
    const name = plugin.name || plugin.id;
    const confirmed = await ctx.confirm({
      title: '卸载插件',
      message: `确定卸载「${name}」？卸载后其私有配置保留，可重新安装后继续使用。`,
      confirmLabel: '卸载',
      danger: true,
    });
    if (!confirmed) return;
    setStatus(`正在卸载「${name}」…`, 'info');
    try {
      await host.uninstall(plugin.id);
      setStatus(`已卸载「${name}」。`, 'success');
      ctx.toast(`已卸载 ${name}`, 'success');
    } catch (error) {
      setStatus(`卸载失败：${messageOf(error)}`, 'error');
    } finally {
      ctx.refresh();
    }
  }

  async function installSource(
    source: string,
    origin: 'url' | 'builtin',
    button: HTMLButtonElement,
    label = source,
  ): Promise<void> {
    setBusy(button, true, '安装中…');
    setStatus(`正在安装 ${label}…`, 'info');
    try {
      const result = await host.install(source);
      if (result.ok) {
        const installed = result.id ?? label;
        setStatus(`插件 ${installed} 已安装。`, 'success');
        ctx.toast(`已安装 ${label}`, 'success');
        if (origin === 'url') installInput.value = '';
      } else {
        setStatus(`安装失败：${result.error ?? '未知错误'}`, 'error');
      }
    } catch (error) {
      setStatus(`安装失败：${messageOf(error)}`, 'error');
    } finally {
      setBusy(button, false);
      ctx.refresh();
    }
  }

  installForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const source = installInput.value.trim();
    if (!source) {
      setStatus('请输入插件地址。', 'error');
      installInput.focus();
      return;
    }
    void installSource(source, 'url', installSubmit);
  });

  function createRow(plugin: PluginRuntimeView): RowRefs {
    const rowState: RowState = { plugin };
    const root = el('li', 'sp-plugin-row');
    root.dataset.pluginId = plugin.id;

    const handle = el('button', 'sp-drag-handle', '⠿');
    handle.type = 'button';
    handle.draggable = true;
    handle.dataset.action = 'drag-handle';
    handle.title = '拖动调整顺序';
    handle.setAttribute('aria-label', `拖动排序：${plugin.name || plugin.id}`);

    const index = el('span', 'sp-order');
    const main = el('div', 'sp-plugin-main');

    const titleLine = el('div', 'sp-plugin-title');
    const name = el('span', 'sp-plugin-name');
    const id = el('code', 'sp-plugin-id');
    titleLine.append(name, id);

    const chips = el('div', 'sp-chip-row');
    const meta = el('div', 'sp-plugin-meta');
    const error = el('p', 'sp-plugin-error');
    error.hidden = true;

    const actions = el('div', 'sp-plugin-actions');
    const toggleLabel = el('label', 'sp-switch');
    const toggle = el('input', 'sp-switch-input');
    toggle.type = 'checkbox';
    toggle.dataset.action = 'enable';
    const slider = el('span', 'sp-switch-slider');
    const toggleText = el('span', 'sp-switch-text', '启用');
    toggleLabel.append(toggle, slider, toggleText);

    const moveUp = el('button', 'sp-btn sp-btn-sm', '上移');
    moveUp.type = 'button';
    moveUp.dataset.action = 'move-up';
    const moveDown = el('button', 'sp-btn sp-btn-sm', '下移');
    moveDown.type = 'button';
    moveDown.dataset.action = 'move-down';
    const reload = el('button', 'sp-btn sp-btn-sm', '重载');
    reload.type = 'button';
    reload.dataset.action = 'reload';
    const uninstall = el('button', 'sp-btn sp-btn-sm sp-btn-ghost', '卸载');
    uninstall.type = 'button';
    uninstall.dataset.action = 'uninstall';

    actions.append(toggleLabel, moveUp, moveDown, reload, uninstall);
    main.append(titleLine, meta, chips, error, actions);
    root.append(handle, index, main);

    const refs: RowRefs = {
      root,
      state: rowState,
      index,
      name,
      id,
      chips,
      meta,
      error,
      toggle,
      moveUp,
      moveDown,
      reload,
      uninstall,
    };

    toggle.addEventListener('change', () => {
      void runToggle(rowState.plugin.id, toggle.checked);
    });
    moveUp.addEventListener('click', () => {
      void runMove(rowState.plugin.id, -1);
    });
    moveDown.addEventListener('click', () => {
      void runMove(rowState.plugin.id, 1);
    });
    reload.addEventListener('click', () => {
      void runReload(rowState.plugin);
    });
    uninstall.addEventListener('click', () => {
      void runUninstall(rowState.plugin);
    });

    handle.addEventListener('dragstart', (event) => {
      dragId = rowState.plugin.id;
      root.classList.add('sp-dragging');
      const transfer = (event as DragEvent).dataTransfer;
      if (transfer) {
        transfer.effectAllowed = 'move';
        try {
          transfer.setData('text/plain', dragId);
        } catch {
          /* 某些环境不允许写入 dataTransfer，忽略。 */
        }
      }
    });
    handle.addEventListener('dragend', () => {
      cleanupDrag();
    });

    root.addEventListener('dragover', (event) => {
      if (!dragId || dragId === rowState.plugin.id) return;
      if (isBaseLayerPlugin(dragId) !== rowState.plugin.baseLayer) return;
      event.preventDefault();
      const transfer = (event as DragEvent).dataTransfer;
      if (transfer) transfer.dropEffect = 'move';
      const rect = root.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      if (dropTargetId && dropTargetId !== rowState.plugin.id) clearDropTarget();
      dropTargetId = rowState.plugin.id;
      root.classList.add('sp-drop-target');
      root.setAttribute('data-drop', after ? 'after' : 'before');
    });

    root.addEventListener('dragleave', () => {
      if (dropTargetId !== rowState.plugin.id) return;
      root.classList.remove('sp-drop-target');
      root.removeAttribute('data-drop');
      dropTargetId = null;
    });

    root.addEventListener('drop', (event) => {
      if (!dragId || dragId === rowState.plugin.id) return;
      if (isBaseLayerPlugin(dragId) !== rowState.plugin.baseLayer) return;
      event.preventDefault();
      const rect = root.getBoundingClientRect();
      const after = event.clientY > rect.top + rect.height / 2;
      const previous = currentOrder();
      const next = reorderIds(previous, dragId, rowState.plugin.id, after);
      cleanupDrag();
      if (sameOrder(previous, next)) return;
      void applyOrder(next, '插件顺序已更新。');
    });

    return refs;
  }

  function refreshRow(
    row: RowRefs,
    plugin: PluginRuntimeView,
    index: number,
    plugins: readonly PluginRuntimeView[],
  ): void {
    row.state.plugin = plugin;
    row.root.classList.toggle('sp-row-disabled', !plugin.enabled);
    row.root.dataset.state = plugin.state;
    row.index.textContent = String(index + 1);
    row.name.textContent = plugin.name || plugin.id;
    row.name.title = plugin.description ?? plugin.name;
    row.id.textContent = plugin.id;

    row.chips.replaceChildren();
    for (const identifier of plugin.identifiers) {
      const modifier = isBaseIdentifier(identifier) ? ' sp-chip-base' : '';
      const navModifier = identifier === 'data.nav' ? ' sp-chip-nav' : '';
      const chip = el('span', `sp-chip${modifier}${navModifier}`, identifier);
      chip.title = isBaseIdentifier(identifier)
        ? `基础标识：${identifier}`
        : `自由标识：${identifier}`;
      row.chips.appendChild(chip);
    }
    for (const permission of plugin.permissions) {
      const chip = el('span', 'sp-chip sp-chip-perm', `权限·${permission}`);
      chip.title = `权限挂载：${permission}`;
      row.chips.appendChild(chip);
    }
    row.chips.hidden = plugin.identifiers.length === 0 && plugin.permissions.length === 0;

    row.meta.replaceChildren();
    row.meta.append(el('span', 'sp-plugin-meta-version', `v${plugin.version || '0.0.0'}`));
    const source = el('span', 'sp-chip sp-plugin-source', formatSource(plugin.source));
    source.title = plugin.source === 'builtin' ? '内置插件库' : plugin.source;
    row.meta.appendChild(source);
    if (plugin.entry) {
      const entry = el('span', 'sp-chip', plugin.entry);
      entry.title = `入口：${plugin.entry}`;
      row.meta.appendChild(entry);
    }
    if (plugin.baseLayer) {
      const base = el('span', 'sp-badge sp-badge-info', '基础层');
      base.dataset.role = 'base-layer';
      base.title = '固定位于列表最底层，扩展插件只能叠放在其上';
      row.meta.appendChild(base);
    }
    if (plugin.hasNavWriteLock) {
      const lock = el('span', 'sp-badge sp-badge-warn', 'data.nav 写权');
      lock.dataset.role = 'nav-lock';
      row.meta.appendChild(lock);
    }
    row.meta.appendChild(pluginStateBadge(plugin.state));

    row.error.hidden = !plugin.error;
    row.error.textContent = plugin.error ? `错误：${plugin.error.message}` : '';

    row.toggle.checked = plugin.baseLayer ? true : plugin.enabled;
    // 基础层插件必须保持启用，不可在界面禁用。
    row.toggle.disabled = plugin.baseLayer;
    row.toggle.setAttribute(
      'aria-label',
      `${plugin.enabled ? '禁用' : '启用'}插件 ${plugin.name || plugin.id}`,
    );

    const previous = plugins[index - 1];
    const next = plugins[index + 1];
    const sameGroup = (other: PluginRuntimeView | undefined): boolean =>
      Boolean(other) && Boolean(other?.baseLayer) === plugin.baseLayer;
    // 基础层插件固定位置，不提供排序操作。
    row.moveUp.disabled = plugin.baseLayer || !sameGroup(previous);
    row.moveDown.disabled = plugin.baseLayer || !sameGroup(next);
    row.moveUp.title = plugin.baseLayer ? '基础层内部可调整顺序' : '调整叠放顺序';
    row.moveDown.title = row.moveUp.title;
    row.moveUp.setAttribute('aria-label', `上移插件 ${plugin.name || plugin.id}`);
    row.moveDown.setAttribute('aria-label', `下移插件 ${plugin.name || plugin.id}`);
    row.reload.disabled = plugin.state === 'loading';
    row.reload.setAttribute('aria-label', `重新加载插件 ${plugin.name || plugin.id}`);
    // 基础层插件固定存在，只允许禁用，不提供卸载入口。
    row.uninstall.hidden = plugin.baseLayer;
    row.uninstall.setAttribute('aria-label', `卸载插件 ${plugin.name || plugin.id}`);
  }

  function refreshBuiltins(state: HostState): void {
    const installed = new Set(state.plugins.map((plugin) => plugin.id));
    const missing = BUILTIN_PLUGINS.filter((plugin) => !installed.has(plugin.id));
    const signature = missing.map((plugin) => plugin.id).join(',');
    if (signature === builtinSignature) return;
    builtinSignature = signature;
    builtinList.replaceChildren();
    if (missing.length === 0) {
      builtinList.appendChild(el('p', 'sp-muted', '全部内置插件均已添加。'));
      return;
    }
    for (const builtin of missing) {
      const card = el('div', 'sp-builtin-card');
      card.dataset.builtinId = builtin.id;
      const name = el('div', 'sp-builtin-name', builtin.name);
      const description = el('p', 'sp-builtin-desc', builtin.description);
      const add = el('button', 'sp-btn sp-btn-sm', '添加');
      add.type = 'button';
      add.dataset.action = 'install-builtin';
      add.setAttribute('aria-label', `添加内置插件 ${builtin.name}`);
      add.addEventListener('click', () => {
        void installSource(`builtin:${builtin.id}`, 'builtin', add, builtin.name);
      });
      card.append(name, description, add);
      builtinList.appendChild(card);
    }
  }

  function refresh(state: HostState): void {
    current = state;
    const plugins = [...state.plugins].sort((a, b) => a.order - b.order);
    const seen = new Set<string>();
    plugins.forEach((plugin, index) => {
      seen.add(plugin.id);
      let row = rows.get(plugin.id);
      if (!row) {
        row = createRow(plugin);
        rows.set(plugin.id, row);
      }
      refreshRow(row, plugin, index, plugins);
    });
    for (const [id, row] of rows) {
      if (seen.has(id)) continue;
      row.root.remove();
      rows.delete(id);
    }
    plugins.forEach((plugin, index) => {
      const row = rows.get(plugin.id);
      if (!row) return;
      const target = list.children[index] ?? null;
      if (target !== row.root) list.insertBefore(row.root, target);
    });
    refreshBuiltins(state);
  }

  return {
    element,
    activate(state: HostState): void {
      refresh(state);
    },
    refresh,
    destroy(): void {
      cleanupDrag();
      rows.clear();
    },
  };
}
