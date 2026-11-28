import { normalizeImageFile } from './model';

/** 只管理本插件创建的图标；原有图标链接保持不变。 */
export function createTabAppearance(doc: Document) {
  let previousTitle = doc.title;
  let appliedTitle: string | undefined;
  let icon: HTMLLinkElement | undefined;

  function update(titleValue: unknown, iconFile: unknown) {
    const title = typeof titleValue === 'string' ? titleValue.trim() : '';
    if (title) {
      if (appliedTitle === undefined || doc.title !== appliedTitle) previousTitle = doc.title;
      if (doc.title !== title) doc.title = title;
      appliedTitle = title;
    } else if (appliedTitle !== undefined) {
      if (doc.title === appliedTitle) doc.title = previousTitle;
      appliedTitle = undefined;
    }

    const href = normalizeImageFile(iconFile)?.dataUrl;
    if (!href) {
      icon?.remove();
      icon = undefined;
    } else if (icon?.getAttribute('href') !== href) {
      icon ??= doc.createElement('link');
      icon.rel = 'icon';
      icon.type = href.slice(5, href.indexOf(';'));
      icon.href = href;
      if (!icon.isConnected) doc.head.append(icon);
    }
  }

  return { update, dispose: () => update(undefined, undefined) };
}
