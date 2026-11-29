/** 搜索配置归一化、旧配置迁移与搜索 URL 构造。 */
import {
  DEFAULT_SEARCH_TEMPLATE, LIMITS, isSettingsFileValue,
  isUsableSearchTemplate, migrateLegacySearchConfig, trimTo,
} from '@shared';
import type { SettingsFileValue } from '@shared';
export { DEFAULT_SEARCH_TEMPLATE, isUsableSearchTemplate } from '@shared';

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export const SEARCH_ENGINE_IDS = ['google', 'bing', 'baidu', 'duckduckgo'] as const;
export type BuiltinSearchEngineId = (typeof SEARCH_ENGINE_IDS)[number];
export type SearchEngineId = string;

export interface SearchEngineDefinition {
  id: SearchEngineId;
  label: string;
  template: string;
  icon?: SettingsFileValue | null;
}

export const SEARCH_ENGINES: readonly SearchEngineDefinition[] = [
  { id: 'google', label: 'Google', template: 'https://www.google.com/search?q={q}' },
  { id: 'bing', label: '必应', template: 'https://www.bing.com/search?q={q}' },
  { id: 'baidu', label: '百度', template: 'https://www.baidu.com/s?wd={q}' },
  { id: 'duckduckgo', label: 'DuckDuckGo', template: 'https://duckduckgo.com/?q={q}' },
];

export const DEFAULT_PLACEHOLDER = '请输入搜索内容';
export const DEFAULT_SEARCH_HEADER = {
  siteName: '我的起始页',
  showClock: true,
  showSeconds: true,
  showDate: true,
};

export const DEFAULT_SEARCH_COLORS = {
  textColor: '#ffffff',
  backgroundColor: '#19171d75',
};

function normalizeColor(raw: unknown, fallback: string): string {
  const value = asString(raw).trim();
  return /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(value) ? value : fallback;
}

type SearchHeaderConfig = typeof DEFAULT_SEARCH_HEADER;

export interface SearchConfig extends SearchHeaderConfig, Record<keyof typeof DEFAULT_SEARCH_COLORS, string> {
  engine: SearchEngineId;
  customEngines: SearchEngineDefinition[];
  placeholder: string;
  openInNewTab: boolean;
}

export function createDefaultSearchConfig(): SearchConfig {
  return {
    engine: 'google',
    customEngines: [],
    placeholder: DEFAULT_PLACEHOLDER,
    openInNewTab: false,
    ...DEFAULT_SEARCH_HEADER,
    ...DEFAULT_SEARCH_COLORS,
  };
}

export function normalizeSearchConfig(raw: unknown): SearchConfig {
  const defaults = createDefaultSearchConfig();
  const source = migrateLegacySearchConfig(raw);
  const customEngines: SearchEngineDefinition[] = [];
  const usedIds = new Set<string>(SEARCH_ENGINE_IDS);
  if (Array.isArray(source.customEngines)) {
    for (const [index, item] of source.customEngines.entries()) {
      const entry = asRecord(item);
      const label = trimTo(asString(entry.label), 60);
      const template = trimTo(asString(entry.template), LIMITS.urlLength);
      if (!label || !isUsableSearchTemplate(template)) continue;
      let id = asString(entry.id).trim();
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id) || usedIds.has(id) || id === 'custom') {
        id = `custom-${index + 1}`;
        while (usedIds.has(id)) id += '-copy';
      }
      usedIds.add(id);
      const icon = isSettingsFileValue(entry.icon) && /^data:image\/[\w.+-]+;base64,/.test(entry.icon.dataUrl)
        ? { ...entry.icon } : null;
      customEngines.push({ id, label, template, icon });
    }
  }
  const requested = source.engine === 'custom' ? 'custom-legacy' : asString(source.engine);
  return {
    engine: [...SEARCH_ENGINES, ...customEngines].some(entry => entry.id === requested) ? requested : defaults.engine,
    customEngines,
    placeholder: trimTo(asString(source.placeholder, defaults.placeholder), 60) || defaults.placeholder,
    openInNewTab: typeof source.openInNewTab === 'boolean' ? source.openInNewTab : defaults.openInNewTab,
    siteName: trimTo(asString(source.siteName, defaults.siteName), LIMITS.nameLength),
    showClock: typeof source.showClock === 'boolean' ? source.showClock : defaults.showClock,
    showSeconds: typeof source.showSeconds === 'boolean' ? source.showSeconds : defaults.showSeconds,
    showDate: typeof source.showDate === 'boolean' ? source.showDate : defaults.showDate,
    textColor: normalizeColor(source.textColor, defaults.textColor),
    backgroundColor: normalizeColor(source.backgroundColor, defaults.backgroundColor),
  };
}

export function availableSearchEngines(config: SearchConfig): readonly SearchEngineDefinition[] {
  return [...SEARCH_ENGINES, ...config.customEngines];
}

export function selectedSearchEngine(config: SearchConfig): SearchEngineDefinition {
  return availableSearchEngines(config).find(entry => entry.id === config.engine) ?? SEARCH_ENGINES[0];
}

export function searchEngineLabel(engine: SearchEngineId, config?: SearchConfig): string {
  return (config ? availableSearchEngines(config) : SEARCH_ENGINES).find(item => item.id === engine)?.label ?? SEARCH_ENGINES[0].label;
}

export function resolveSearchTemplate(config: SearchConfig): string {
  const template = selectedSearchEngine(config).template;
  return isUsableSearchTemplate(template) ? template : DEFAULT_SEARCH_TEMPLATE;
}

export function buildSearchUrl(query: string, config: SearchConfig): string | null {
  const trimmed = (query ?? '').trim();
  const template = resolveSearchTemplate(config);
  try {
    const url = template.split('{q}').join(encodeURIComponent(trimmed));
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (trimmed) return url;

    // 查询词参与域名时，引擎没有可确定的固定首页。
    return parsed.origin === new URL(template.split('{q}').join('test')).origin ? `${parsed.origin}/` : null;
  } catch {
    return null;
  }
}
