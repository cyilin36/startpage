import { LIMITS, mdiNameId, navIconError, resolveIcon } from '@shared';
import { createIconNode, el, makeButton } from '../../_shared/dom';

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
};

async function imageData(file: File): Promise<string> {
  if (!file.size || file.size > LIMITS.navIconFileBytes) throw new Error(`请选择非空图片，最大 ${LIMITS.navIconFileBytes / 1024} KiB。`);
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mime = file.type.toLowerCase() || MIME_BY_EXT[ext];
  if (!Object.values(MIME_BY_EXT).includes(mime)) throw new Error('请选择 PNG、JPEG、WebP、GIF 或 SVG 图片。');
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('无法读取图标文件。'));
    reader.onerror = () => reject(new Error('无法读取图标文件。'));
    reader.readAsDataURL(file.slice(0, file.size, mime));
  });
  const error = navIconError(url);
  if (error) throw new Error(error);
  const image = new Image();
  image.src = url;
  try { await image.decode(); } catch { throw new Error('无法解码这张图片，请重新选择。'); }
  return url;
}

export function siteIconField(id: string, initial: string, name: HTMLInputElement, blockSave: (blocked: boolean) => void) {
  const node = el('div', 'site-dialog-field');
  const label = el('label', '', '站点图标');
  const text = el('input', 'site-dialog-input');
  label.htmlFor = text.id = id;
  text.name = 'icon';
  text.type = 'text';
  text.spellcheck = false;
  text.placeholder = 'mdi:home、图片网址或文字';
  const preview = el('div', 'site-icon-preview');
  preview.setAttribute('role', 'img');
  preview.setAttribute('aria-label', '图标预览');
  const actions = el('div', 'site-icon-actions');
  const browse = makeButton('上传图标', 'site-dialog-button');
  const useMdi = makeButton('使用 MDI 名称', 'site-dialog-button');
  const catalog = el('a', '', 'Iconify 图标库');
  catalog.href = 'https://icon-sets.iconify.design/mdi/';
  catalog.target = '_blank';
  catalog.rel = 'noopener noreferrer';
  const clear = makeButton('清除图标', 'site-dialog-button');
  const undo = makeButton('撤销选择', 'site-dialog-button');
  const file = el('input');
  file.type = 'file';
  file.accept = [...new Set(Object.values(MIME_BY_EXT))].join(',');
  file.hidden = true;
  const status = el('small', 'site-icon-status');
  status.setAttribute('role', 'status');
  actions.append(browse, useMdi, clear, undo, catalog, file);
  const row = el('div', 'site-icon-row');
  row.append(preview, text);
  node.append(label, row, actions, status);

  let value = initial;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let blocked = false;
  const previewValue = () => preview.replaceChildren(createIconNode(resolveIcon(value, name.value), { wrapperClass: 'site-icon-sample' }));
  const stop = () => { ++revision; clearTimeout(timer); };
  function sync(message = '', pending = false, invalid = false, keepInput = false): void {
    const embedded = /^data:image\//i.test(value);
    if (!keepInput) text.value = embedded ? '' : value;
    text.placeholder = embedded ? '输入名称或网址可替换当前图片' : 'mdi:home、图片网址或文字';
    status.textContent = message || (embedded ? '已使用内嵌图片' : `PNG、JPEG、WebP、GIF、SVG，最大 ${LIMITS.navIconFileBytes / 1024} KiB`);
    status.classList.toggle('site-dialog-error', invalid);
    undo.hidden = !invalid;
    useMdi.hidden = pending || invalid || !mdiNameId(value) || value.startsWith('mdi-');
    clear.disabled = !value && !pending && !invalid;
    blocked = pending || invalid;
    blockSave(blocked);
  }
  browse.addEventListener('click', () => file.click());
  useMdi.addEventListener('click', () => {
    const id = mdiNameId(value);
    if (!id) return;
    stop();
    value = id;
    sync(); previewValue();
    text.focus();
  });
  file.addEventListener('change', async () => {
    const selected = file.files?.[0];
    if (!selected) return;
    file.value = '';
    stop();
    const request = revision;
    sync('正在读取图标…', true);
    try {
      const url = await imageData(selected);
      if (request !== revision) return;
      value = url;
      previewValue();
      sync();
    } catch (error) {
      if (request !== revision) return;
      sync(error instanceof Error ? error.message : '无法读取图标文件。', false, true);
    }
  });
  clear.addEventListener('click', () => { stop(); value = ''; sync(); previewValue(); text.focus(); });
  undo.addEventListener('click', () => { stop(); sync(); previewValue(); browse.focus(); });
  text.addEventListener('input', () => {
    stop();
    const next = text.value.trim();
    if (/^data:/i.test(next)) { sync('请通过“上传图标”选择内嵌图片。', false, true); return; }
    const error = navIconError(next);
    if (error) { sync(error, false, true); return; }
    value = next;
    sync('', false, false, true);
    timer = setTimeout(previewValue, 250);
  });
  name.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(previewValue, 150);
  });
  sync();
  previewValue();
  return { node, read: () => value, blocked: () => blocked, dispose: stop };
}
