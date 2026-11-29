/** 只接管服务端为本次页面生成的标签信息，不触碰部署者或其他插件的图标。 */
export function takeInitialTab(doc: Document) {
  const title = doc.head.querySelector<HTMLTitleElement>('title[data-sp-default-title]');
  const defaultTitle = title?.getAttribute('data-sp-default-title') ?? undefined;
  title?.removeAttribute('data-sp-default-title');
  const icon = doc.head.querySelector<HTMLLinkElement>('link[rel="icon"][data-sp-initial-icon]') ?? undefined;
  icon?.removeAttribute('data-sp-initial-icon');
  return { defaultTitle, icon };
}

/** 当鉴权失效或背景插件未能挂载时，回收尚未被接管的首屏信息。 */
export function discardInitialTab(doc: Document): void {
  const { defaultTitle, icon } = takeInitialTab(doc);
  if (defaultTitle !== undefined) doc.title = defaultTitle;
  icon?.remove();
}
