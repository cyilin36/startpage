import { normalizeImageFile } from './model';
import { isSettingsImageAsset, takeInitialTab } from '@shared';

/** 接管首屏标签；其他图标链接保持不变。 */
export function createTabAppearance(doc: Document) {
  const initial = takeInitialTab(doc);
  let previousTitle = initial.defaultTitle ?? doc.title;
  let appliedTitle = initial.defaultTitle === undefined ? undefined : doc.title;
  let icon = initial.icon;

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

    const asset = isSettingsImageAsset(iconFile) ? iconFile : undefined;
    const href = asset?.assetUrl ?? normalizeImageFile(iconFile)?.dataUrl;
    if (!href) {
      icon?.remove();
      icon = undefined;
    } else if (icon?.getAttribute('href') !== href) {
      icon ??= doc.createElement('link');
      icon.rel = 'icon';
      icon.type = asset?.type ?? href.slice(5, href.indexOf(';'));
      icon.href = href;
      if (!icon.isConnected) doc.head.append(icon);
    }
  }

  return { update, dispose: () => update(undefined, undefined) };
}
