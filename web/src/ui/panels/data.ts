/**
 * 数据面板：导出 / 导入 / 快照与回滚 / 恢复默认主界面。
 *
 * 所有破坏性操作都经系统层内置确认对话框二次确认；导入与回滚由宿主负责
 * 自动创建导入前 / 回滚前快照。
 */
import { SNAPSHOT_KIND_LABEL, byteSize } from '@shared';
import type {
  HostState,
  ImportResult,
  ImportResultMode,
  SnapshotKind,
  SnapshotMeta,
} from '@shared';
import type { Panel, Tone, UiContext } from '../context';
import { el, formatBytes, formatTime, messageOf, setBusy } from '../dom';

let sequence = 0;

function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('文件读取失败'));
    reader.readAsText(file);
  });
}

function downloadJson(json: string, filename: string): boolean {
  try {
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* 忽略：部分环境不支持 revoke。 */
      }
    }, 1000);
    return true;
  } catch {
    return false;
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    const clipboard = navigator.clipboard;
    if (clipboard && typeof clipboard.writeText === 'function') {
      await clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 降级到 execCommand。 */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    area.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

function snapshotKindLabel(kind: SnapshotKind): string {
  return SNAPSHOT_KIND_LABEL[kind] ?? kind;
}

function importModeLabel(mode: ImportResultMode): string {
  if (mode === 'settings') return '导入设置';
  if (mode === 'nav') return '仅导入导航数据';
  return '全量覆盖恢复';
}

export function createDataPanel(ctx: UiContext): Panel {
  const { host } = ctx;
  const seq = (sequence += 1);

  const element = el('div', 'sp-panel sp-data');
  const head = el('div', 'sp-panel-head');
  const headText = el('div');
  headText.append(
    el('h3', 'sp-panel-title', '数据与备份'),
    el(
      'p',
      'sp-panel-desc',
      '导出配置包、导入配置、查看快照并回滚；导入与回滚前宿主会自动创建快照。',
    ),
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

  // ── 导出 ─────────────────────────────────────────────────────────────
  const exportSection = el('section', 'sp-section sp-section-flat');
  const exportSettingsButton = el('button', 'sp-btn sp-btn-primary', '导出设置');
  exportSettingsButton.type = 'button';
  exportSettingsButton.dataset.action = 'export-settings';
  exportSettingsButton.addEventListener('click', () => {
    void runExport('settings');
  });
  const exportNavButton = el('button', 'sp-btn', '导出导航');
  exportNavButton.type = 'button';
  exportNavButton.dataset.action = 'export-nav';
  exportNavButton.addEventListener('click', () => {
    void runExport('nav');
  });
  const exportActions = el('div', 'sp-row');
  exportActions.append(exportSettingsButton, exportNavButton);
  exportSection.append(
    el('h4', 'sp-section-title', '导出'),
    el(
      'p',
      'sp-section-desc',
      '设置与导航分别导出为独立 JSON 文件：设置包含排序与各插件设置数据（不含密码），导航包仅含导航数据。',
    ),
    exportActions,
  );

  // ── 导入 ─────────────────────────────────────────────────────────────
  const importSection = el('section', 'sp-section');
  importSection.append(
    el('h4', 'sp-section-title', '导入配置'),
    el('p', 'sp-section-desc', '选择配置文件或直接粘贴 JSON；导入前会自动创建快照。'),
  );

  const kindLabel = el('label', 'sp-label', '导入类型');
  const kindSelect = el('select', 'sp-select');
  kindSelect.dataset.role = 'import-kind';
  kindSelect.setAttribute('aria-label', '导入类型');
  for (const option of [
    { value: 'settings', label: '设置（排序与插件设置数据）' },
    { value: 'nav', label: '导航数据' },
  ]) {
    const node = el('option', undefined, option.label);
    node.value = option.value;
    kindSelect.appendChild(node);
  }
  kindSelect.id = `sp-import-kind-${seq}`;
  kindLabel.htmlFor = kindSelect.id;

  const fileLabel = el('label', 'sp-label', '配置文件');
  fileLabel.htmlFor = `sp-import-file-${seq}`;
  const fileInput = el('input', 'sp-file-input');
  fileInput.type = 'file';
  fileInput.id = `sp-import-file-${seq}`;
  fileInput.accept = '.json,application/json';
  fileInput.dataset.role = 'import-file';
  fileInput.addEventListener('change', () => {
    void loadFile();
  });

  const textareaLabel = el('label', 'sp-label', '配置包 JSON');
  textareaLabel.htmlFor = `sp-import-text-${seq}`;
  const textarea = el('textarea', 'sp-textarea');
  textarea.id = `sp-import-text-${seq}`;
  textarea.placeholder = '在此粘贴导出的配置包 JSON…';
  textarea.spellcheck = false;
  textarea.dataset.role = 'import-text';

  const importButton = el('button', 'sp-btn sp-btn-primary', '开始导入');
  importButton.type = 'button';
  importButton.dataset.action = 'import';
  importButton.addEventListener('click', () => {
    void runImport();
  });

  const importResultBox = el('div', 'sp-result');
  importResultBox.dataset.role = 'import-result';
  importResultBox.hidden = true;

  const importActions = el('div', 'sp-row');
  importActions.appendChild(importButton);
  importSection.append(
    kindLabel,
    kindSelect,
    fileLabel,
    fileInput,
    textareaLabel,
    textarea,
    importActions,
    importResultBox,
  );

  // ── 快照 ─────────────────────────────────────────────────────────────
  const snapshotSection = el('section', 'sp-section');
  snapshotSection.append(
    el('h4', 'sp-section-title', '快照'),
    el('p', 'sp-section-desc', '回滚目标快照；回滚前会自动为当前状态创建快照。'),
  );
  const snapshotToolbar = el('div', 'sp-snapshot-toolbar');
  const filterSelect = el('select', 'sp-select');
  filterSelect.dataset.role = 'snapshot-filter';
  filterSelect.setAttribute('aria-label', '快照类型');
  const filterOptions: ReadonlyArray<{ value: string; label: string }> = [
    { value: '', label: '全部类型' },
    ...(Object.entries(SNAPSHOT_KIND_LABEL) as ReadonlyArray<[SnapshotKind, string]>).map(
      ([value, label]) => ({ value, label }),
    ),
  ];
  for (const option of filterOptions) {
    const node = el('option', undefined, option.label);
    node.value = option.value;
    filterSelect.appendChild(node);
  }
  filterSelect.addEventListener('change', () => {
    void loadSnapshots();
  });
  const refreshSnapshotsButton = el('button', 'sp-btn sp-btn-sm', '刷新快照');
  refreshSnapshotsButton.type = 'button';
  refreshSnapshotsButton.dataset.action = 'refresh-snapshots';
  refreshSnapshotsButton.addEventListener('click', () => {
    void loadSnapshots();
  });
  snapshotToolbar.append(filterSelect, refreshSnapshotsButton);
  const snapshotList = el('div', 'sp-snapshot-list');
  snapshotList.dataset.role = 'snapshot-list';
  snapshotSection.append(snapshotToolbar, snapshotList);

  // ── 危险操作 ─────────────────────────────────────────────────────────
  const dangerSection = el('section', 'sp-section sp-danger-zone');
  const resetButton = el('button', 'sp-btn sp-btn-danger', '恢复默认主界面');
  resetButton.type = 'button';
  resetButton.dataset.action = 'reset-default';
  resetButton.addEventListener('click', () => {
    void runReset();
  });
  dangerSection.append(
    el('h4', 'sp-section-title', '恢复默认主界面'),
    el(
      'p',
      'sp-section-desc',
      '仅保留默认插件与默认导航数据。执行前建议先导出配置备份。',
    ),
    resetButton,
  );

  element.append(head, status, exportSection, importSection, snapshotSection, dangerSection);

  // ── 行为 ─────────────────────────────────────────────────────────────
  async function runExport(kind: 'settings' | 'nav'): Promise<void> {
    const button = kind === 'settings' ? exportSettingsButton : exportNavButton;
    setBusy(button, true, '导出中…');
    try {
      const pkg = kind === 'settings' ? await host.exportSettings() : await host.exportNav();
      const json = JSON.stringify(pkg, null, 2);
      const date =
        typeof pkg.exportedAt === 'string' && pkg.exportedAt
          ? pkg.exportedAt.slice(0, 10)
          : new Date().toISOString().slice(0, 10);
      const downloaded = downloadJson(json, `startpage-${kind}-${date}.json`);
      const copied = await copyText(json);
      if (!copied) textarea.value = json;
      const label = kind === 'settings' ? '设置' : '导航';
      const parts = [`${label}已导出（${formatBytes(byteSize(pkg))}）。`];
      parts.push(downloaded ? '已触发 JSON 文件下载。' : '当前环境不支持自动下载。');
      parts.push(
        copied
          ? '已复制到剪贴板。'
          : '剪贴板不可用，导出内容已填入下方导入文本框，可手动复制。',
      );
      setStatus(parts.join(''), downloaded || copied ? 'success' : 'warn');
      ctx.toast(`${label}已导出`, 'success');
    } catch (error) {
      setStatus(`导出失败：${messageOf(error)}`, 'error');
    } finally {
      setBusy(button, false);
    }
  }

  async function loadFile(): Promise<void> {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    try {
      const text = await readFileText(file);
      textarea.value = text;
      setStatus(`已读取文件「${file.name}」，请确认导入模式后开始导入。`, 'info');
    } catch (error) {
      setStatus(`读取文件失败：${messageOf(error)}`, 'error');
    } finally {
      fileInput.value = '';
    }
  }

  function appendResultGroup(parent: HTMLElement, title: string, lines: readonly string[]): void {
    if (lines.length === 0) return;
    const group = el('div', 'sp-result-group');
    group.appendChild(el('h5', undefined, title));
    const list = el('ul');
    for (const line of lines) {
      list.appendChild(el('li', undefined, line));
    }
    group.appendChild(list);
    parent.appendChild(group);
  }

  function renderImportResult(result: ImportResult | null, mode?: ImportResultMode): void {
    importResultBox.replaceChildren();
    if (!result) {
      importResultBox.className = 'sp-result';
      importResultBox.hidden = true;
      return;
    }
    importResultBox.hidden = false;
    importResultBox.className = `sp-result ${result.ok ? 'sp-result-ok' : 'sp-result-error'}`;
    const effectiveMode = mode ?? result.mode;
    importResultBox.appendChild(
      el(
        'p',
        'sp-result-title',
        result.ok
          ? `导入完成（${importModeLabel(effectiveMode)}）`
          : `导入失败（${importModeLabel(effectiveMode)}）`,
      ),
    );
    if (result.error) appendResultGroup(importResultBox, '错误', [result.error]);
    if (result.snapshotId) {
      appendResultGroup(importResultBox, '导入前快照', [result.snapshotId]);
    }
    appendResultGroup(
      importResultBox,
      '缺少来源的插件（需手动安装）',
      result.missingPlugins,
    );
    appendResultGroup(importResultBox, '告警', result.warnings);
    if (
      result.ok &&
      result.missingPlugins.length === 0 &&
      result.warnings.length === 0
    ) {
      importResultBox.appendChild(el('p', 'sp-muted', '配置已完整应用，无告警。'));
    }
  }

  async function runImport(): Promise<void> {
    const raw = textarea.value.trim();
    if (!raw) {
      setStatus('请粘贴配置包 JSON 或选择 JSON 文件。', 'error');
      textarea.focus();
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      setStatus(`JSON 解析失败：${messageOf(error)}`, 'error');
      return;
    }
    const kind = kindSelect.value === 'nav' ? 'nav' : 'settings';
    const mode: ImportResultMode = kind;
    setBusy(importButton, true, '导入中…');
    renderImportResult(null);
    setStatus('正在导入，导入前会自动创建快照。', 'info');
    try {
      const result =
        kind === 'settings' ? await host.importSettings(parsed) : await host.importNav(parsed);
      renderImportResult(result, mode);
      if (result.ok) {
        setStatus(kind === 'settings' ? '设置已导入并生效。' : '导航数据已导入并生效。', 'success');
        ctx.toast('导入完成', 'success');
        ctx.refresh();
        void loadSnapshots();
      } else {
        setStatus(`导入失败：${result.error ?? '未知错误'}`, 'error');
      }
    } catch (error) {
      setStatus(`导入失败：${messageOf(error)}`, 'error');
    } finally {
      setBusy(importButton, false);
    }
  }

  let snapshotToken = 0;

  async function loadSnapshots(): Promise<void> {
    const token = (snapshotToken += 1);
    snapshotList.replaceChildren(el('p', 'sp-muted', '正在加载快照…'));
    const kind = filterSelect.value;
    try {
      const items = await host.listSnapshots(kind ? (kind as SnapshotKind) : undefined);
      if (token !== snapshotToken) return;
      renderSnapshots(items);
    } catch (error) {
      if (token !== snapshotToken) return;
      const node = el('p', 'sp-status sp-status-error', `加载快照失败：${messageOf(error)}`);
      snapshotList.replaceChildren(node);
    }
  }

  function renderSnapshots(items: SnapshotMeta[]): void {
    snapshotList.replaceChildren();
    if (items.length === 0) {
      snapshotList.appendChild(
        el('div', 'sp-empty', '暂无快照。导航写入、导入与回滚前会自动保留快照。'),
      );
      return;
    }
    for (const item of items) {
      const row = el('div', 'sp-snapshot-row');
      row.dataset.snapshotId = item.id;
      const main = el('div', 'sp-snapshot-main');
      const title = el('div', 'sp-snapshot-title');
      title.append(
        el('span', 'sp-badge sp-badge-info', snapshotKindLabel(item.kind)),
        el('span', 'sp-snapshot-time', formatTime(item.createdAt)),
      );
      const metaText = `${item.id} · ${formatBytes(item.size)}${
        item.reason ? ` · ${item.reason}` : ''
      }`;
      main.append(title, el('div', 'sp-snapshot-meta', metaText));
      const restore = el('button', 'sp-btn sp-btn-sm', '回滚');
      restore.type = 'button';
      restore.dataset.action = 'restore';
      restore.setAttribute('aria-label', `回滚快照 ${item.id}`);
      restore.addEventListener('click', () => {
        void restoreSnapshot(item);
      });
      row.append(main, restore);
      snapshotList.appendChild(row);
    }
  }

  async function restoreSnapshot(item: SnapshotMeta): Promise<void> {
    const confirmed = await ctx.confirm({
      title: '回滚快照',
      message: `确认回滚到快照「${item.id}」（${snapshotKindLabel(item.kind)}，${formatTime(
        item.createdAt,
      )}）？回滚前会自动为当前状态创建快照。`,
      confirmLabel: '回滚',
      danger: true,
    });
    if (!confirmed) return;
    setStatus('正在回滚快照…', 'info');
    try {
      const result = await host.restoreSnapshot(item.id);
      if (!result.ok) {
        setStatus(`回滚失败：${result.error ?? '未知错误'}`, 'error');
        return;
      }
      setStatus('快照已回滚。', 'success');
      ctx.toast('快照已回滚', 'success');
      ctx.refresh();
      await loadSnapshots();
    } catch (error) {
      setStatus(`回滚失败：${messageOf(error)}`, 'error');
    }
  }

  async function runReset(): Promise<void> {
    const confirmed = await ctx.confirm({
      title: '恢复默认主界面',
      message:
        '将删除当前插件列表与插件配置，仅保留默认插件（内置主界面）与默认导航数据。建议先导出配置备份。',
      confirmLabel: '恢复默认',
      danger: true,
    });
    if (!confirmed) return;
    setBusy(resetButton, true, '恢复中…');
    setStatus('正在恢复默认主界面…', 'info');
    try {
      await host.resetToDefault();
      setStatus('已恢复默认主界面配置。', 'success');
      ctx.toast('已恢复默认主界面', 'success');
      ctx.refresh();
      await loadSnapshots();
    } catch (error) {
      setStatus(`恢复默认失败：${messageOf(error)}`, 'error');
    } finally {
      setBusy(resetButton, false);
    }
  }

  return {
    element,
    activate(): void {
      void loadSnapshots();
    },
    refresh(_state: HostState): void {
      // 数据面板内容由用户操作与 activate 驱动，宿主状态变化无需重绘。
    },
    destroy(): void {
      snapshotToken += 1;
    },
  };
}
