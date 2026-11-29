/**
 * 数据面板：导出 / 导入 / 恢复默认主界面。
 */
import { byteSize } from '@shared';
import type { HostState, ImportResult, ImportResultMode } from '@shared';
import type { Panel, Tone, UiContext } from '../context';
import { el, formatBytes, messageOf, setBusy } from '../dom';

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

  // ── 导入导出 ─────────────────────────────────────────────────────────
  const backupSection = el('section', 'sp-section sp-section-flat');

  const importResultBox = el('div', 'sp-result');
  const manualExport = el('textarea', 'sp-input');
  manualExport.readOnly = true;
  manualExport.hidden = true;
  manualExport.setAttribute('aria-label', '手动复制备份 JSON');
  importResultBox.dataset.role = 'import-result';
  importResultBox.hidden = true;

  function createBackupRow(title: string, kind: 'settings' | 'nav'): HTMLElement {
    const row = el('div', 'sp-data-row');
    const label = el('span', 'sp-data-row-label', title);
    const actions = el('div', 'sp-data-row-actions');

    const exportButton = el(
      'button',
      'sp-btn sp-btn-primary sp-btn-sm',
      kind === 'settings' ? '导出设置' : '导出导航',
    );
    exportButton.type = 'button';
    exportButton.dataset.action = kind === 'settings' ? 'export-settings' : 'export-nav';
    exportButton.addEventListener('click', () => {
      void runExport(kind, exportButton);
    });

    const fileInput = el('input', 'sp-file-input');
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.hidden = true;
    fileInput.id = `sp-import-${kind}-${seq}`;
    fileInput.dataset.role = `import-file-${kind}`;
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (file) void runImportFile(kind, file);
      fileInput.value = '';
    });

    const importButton = el(
      'button',
      'sp-btn sp-btn-primary sp-btn-sm',
      kind === 'settings' ? '导入设置' : '导入导航',
    );
    importButton.type = 'button';
    importButton.dataset.action = kind === 'settings' ? 'import-settings' : 'import-nav';
    importButton.addEventListener('click', () => fileInput.click());

    actions.append(exportButton, importButton, fileInput);
    row.append(label, actions);
    return row;
  }

  backupSection.append(
    el('h4', 'sp-section-title', '导入导出'),
    el(
      'p',
      'sp-section-desc',
      '导航包包含站点和上传的图标。设置包独立导入，不含密码。',
    ),
    createBackupRow('设置数据', 'settings'),
    createBackupRow('导航数据', 'nav'),
    importResultBox,
    manualExport,
  );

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

  element.append(head, status, backupSection, dangerSection);

  // ── 行为 ─────────────────────────────────────────────────────────────
  async function runExport(kind: 'settings' | 'nav', button: HTMLButtonElement): Promise<void> {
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
      const label = kind === 'settings' ? '设置' : '导航';
      manualExport.hidden = downloaded || copied;
      manualExport.value = manualExport.hidden ? '' : json;
      if (!manualExport.hidden) {
        setStatus(`未能下载或复制${label}备份，请手动复制下方 JSON。`, 'warn');
        manualExport.focus();
        manualExport.select();
        return;
      }
      const parts = [`${label}已导出（${formatBytes(byteSize(pkg))}）。`];
      parts.push(downloaded ? '已触发 JSON 文件下载。' : '当前环境不支持自动下载。');
      parts.push(copied ? '已复制到剪贴板。' : '剪贴板不可用，可通过下载的文件保存导出内容。');
      setStatus(parts.join(''), 'success');
      ctx.toast(`${label}已导出`, 'success');
    } catch (error) {
      setStatus(`导出失败：${messageOf(error)}`, 'error');
    } finally {
      setBusy(button, false);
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

  async function runImportFile(kind: 'settings' | 'nav', file: File): Promise<void> {
    let parsed: unknown;
    try {
      const text = await readFileText(file);
      parsed = JSON.parse(text);
    } catch (error) {
      setStatus(`读取或解析文件失败：${messageOf(error)}`, 'error');
      return;
    }
    const label = kind === 'settings' ? '设置' : '导航';
    setStatus(`正在导入${label}…`, 'info');
    renderImportResult(null);
    try {
      const result =
        kind === 'settings' ? await host.importSettings(parsed) : await host.importNav(parsed);
      renderImportResult(result, kind);
      if (result.ok) {
        setStatus(`${label}已导入并生效。`, 'success');
        ctx.toast(`${label}导入完成`, 'success');
        ctx.refresh();
      } else {
        setStatus(`导入失败：${result.error ?? '未知错误'}`, 'error');
      }
    } catch (error) {
      setStatus(`导入失败：${messageOf(error)}`, 'error');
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
    } catch (error) {
      setStatus(`恢复默认失败：${messageOf(error)}`, 'error');
    } finally {
      setBusy(resetButton, false);
    }
  }

  return {
    element,
    refresh(_state: HostState): void {
      // 数据面板内容由用户操作驱动，宿主状态变化无需重绘。
    },
  };
}
