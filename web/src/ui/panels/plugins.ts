/**
 * 插件管理面板：有序列表、排序（按钮 + 拖动）、启用开关、重启、卸载、安装与内置插件库。
 *
 * 列表按插件 ID 做键控增量更新：状态订阅触发刷新时复用已有行元素，
 * 避免整页重建导致焦点与输入状态丢失。
 */
import { BUILTIN_PLUGINS, isBaseLayerPlugin, isRepositorySource, originKindLabel, truncate } from '@shared';
import type { HostState, PluginArchiveUpload, PluginRuntimeView, RepositoryPreview } from '@shared';
import { createPluginActionButton } from '../action-button';
import type { Panel, Tone, UiContext } from '../context';
import {
  el,
  formatSource,
  formatTime,
  isBaseIdentifier,
  messageOf,
  setAttrs,
  setBusy,
} from '../dom';
import { createInstallNotice, prerequisiteDetails, refreshPrerequisiteStates } from '../prerequisites';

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
  info: HTMLElement;
  infoSignature?: string;
  meta: HTMLElement;
  error: HTMLElement;
  toggle: HTMLInputElement;
  settingsBtn: HTMLButtonElement;
  moveUp: HTMLButtonElement;
  moveDown: HTMLButtonElement;
  update: HTMLButtonElement;
  reload: HTMLButtonElement;
  uninstall: HTMLButtonElement;
  customActions: HTMLElement;
  customActionsSignature?: string;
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

