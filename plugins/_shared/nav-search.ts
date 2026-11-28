/** 临时导航筛选；导航重新挂载时可请求当前关键词。 */
export const NAV_SEARCH_QUERY = 'builtin-search:nav-query';
export const REQUEST_NAV_SEARCH_QUERY = 'builtin-nav:request-search-query';

/** 两个插件各自注入同一套搜索框尺寸，不需要跨 Shadow Root 测量。 */
export const SEARCH_LAYOUT = `
:host { --search-card-top:clamp(140px,30vh,340px); --search-card-height:46px; }
@media (max-width:560px) { :host { --search-card-top:clamp(96px,20vh,190px); } }
`;
