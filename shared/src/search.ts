/** 搜索模板校验与旧版内置搜索设置迁移，供设置层与插件共同使用。 */
import { LIMITS } from './constants';
import { isPlainObject, isSafeHref, trimTo } from './nav';
import type { PluginConfig } from './types';

export const DEFAULT_SEARCH_TEMPLATE = 'https://www.google.com/search?q={q}';

/** 模板必须包含查询占位符，替换后仍为合法 http(s) URL。 */
export function isUsableSearchTemplate(template: string): boolean {
  const value = template.trim();
  return value.length <= LIMITS.urlLength && value.includes('{q}') &&
    isSafeHref(value.split('{q}').join('test'));
}

/** 只迁移旧模板；显式列表（包括空列表）始终保留，且不修改输入对象。 */
export function migrateLegacySearchConfig(raw: unknown): PluginConfig {
  const source = isPlainObject(raw) ? raw : {};
  if (Array.isArray(source.customEngines) || typeof source.customTemplate !== 'string') return source;
  const template = trimTo(source.customTemplate, LIMITS.urlLength);
  const customEngines = isUsableSearchTemplate(template) &&
    (source.engine === 'custom' || template !== DEFAULT_SEARCH_TEMPLATE)
    ? [{ id: 'custom-legacy', label: '自定义搜索引擎', template, icon: null }]
    : [];
  return {
    ...source,
    engine: source.engine === 'custom'
      ? customEngines.length > 0 ? 'custom-legacy' : 'google'
      : source.engine,
    customEngines,
  };
}