function uploadIcon(): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  setAttrs(svg, {
    viewBox: '0 0 24 24',
    width: 16,
    height: 16,
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': 1.8,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  const tray = document.createElementNS(NS, 'path');
  tray.setAttribute('d', 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4');
  const arrow = document.createElementNS(NS, 'polyline');
  arrow.setAttribute('points', '17 8 12 3 7 8');
  const stem = document.createElementNS(NS, 'line');
  setAttrs(stem, { x1: 12, y1: 3, x2: 12, y2: 15 });
  svg.append(tray, arrow, stem);
  return svg;
}

export function createPluginsPanel(ctx: UiContext): Panel {
  const { host } = ctx;

  const element = el('div', 'sp-panel sp-plugins');
  const head = el('div', 'sp-panel-head');
  const headText = el('div');
  headText.append(
    el('h3', 'sp-panel-title', '插件管理'),
    el('p', 'sp-panel-desc', '背景、搜索、导航和登录页固定在底层且不可卸载，平时可自由开关（安全模式始终可拉起兜底）。扩展插件可调整顺序，序号越大优先级越高。'),
  );
  const sortToggle = el('div', 'sp-sort-toggle');
  sortToggle.setAttribute('role', 'group');
  sortToggle.setAttribute('aria-label', '列表排序方向');
  const sortDescButton = el('button', 'sp-sort-btn', '倒序');
  sortDescButton.type = 'button';
  sortDescButton.dataset.action = 'sort-desc';
  sortDescButton.title = '按序号倒序显示：列表顶部为最高层';
  const sortAscButton = el('button', 'sp-sort-btn', '正序');
  sortAscButton.type = 'button';
  sortAscButton.dataset.action = 'sort-asc';
  sortAscButton.title = '按序号正序显示：列表底部为最高层';
  sortToggle.append(sortDescButton, sortAscButton);
  head.append(headText, sortToggle);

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
      '输入插件脚本地址或 git 仓库地址（支持直接粘贴 GitHub/GitLab 分支页面链接或末尾 #引用）。仓库根目录需提供 startpage-plugins.json，拉取后可勾选安装；单文件插件地址以 .js 或 .mjs 结尾。',
    ),
  );
  const installForm = el('form', 'sp-inline');
  installForm.dataset.role = 'install-form';
  const installInput = el('input', 'sp-input');
  installInput.type = 'text';
  installInput.inputMode = 'url';
  installInput.autocomplete = 'off';
  installInput.placeholder = 'https://github.com/user/startpage-plugins（支持 /tree/分支 或 #分支）或 .js 地址';
  installInput.dataset.role = 'install-url';
  installInput.setAttribute('aria-label', '插件地址');
  const installSubmit = el('button', 'sp-btn sp-btn-primary', '安装');
  installSubmit.type = 'submit';
  installForm.append(installInput, installSubmit);

  // 压缩包上传：支持点击卡片或拖放 .zip / .tar.gz / .tgz / .tar。
  const uploadRow = el('div', 'sp-upload-row');
  uploadRow.dataset.role = 'upload-archive-dropzone';
  const uploadInput = el('input');
  uploadInput.type = 'file';
  uploadInput.hidden = true;
  uploadInput.accept = '.zip,.tar.gz,.tgz,.tar,application/zip,application/gzip,application/x-tar';
  uploadInput.dataset.role = 'upload-archive-input';
  uploadInput.setAttribute('aria-label', '选择插件压缩包');

  const uploadMain = el('div', 'sp-upload-main');
  const uploadIconBox = el('span', 'sp-upload-icon');
  uploadIconBox.appendChild(uploadIcon());
  const uploadText = el('div', 'sp-upload-text');
  uploadText.append(
    el('span', 'sp-upload-title', '上传插件压缩包'),
    el(
      'p',
      'sp-upload-hint',
      '支持 .zip / .tar.gz / .tgz / .tar，拖放到此处即可安装（单插件或仓库包，同 ID 自动覆盖）',
    ),
  );
  uploadMain.append(uploadIconBox, uploadText);

  const uploadButton = el('button', 'sp-btn sp-btn-sm', '选择文件');
  uploadButton.type = 'button';
  uploadButton.dataset.action = 'upload-archive';
  uploadRow.append(uploadInput, uploadMain, uploadButton);

  // 仓库预览：拉取成功后展示插件清单，由用户勾选安装。
  const repoPreview = el('div', 'sp-repo-preview');
  repoPreview.dataset.role = 'repo-preview';
  repoPreview.hidden = true;
  installSection.append(installForm, uploadRow, repoPreview);

  // ── 内置插件库 ───────────────────────────────────────────────────────
  const builtinSection = el('section', 'sp-section');
  builtinSection.append(
    el('h4', 'sp-section-title', '内置插件库'),
    el('p', 'sp-section-desc', '尚未添加的内置插件可一键加入列表。'),
  );
  const builtinList = el('div', 'sp-builtin-list');
  builtinSection.append(builtinList);

  const installNotice = createInstallNotice();
  element.append(head, status, list, installSection, builtinSection, installNotice.element);

  // ── 状态与行管理 ─────────────────────────────────────────────────────
  const rows = new Map<string, RowRefs>();
  const updating = new Set<string>();
  let current: HostState = host.getState();
  let installedById = new Map(current.plugins.map((plugin) => [plugin.id, plugin]));
  let dragId: string | null = null;
  let dropTargetId: string | null = null;
  let builtinSignature = '';
  let activePreview: RepositoryPreview | null = null;
  let activeUpload: PluginArchiveUpload | null = null;
  const repoSelection = new Set<string>();
  let installGeneration = 0;

  /** 列表显示方向：默认倒序，顶部为最高层；仅影响显示，不改变层级。 */
  let sortDesc = true;

  function sortedAscending(plugins: readonly PluginRuntimeView[]): PluginRuntimeView[] {
    return [...plugins].sort((a, b) => a.order - b.order);
  }

  function displayPlugins(plugins: readonly PluginRuntimeView[]): PluginRuntimeView[] {
    const ascending = sortedAscending(plugins);
    return sortDesc ? ascending.reverse() : ascending;
  }

  function currentOrder(): string[] {
    return displayPlugins(current.plugins).map((plugin) => plugin.id);
  }

  function syncSortToggle(): void {
    sortDescButton.classList.toggle('sp-sort-btn-active', sortDesc);
    sortAscButton.classList.toggle('sp-sort-btn-active', !sortDesc);
    sortDescButton.setAttribute('aria-pressed', String(sortDesc));
    sortAscButton.setAttribute('aria-pressed', String(!sortDesc));
  }

  function setSortDirection(desc: boolean): void {
    if (sortDesc === desc) return;
    sortDesc = desc;
    syncSortToggle();
    ctx.refresh();
  }

  sortDescButton.addEventListener('click', () => setSortDirection(true));
  sortAscButton.addEventListener('click', () => setSortDirection(false));
  syncSortToggle();

  function clearDropTarget(): void {
    if (!dropTargetId) return;
    const row = rows.get(dropTargetId);
    row?.root.removeAttribute('data-drop');
    dropTargetId = null;
  }

  function cleanupDrag(): void {
    if (dragId) rows.get(dragId)?.root.classList.remove('sp-dragging');
    dragId = null;
    clearDropTarget();
  }

  async function applyOrder(displayIds: string[], successMessage: string): Promise<void> {
    // 显示顺序可能为倒序，写入服务端的始终是序号递增的层级顺序。
    const ids = sortDesc ? [...displayIds].reverse() : displayIds;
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

  async function runToggle(plugin: PluginRuntimeView, enabled: boolean): Promise<void> {
    try {
      await host.setEnabled(plugin.id, enabled);
      setStatus(`已${enabled ? '启用' : '禁用'}「${plugin.name || plugin.id}」。`, 'success');
    } catch (error) {
      setStatus(`切换启用状态失败：${messageOf(error)}`, 'error');
    } finally {
      ctx.refresh();
    }
  }

  async function runUpdate(plugin: PluginRuntimeView): Promise<void> {
    if (updating.has(plugin.id)) return;
    updating.add(plugin.id);
    ctx.refresh();
    const name = plugin.name || plugin.id;
    setStatus(`正在更新「${name}」…`, 'info');
    try {
      const result = await host.updatePlugin(plugin.id);
      if (!result.ok) {
        setStatus(`更新失败：${result.error ?? '未知错误'}`, 'error');
        return;
      }
      const changed = result.fromVersion && result.toVersion && result.fromVersion !== result.toVersion;
      const versionNote = changed
        ? `：v${result.fromVersion} → v${result.toVersion}`
        : result.toVersion
          ? `（v${result.toVersion}）`
          : '';
      setStatus(`已更新「${name}」${versionNote}。`, 'success');
      ctx.toast(`已更新 ${name}`, 'success');
    } catch (error) {
      setStatus(`更新失败：${messageOf(error)}`, 'error');
    } finally {
      updating.delete(plugin.id);
      ctx.refresh();
    }
  }

  async function runReload(plugin: PluginRuntimeView): Promise<void> {
    const name = plugin.name || plugin.id;
    setStatus(`正在重启「${name}」…`, 'info');
    try {
      await host.reload(plugin.id);
      setStatus(`已重启「${name}」。`, 'success');
    } catch (error) {
      setStatus(`重启失败：${messageOf(error)}`, 'error');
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
    const generation = beginInstallAction();
    setBusy(button, true, '安装中…');
    setStatus(`正在安装 ${label}…`, 'info');
    try {
      const result = await host.install(source);
      if (generation !== installGeneration) return;
      if (result.ok) {
        const installed = result.id ?? label;
        setStatus(`插件 ${installed} 已安装。`, 'success');
        if (result.id) installNotice.show([result.id], host.getState().plugins);
        ctx.toast(`已安装 ${label}`, 'success');
      } else {
        setStatus(`安装失败：${result.error ?? '未知错误'}`, 'error');
      }
    } catch (error) {
      if (generation === installGeneration) setStatus(`安装失败：${messageOf(error)}`, 'error');
    } finally {
      if (origin === 'builtin' || generation === installGeneration) setBusy(button, false);
      if (generation === installGeneration) {
        installInput.value = '';
        ctx.refresh();
      }
    }
  }

  function clearRepositoryPreview(): void {
    activePreview = null;
    activeUpload = null;
    repoSelection.clear();
    repoPreview.replaceChildren();
    repoPreview.hidden = true;
  }

  function beginInstallAction(): number {
    clearRepositoryPreview();
    setBusy(installSubmit, false);
    setBusy(uploadButton, false);
    uploadRow.classList.remove('sp-upload-row-busy');
    return ++installGeneration;
  }

  function resetInstallForm(): void {
    beginInstallAction();
    installInput.value = '';
    uploadInput.value = '';
    status.textContent = '';
    status.hidden = true;
  }

  interface PreviewCandidateView {
    id?: string;
    entryPath: string;
    info: RepositoryPreview['plugins'][number]['info'];
    installed: boolean;
    installedVersion?: string;
    updateAvailable: boolean;
  }

  function previewBody(candidate: PreviewCandidateView, allowOverwrite = false): HTMLElement {
    const body = el('div', 'sp-repo-item-main');
    const titleLine = el('div', 'sp-repo-item-title');
    titleLine.append(el('span', 'sp-repo-item-name', candidate.info.name ?? candidate.id ?? candidate.entryPath));
    if (candidate.id) {
      titleLine.append(el('code', 'sp-plugin-id', candidate.id));
    }
    titleLine.append(
      el('span', 'sp-chip sp-plugin-meta-version', `v${candidate.info.version ?? '0.0.0'}`),
    );
    body.append(titleLine);
    if (candidate.info.description) {
      body.append(el('p', 'sp-repo-item-desc', candidate.info.description));
    }
    const meta = el('div', 'sp-repo-item-meta');
    if (candidate.info.author) {
      meta.append(el('span', 'sp-plugin-info-item', `作者：${candidate.info.author}`));
    }
    if (candidate.info.license) {
      meta.append(el('span', 'sp-plugin-info-item', `许可：${candidate.info.license}`));
    }
    if (candidate.info.homepage && /^https?:\/\//i.test(candidate.info.homepage)) {
      const link = el('a', 'sp-plugin-link', '主页');
      link.href = candidate.info.homepage;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      meta.append(link);
    }
    if (candidate.installed) {
      const badge = el(
        'span',
        'sp-badge sp-badge-info',
        candidate.updateAvailable ? '可更新' : allowOverwrite ? '已安装（可覆盖）' : '已安装',
      );
      if (candidate.installedVersion) badge.title = `已安装 v${candidate.installedVersion}`;
      meta.append(badge);
    }
    meta.append(el('code', 'sp-plugin-version', candidate.entryPath));
    body.append(meta);
    if (candidate.info.prerequisites?.length) {
      body.append(prerequisiteDetails(candidate.info.prerequisites, installedById));
    }
    return body;
  }

  function renderCandidateSelection(options: {
    head: HTMLElement;
    candidates: readonly PreviewCandidateView[];
    allowOverwrite: boolean;
    emptyText: string;
    onInstall: (button: HTMLButtonElement) => void;
  }): void {
    repoSelection.clear();
    repoPreview.replaceChildren();
    repoPreview.hidden = false;

    const list = el('div', 'sp-repo-list');
    list.setAttribute('aria-label', '候选插件列表');
    const installSelected = el('button', 'sp-btn sp-btn-primary', '安装所选');
    installSelected.type = 'button';
    installSelected.dataset.action = 'install-selected';
    installSelected.disabled = true;

    const syncInstallState = (): void => {
      installSelected.disabled = repoSelection.size === 0;
      installSelected.textContent =
        repoSelection.size > 0 ? `安装所选（${repoSelection.size}）` : '安装所选';
    };

    for (const candidate of options.candidates) {
      const locked = candidate.installed && !options.allowOverwrite;
      const item = el('label', 'sp-repo-item');
      item.dataset.entryPath = candidate.entryPath;
      if (locked) item.classList.add('sp-repo-item-installed');

      const check = el('input', 'sp-repo-check');
      check.type = 'checkbox';
      check.value = candidate.entryPath;
      check.dataset.role = 'repo-select';
      check.disabled = locked;
      check.setAttribute('aria-label', `选择插件 ${candidate.info.name ?? candidate.id ?? candidate.entryPath}`);
      check.addEventListener('change', () => {
        if (check.checked) repoSelection.add(candidate.entryPath);
        else repoSelection.delete(candidate.entryPath);
        syncInstallState();
      });
      item.append(check, previewBody(candidate, options.allowOverwrite));
      list.append(item);
    }

    const cancel = el('button', 'sp-btn sp-btn-ghost sp-btn-sm', '取消');
    cancel.type = 'button';
    cancel.dataset.action = 'cancel-repo';
    cancel.addEventListener('click', resetInstallForm);

    const actions = el('div', 'sp-repo-actions');
    actions.append(installSelected, cancel);
    repoPreview.append(options.head, list, actions);

    installSelected.addEventListener('click', () => options.onInstall(installSelected));
    if (options.candidates.length === 0) {
      repoPreview.append(el('p', 'sp-muted', options.emptyText));
    }
  }

  function renderRepositoryPreview(preview: RepositoryPreview): void {
    activeUpload = null;
    activePreview = preview;
    const head = el('div', 'sp-repo-head');
    const headText = el('div', 'sp-repo-head-text');
    const titleLine = el('div', 'sp-repo-title-line');
    titleLine.append(
      el('span', 'sp-repo-name', preview.repository.name ?? preview.repository.url),
      el('span', 'sp-chip sp-plugin-meta-version', `commit ${preview.repository.commit.slice(0, 8)}`),
    );
    if (preview.repository.ref) {
      titleLine.append(el('span', 'sp-chip', `引用 ${preview.repository.ref}`));
    }
    headText.append(titleLine);
    if (preview.repository.description) {
      headText.append(el('p', 'sp-repo-desc', preview.repository.description));
    }
    const repoLink = el('a', 'sp-plugin-link sp-repo-link', truncate(preview.repository.url, 64));
    repoLink.href = preview.repository.url;
    repoLink.target = '_blank';
    repoLink.rel = 'noopener noreferrer';
    head.append(headText, repoLink);

    renderCandidateSelection({
      head,
      candidates: preview.plugins,
      allowOverwrite: false,
      emptyText: '该仓库没有可安装的插件。',
      onInstall: (button) => {
        void runRepositoryInstall(button);
      },
    });
  }

  function renderArchivePreview(upload: PluginArchiveUpload): void {
    activePreview = null;
    activeUpload = upload;
    const head = el('div', 'sp-repo-head');
    const headText = el('div', 'sp-repo-head-text');
    const titleLine = el('div', 'sp-repo-title-line');
    titleLine.append(
      el('span', 'sp-repo-name', upload.name ?? upload.archiveName),
      el('span', 'sp-chip sp-plugin-meta-version', upload.archiveHash.slice(0, 8)),
    );
    headText.append(titleLine);
    if (upload.description) {
      headText.append(el('p', 'sp-repo-desc', upload.description));
    }
    head.append(headText);

    renderCandidateSelection({
      head,
      candidates: upload.plugins,
      allowOverwrite: true,
      emptyText: '该压缩包没有可安装的插件。',
      onInstall: (button) => {
        void runArchiveInstall(button);
      },
    });
  }

  async function loadRepositoryPreview(source: string): Promise<void> {
    const generation = beginInstallAction();
    setBusy(installSubmit, true, '拉取中…');
    setStatus('正在拉取仓库并解析索引…', 'info');
    try {
      const preview = await host.previewRepository(source);
      if (generation !== installGeneration) return;
      renderRepositoryPreview(preview);
      setStatus(`仓库拉取成功，共 ${preview.plugins.length} 个插件，请勾选后安装。`, 'success');
    } catch (error) {
      if (generation !== installGeneration) return;
      const detail = messageOf(error);
      const hint = detail.includes('startpage-plugins.json')
        ? '。仓库根目录需提供 startpage-plugins.json；单文件插件请使用以 .js 或 .mjs 结尾的地址。'
        : '';
      setStatus(`拉取仓库失败：${detail}${hint}`, 'error');
    } finally {
      if (generation === installGeneration) setBusy(installSubmit, false);
    }
  }

  async function runRepositoryInstall(button: HTMLButtonElement): Promise<void> {
    if (!activePreview) return;
    const entryPaths = [...repoSelection];
    if (entryPaths.length === 0) {
      setStatus('请先勾选要安装的插件。', 'error');
      return;
    }
    setBusy(button, true, '安装中…');
    setStatus('正在安装所选插件…', 'info');
    const generation = ++installGeneration;
    try {
      const result = await host.installRepository(activePreview, entryPaths);
      if (generation !== installGeneration) return;
      if (result.errors.length > 0) {
        setStatus(`部分插件安装失败：${result.errors.join('；')}`, 'error');
      } else {
        setStatus(`已安装 ${result.installed.length} 个插件。`, 'success');
        ctx.toast(`已安装 ${result.installed.length} 个插件`, 'success');
      }
      if (result.installed.length > 0) {
        installNotice.show(result.installed, host.getState().plugins);
      }
      ctx.refresh();
    } catch (error) {
      if (generation === installGeneration) setStatus(`安装失败：${messageOf(error)}`, 'error');
    } finally {
      if (generation === installGeneration) {
        clearRepositoryPreview();
        installInput.value = '';
      }
    }
  }

  async function runArchiveInstall(button: HTMLButtonElement): Promise<void> {
    if (!activeUpload || !host.installUploadedPlugins) return;
    const entryPaths = [...repoSelection];
    if (entryPaths.length === 0) {
      setStatus('请先勾选要安装的插件。', 'error');
      return;
    }
    setBusy(button, true, '安装中…');
    setStatus('正在装载所选插件…', 'info');
    const generation = ++installGeneration;
    try {
      const result = await host.installUploadedPlugins(activeUpload, entryPaths);
      if (generation !== installGeneration) return;
      if (result.errors.length > 0 && result.installed.length === 0) {
        setStatus(`安装失败：${result.errors.join('；')}`, 'error');
      } else if (result.errors.length > 0) {
        setStatus(`已安装 ${result.installed.length} 个插件，部分失败：${result.errors.join('；')}`, 'error');
      } else {
        setStatus(`已安装 ${result.installed.length} 个插件。`, 'success');
        ctx.toast(`已安装 ${result.installed.length} 个插件`, 'success');
      }
      if (result.installed.length > 0) {
        installNotice.show(result.installed, host.getState().plugins);
      }
      ctx.refresh();
    } catch (error) {
      if (generation === installGeneration) setStatus(`安装失败：${messageOf(error)}`, 'error');
    } finally {
      if (generation === installGeneration) {
        clearRepositoryPreview();
        uploadInput.value = '';
      }
    }
  }

  async function handleArchiveUpload(file: File): Promise<void> {
    if (!host.uploadPluginArchive || !host.installUploadedPlugins) {
      setStatus('当前环境不支持上传插件压缩包。', 'error');
      return;
    }
    const generation = beginInstallAction();
    setBusy(uploadButton, true, '解析中…');
    uploadRow.classList.add('sp-upload-row-busy');
    setStatus(`正在上传并解析 ${file.name}…`, 'info');
    try {
      const upload = await host.uploadPluginArchive(file);
      if (generation !== installGeneration) return;
      if (upload.plugins.length === 0) {
        setStatus('压缩包中未发现可安装的插件。', 'error');
        return;
      }
      if (upload.plugins.length === 1) {
        setBusy(uploadButton, true, '装载中…');
        const result = await host.installUploadedPlugins(upload, [upload.plugins[0]!.entryPath]);
        if (generation !== installGeneration) return;
        if (result.errors.length > 0 && result.installed.length === 0) {
          setStatus(`安装失败：${result.errors.join('；')}`, 'error');
        } else if (result.installed.length > 0) {
          const pluginId = result.installed[0]!;
          setStatus(`插件 ${pluginId} 已安装并加载。`, 'success');
          installNotice.show(result.installed, host.getState().plugins);
          ctx.toast(`已安装 ${pluginId}`, 'success');
        }
        ctx.refresh();
        return;
      }
      renderArchivePreview(upload);
      setStatus(`压缩包解析成功，共 ${upload.plugins.length} 个插件，请勾选后安装。`, 'success');
    } catch (error) {
      if (generation === installGeneration) setStatus(`上传解析失败：${messageOf(error)}`, 'error');
    } finally {
      if (generation === installGeneration) {
        setBusy(uploadButton, false);
        uploadRow.classList.remove('sp-upload-row-busy');
        uploadInput.value = '';
      }
    }
  }

  uploadButton.addEventListener('click', (event) => {
    event.stopPropagation();
    uploadInput.click();
  });

  uploadRow.addEventListener('click', () => {
    if (!uploadButton.disabled) uploadInput.click();
  });

  uploadInput.addEventListener('change', () => {
    const file = uploadInput.files?.[0];
    if (file) void handleArchiveUpload(file);
  });

  uploadRow.addEventListener('dragover', (event) => {
    if (dragId) return;
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    uploadRow.classList.add('sp-upload-row-dragover');
  });

  uploadRow.addEventListener('dragleave', () => {
    uploadRow.classList.remove('sp-upload-row-dragover');
  });

  uploadRow.addEventListener('drop', (event) => {
    if (dragId) return;
    uploadRow.classList.remove('sp-upload-row-dragover');
    const file = event.dataTransfer?.files?.[0];
    if (!file) return;
    event.preventDefault();
    void handleArchiveUpload(file);
  });

  installInput.addEventListener('input', () => {
    beginInstallAction();
    status.hidden = true;
  });

  installForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const source = installInput.value.trim();
    if (!source) {
      setStatus('请输入插件或仓库地址。', 'error');
      installInput.focus();
      return;
    }
    if (isRepositorySource(source)) {
      void loadRepositoryPreview(source);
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
    // 基础层插件顺序固定，不提供拖动排序。
    handle.draggable = !plugin.baseLayer;
    handle.disabled = plugin.baseLayer;
    handle.dataset.action = 'drag-handle';
    handle.title = plugin.baseLayer ? '基础层插件顺序固定，不可排序' : '拖动调整顺序';
    handle.setAttribute(
      'aria-label',
      plugin.baseLayer
        ? `基础层插件 ${plugin.name || plugin.id}，顺序固定`
        : `拖动排序：${plugin.name || plugin.id}`,
    );

    const index = el('span', 'sp-order');
    const main = el('div', 'sp-plugin-main');

    const titleLine = el('div', 'sp-plugin-title');
    const name = el('span', 'sp-plugin-name');
    const id = el('code', 'sp-plugin-id');
    titleLine.append(name, id);

    const info = el('div', 'sp-plugin-info');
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

    const settingsBtn = el('button', 'sp-btn sp-btn-sm', '设置');
    settingsBtn.type = 'button';
    settingsBtn.dataset.action = 'open-plugin-settings';
    const moveUp = el('button', 'sp-btn sp-btn-sm', '上移');
    moveUp.type = 'button';
    moveUp.dataset.action = 'move-up';
    const moveDown = el('button', 'sp-btn sp-btn-sm', '下移');
    moveDown.type = 'button';
    moveDown.dataset.action = 'move-down';
    const update = el('button', 'sp-btn sp-btn-sm', '更新');
    update.type = 'button';
    update.dataset.action = 'update';
    update.title = '按安装来源重新拉取并更新';
    const reload = el('button', 'sp-btn sp-btn-sm', '重启');
    reload.type = 'button';
    reload.dataset.action = 'reload';
    reload.title = '重新创建插件实例；仓库代码更新请使用「更新」';
    const uninstall = el('button', 'sp-btn sp-btn-sm sp-btn-ghost', '卸载');
    uninstall.type = 'button';
    uninstall.dataset.action = 'uninstall';
    const customActions = el('div', 'sp-plugin-custom-actions');
    customActions.hidden = true;

    actions.append(toggleLabel, settingsBtn, moveUp, moveDown, update, reload, uninstall, customActions);
    main.append(titleLine, info, meta, chips, error, actions);
    root.append(handle, index, main);

    const refs: RowRefs = {
      root,
      state: rowState,
      index,
      name,
      id,
      chips,
      info,
      meta,
      error,
      toggle,
      settingsBtn,
      moveUp,
      moveDown,
      update,
      reload,
      uninstall,
      customActions,
    };

    toggle.addEventListener('change', () => {
      void runToggle(rowState.plugin, toggle.checked);
    });
    settingsBtn.addEventListener('click', () => {
      host.openSettings('plugin-settings', { pluginId: rowState.plugin.id });
    });
    moveUp.addEventListener('click', () => {
      // 倒序显示时，「上移」意味着层级升高（序号增大）。
      void runMove(rowState.plugin.id, sortDesc ? 1 : -1);
    });
    moveDown.addEventListener('click', () => {
      void runMove(rowState.plugin.id, sortDesc ? -1 : 1);
    });
    update.addEventListener('click', () => {
      void runUpdate(rowState.plugin);
    });
    reload.addEventListener('click', () => {
      void runReload(rowState.plugin);
    });
    uninstall.addEventListener('click', () => {
      void runUninstall(rowState.plugin);
    });

    handle.addEventListener('dragstart', (event) => {
      if (rowState.plugin.baseLayer) {
        event.preventDefault();
        return;
      }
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
      root.setAttribute('data-drop', after ? 'after' : 'before');
    });

    root.addEventListener('dragleave', () => {
      if (dropTargetId !== rowState.plugin.id) return;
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

  function refreshInfo(row: RowRefs, info: PluginRuntimeView['info']): void {
    // 宿主快照可能是新对象。声明不变时仅刷新前置状态，避免替换正在聚焦的链接。
    const signature = JSON.stringify(info ?? null);
    if (row.infoSignature === signature) {
      if (info?.prerequisites?.length) refreshPrerequisiteStates(row.info, installedById);
      return;
    }
    row.infoSignature = signature;
    row.info.replaceChildren();
    if (info?.description) {
      row.info.append(el('p', 'sp-plugin-desc', info.description));
    }
    const infoLine = el('div', 'sp-plugin-info-line');
    if (info?.author) {
      infoLine.append(el('span', 'sp-plugin-info-item', `作者：${info.author}`));
    }
    if (info?.license) {
      infoLine.append(el('span', 'sp-plugin-info-item', `许可：${info.license}`));
    }
    for (const tag of info?.tags ?? []) {
      infoLine.append(el('span', 'sp-chip sp-chip-tag', tag));
    }
    if (info?.homepage && /^https?:\/\//i.test(info.homepage)) {
      const link = el('a', 'sp-plugin-link', '主页');
      link.href = info.homepage;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.title = info.homepage;
      infoLine.append(link);
    }
    if (infoLine.childElementCount > 0) row.info.append(infoLine);
    if (info?.prerequisites?.length) {
      row.info.append(prerequisiteDetails(info.prerequisites, installedById));
    }
    row.info.hidden = row.info.childElementCount === 0;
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
    row.index.textContent = String(plugin.order + 1);
    row.name.textContent = plugin.name || plugin.id;
    row.name.title = plugin.description ?? plugin.name;
    row.id.textContent = plugin.id;
    refreshInfo(row, plugin.info);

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
    const origin = plugin.origin;
    if (origin) {
      const kind = el(
        'span',
        `sp-badge ${origin.kind === 'git' || origin.kind === 'upload' ? 'sp-badge-info' : 'sp-badge-neutral'}`,
        originKindLabel(origin),
      );
      kind.dataset.role = 'plugin-origin';
      kind.title =
        origin.kind === 'git' && origin.repo
          ? `${origin.repo}${origin.ref ? `#${origin.ref}` : ''}`
          : origin.source;
      row.meta.appendChild(kind);
      if (origin.kind === 'git' && origin.commit) {
        const commit = el('span', 'sp-chip sp-plugin-version', `commit ${origin.commit.slice(0, 8)}`);
        commit.title = `安装提交：${origin.commit}`;
        row.meta.appendChild(commit);
      }
      const stamp = origin.updatedAt ?? origin.installedAt;
      if (stamp) {
        row.meta.appendChild(
          el(
            'span',
            'sp-plugin-meta-time',
            `${origin.updatedAt ? '更新于' : '安装于'} ${formatTime(stamp)}`,
          ),
        );
      }
    }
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
      const lock = el('span', 'sp-badge sp-badge-info', 'data.nav 读写');
      lock.dataset.role = 'nav-lock';
      row.meta.appendChild(lock);
    }

    row.error.hidden = !plugin.error;
    row.error.textContent = plugin.error ? `错误：${plugin.error.message}` : '';

    row.toggle.checked = plugin.enabled;
    row.toggle.disabled = false;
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
    row.moveUp.title = plugin.baseLayer ? '基础层插件顺序固定，不可排序' : '调整叠放顺序';
    row.moveDown.title = row.moveUp.title;
    row.moveUp.setAttribute('aria-label', `上移插件 ${plugin.name || plugin.id}`);
    row.moveDown.setAttribute('aria-label', `下移插件 ${plugin.name || plugin.id}`);
    const updatable = origin
      ? origin.kind === 'git' || origin.kind === 'url'
      : !plugin.baseLayer && /^https?:\/\//i.test(plugin.source);
    row.update.hidden = !updatable;
    row.update.disabled = plugin.state === 'loading' || updating.has(plugin.id);
    row.update.setAttribute('aria-label', `更新插件 ${plugin.name || plugin.id}`);
    row.reload.disabled = plugin.state === 'loading';
    row.reload.setAttribute('aria-label', `重启插件 ${plugin.name || plugin.id}`);
    row.settingsBtn.hidden = !plugin.hasSettings;
    row.settingsBtn.setAttribute('aria-label', `设置插件 ${plugin.name || plugin.id}`);
    // 基础层插件固定存在，不可卸载。
    row.uninstall.hidden = plugin.baseLayer;
    row.uninstall.setAttribute('aria-label', `卸载插件 ${plugin.name || plugin.id}`);

    const rowActions = (plugin.actions ?? []).filter(
      (action) => !action.placements || action.placements.includes('plugins-row'),
    );
    const actionsSig = JSON.stringify({ enabled: plugin.enabled, actions: rowActions });
    if (row.customActionsSignature !== actionsSig) {
      row.customActionsSignature = actionsSig;
      row.customActions.replaceChildren(
        ...rowActions.map((spec) =>
          createPluginActionButton({
            pluginId: plugin.id,
            spec: plugin.enabled ? spec : { ...spec, disabled: true },
            placement: 'plugins-row',
            small: true,
            host,
            confirm: ctx.confirm,
            toast: ctx.toast,
            onStart: () => setStatus(`正在执行「${spec.label}」…`, 'info'),
            onResult: (result) => {
              if (result.message) {
                setStatus(
                  result.message,
                  result.tone ?? (result.ok === false ? 'error' : 'info'),
                );
              } else if (result.ok !== false) {
                setStatus(`已完成「${spec.label}」。`, 'success');
              } else {
                setStatus(`「${spec.label}」执行失败。`, 'error');
              }
            },
            onError: (msg) => setStatus(`「${spec.label}」失败：${msg}`, 'error'),
          }),
        ),
      );
      row.customActions.hidden = rowActions.length === 0;
    }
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
    installedById = new Map(state.plugins.map((plugin) => [plugin.id, plugin]));
    if (activePreview) refreshPrerequisiteStates(repoPreview, installedById);
    if (!installNotice.element.hidden) refreshPrerequisiteStates(installNotice.element, installedById);
    syncSortToggle();
    const plugins = displayPlugins(state.plugins);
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
    deactivate: resetInstallForm,
    destroy(): void {
      resetInstallForm();
      cleanupDrag();
      rows.clear();
    },
  };
}
