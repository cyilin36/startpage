/**
 * 搜索插件的纯逻辑：配置归一化、搜索引擎模板校验与搜索 URL 构造。
 *
 * 本模块不接触 DOM，便于在 node 环境下测试。
 */
import { isSafeHref, trimTo } from '@shared';
import { LIMITS } from '@shared';

/* ------------------------------------------------------------------ */
/* 通用归一化工具                                                      */
/* ------------------------------------------------------------------ */

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/* ------------------------------------------------------------------ */
/* 搜索配置                                                            */
/* ------------------------------------------------------------------ */

export const SEARCH_ENGINE_IDS = ['google', 'bing', 'baidu', 'duckduckgo', 'custom'] as const;
export type SearchEngineId = (typeof SEARCH_ENGINE_IDS)[number];

export interface SearchEngineDefinition {
  id: SearchEngineId;
  label: string;
  /** `{q}` 为查询占位符；自定义引擎无固定模板。 */
  template: string;
}

export const SEARCH_ENGINES: readonly SearchEngineDefinition[] = [
  { id: 'google', label: 'Google', template: 'https://www.google.com/search?q={q}' },
  { id: 'bing', label: '必应', template: 'https://www.bing.com/search?q={q}' },
  { id: 'baidu', label: '百度', template: 'https://www.baidu.com/s?wd={q}' },
  { id: 'duckduckgo', label: 'DuckDuckGo', template: 'https://duckduckgo.com/?q={q}' },
  { id: 'custom', label: '自定义模板', template: '' },
];

export const DEFAULT_PLACEHOLDER = '请输入搜索内容';
export const DEFAULT_SEARCH_TEMPLATE = SEARCH_ENGINES[0].template;

export const DEFAULT_SEARCH_COLORS = {
  textColor: '#ffffff',
  borderColor: '#ffffffad',
  backgroundColor: '#19171d75',
};

function normalizeColor(raw: unknown, fallback: string): string {
  const value = asString(raw).trim();
  return /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value) ? value : fallback;
}

export interface SearchConfig extends Record<keyof typeof DEFAULT_SEARCH_COLORS, string> {
  engine: SearchEngineId;
  /** 自定义搜索模板，必须包含 `{q}`。 */
  customTemplate: string;
  placeholder: string;
  /** 是否在新标签页打开搜索结果。 */
  openInNewTab: boolean;
}

export function createDefaultSearchConfig(): SearchConfig {
  return {
    engine: 'google',
    customTemplate: DEFAULT_SEARCH_TEMPLATE,
    placeholder: DEFAULT_PLACEHOLDER,
    openInNewTab: true,
    ...DEFAULT_SEARCH_COLORS,
  };
}

/** 宽容归一化：任何字段缺失或非法都回退到默认值。 */
export function normalizeSearchConfig(raw: unknown): SearchConfig {
  const defaults = createDefaultSearchConfig();
  const source = asRecord(raw);
  const engine = asString(source.engine, defaults.engine) as SearchEngineId;
  // 自定义模板缺失时视为不可用，提交时会回退到默认引擎。
  const customTemplate = trimTo(asString(source.customTemplate, ''), LIMITS.urlLength);
  return {
    engine: (SEARCH_ENGINE_IDS as readonly string[]).includes(engine) ? engine : defaults.engine,
    customTemplate: customTemplate || defaults.customTemplate,
    placeholder: trimTo(asString(source.placeholder, defaults.placeholder), 60) || defaults.placeholder,
    openInNewTab: asBoolean(source.openInNewTab, defaults.openInNewTab),
    textColor: normalizeColor(source.textColor, defaults.textColor),
    borderColor: normalizeColor(source.borderColor, defaults.borderColor),
    backgroundColor: normalizeColor(source.backgroundColor, defaults.backgroundColor),
  };
}

/** 引擎展示名；未知 ID 回退默认引擎。 */
export function searchEngineLabel(engine: SearchEngineId): string {
  return (
    SEARCH_ENGINES.find((item) => item.id === engine)?.label ??
    SEARCH_ENGINES[0].label
  );
}

/** 校验自定义模板可用：包含 `{q}` 且替换后为合法 http(s) 地址。 */
export function isUsableSearchTemplate(template: string): boolean {
  const trimmed = template.trim();
  if (!trimmed.includes('{q}')) return false;
  return isSafeHref(trimmed.split('{q}').join('test'));
}

/** 实际使用的模板：自定义模板不可用时回退到内置默认引擎。 */
export function resolveSearchTemplate(config: SearchConfig): string {
  if (config.engine === 'custom') {
    return isUsableSearchTemplate(config.customTemplate)
      ? config.customTemplate.trim()
      : DEFAULT_SEARCH_TEMPLATE;
  }
  const engine = SEARCH_ENGINES.find((item) => item.id === config.engine);
  return engine?.template || DEFAULT_SEARCH_TEMPLATE;
}

/** 构造搜索地址；查询为空或结果非法时返回 null。 */
export function buildSearchUrl(query: string, config: SearchConfig): string | null {
  const trimmed = (query ?? '').trim();
  if (!trimmed) return null;
  const template = resolveSearchTemplate(config);
  if (!template.includes('{q}')) return null;
  const url = template.split('{q}').join(encodeURIComponent(trimmed));
  return isSafeHref(url) ? url : null;
}
