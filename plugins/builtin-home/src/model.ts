/**
 * 内置主界面的纯逻辑：配置归一化、搜索 URL 构造、导航数据编辑 reducer、
 * 图标降级视图模型与写权错误文案。
 *
 * 本模块不接触 DOM，便于在 node 环境下测试。
 */
import {
  cloneNavData,
  envFallbackOrder,
  findBuiltin,
  isSafeHref,
  nextEnvId,
  nextNavItemId,
  resolveIcon,
  resolveNavUrl,
  trimTo,
} from '@shared';
import type {
  NavData,
  NavItem,
  NavWriteResult,
  PluginConfig,
  ResolvedIcon,
} from '@shared';
import { ENV_OVERRIDE_STORAGE_KEY, LIMITS } from '@shared';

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

export function asNumber(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/* ------------------------------------------------------------------ */
/* 背景配置                                                            */
/* ------------------------------------------------------------------ */

export const BACKGROUND_TYPES = ['theme', 'gradient', 'solid', 'image'] as const;
export type BackgroundType = (typeof BACKGROUND_TYPES)[number];

export interface BackgroundConfig {
  type: BackgroundType;
  /** 渐变起始色。 */
  gradientFrom: string;
  /** 渐变结束色。 */
  gradientTo: string;
  /** 渐变角度（deg）。 */
  gradientAngle: number;
  /** 纯色背景色。 */
  color: string;
  /** 图片地址，仅接受 http(s)。 */
  imageUrl: string;
  /** 图片模糊半径（px）。 */
  blur: number;
  /** 遮罩不透明度（0–1）。 */
  overlay: number;
}

const CSS_HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const CSS_FUNCTION_COLOR = /^(?:rgb|rgba|hsl|hsla)\([^()]{1,96}\)$/i;
const CSS_NAMED_COLOR = /^[a-z]{3,24}$/i;

/** 校验一个 CSS 颜色值；拒绝 `url()` 等可能引入外部资源的写法。 */
export function isCssColor(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 96) return false;
  return (
    CSS_HEX_COLOR.test(trimmed) ||
    CSS_FUNCTION_COLOR.test(trimmed) ||
    CSS_NAMED_COLOR.test(trimmed)
  );
}

export function createDefaultBackgroundConfig(): BackgroundConfig {
  return {
    type: 'theme',
    gradientFrom: '#0f172a',
    gradientTo: '#1e293b',
    gradientAngle: 135,
    color: '#0f172a',
    imageUrl: '',
    blur: 12,
    overlay: 0.35,
  };
}

export function normalizeBackgroundConfig(raw: unknown): BackgroundConfig {
  const defaults = createDefaultBackgroundConfig();
  const source = asRecord(raw);
  const type = asString(source.type, defaults.type) as BackgroundType;
  const gradientFrom = asString(source.gradientFrom, defaults.gradientFrom);
  const gradientTo = asString(source.gradientTo, defaults.gradientTo);
  const color = asString(source.color, defaults.color);
  const imageUrl = trimTo(asString(source.imageUrl, defaults.imageUrl), LIMITS.urlLength);
  return {
    type: (BACKGROUND_TYPES as readonly string[]).includes(type) ? type : defaults.type,
    gradientFrom: isCssColor(gradientFrom) ? gradientFrom.trim() : defaults.gradientFrom,
    gradientTo: isCssColor(gradientTo) ? gradientTo.trim() : defaults.gradientTo,
    gradientAngle: Math.round(clamp(asNumber(source.gradientAngle, defaults.gradientAngle), 0, 360)),
    color: isCssColor(color) ? color.trim() : defaults.color,
    imageUrl: isSafeHref(imageUrl) ? imageUrl : '',
    blur: Math.round(clamp(asNumber(source.blur, defaults.blur), 0, 40)),
    overlay: Math.round(clamp(asNumber(source.overlay, defaults.overlay), 0, 1) * 100) / 100,
  };
}

export interface BackgroundLayerStyles {
  /** 背景层内联样式，直接 Object.assign 到元素 style。 */
  layer: Record<string, string>;
  /** 遮罩层内联样式。 */
  overlay: Record<string, string>;
  /** 实际渲染模式：图片地址缺失或非法时回退为渐变。 */
  mode: BackgroundType;
}

export function gradientCss(background: BackgroundConfig): string {
  return `linear-gradient(${background.gradientAngle}deg, ${background.gradientFrom}, ${background.gradientTo})`;
}

export function backgroundCss(background: BackgroundConfig): BackgroundLayerStyles {
  // 跟随主题：背景直接使用核心提供的主题变量，明暗切换无需重新渲染。
  if (background.type === 'theme') {
    return {
      mode: 'theme',
      layer: { background: 'var(--sp-bg, #17181c)' },
      overlay: { display: 'none' },
    };
  }

  const overlay: Record<string, string> =
    background.overlay > 0
      ? { backgroundColor: `rgba(0, 0, 0, ${background.overlay})` }
      : { display: 'none' };

  if (background.type === 'image' && background.imageUrl) {
    const layer: Record<string, string> = {
      backgroundImage: `url("${background.imageUrl}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center center',
      backgroundRepeat: 'no-repeat',
    };
    if (background.blur > 0) {
      // 模糊会在边缘产生透明过渡，轻微放大以遮盖。
      layer.filter = `blur(${background.blur}px)`;
      layer.transform = 'scale(1.08)';
    }
    return { mode: 'image', layer, overlay };
  }

  if (background.type === 'solid') {
    return { mode: 'solid', layer: { backgroundColor: background.color }, overlay };
  }

  // 渐变；图片模式缺少可用地址时同样回退到渐变，避免空白背景。
  return { mode: 'gradient', layer: { backgroundImage: gradientCss(background) }, overlay };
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
  { id: 'custom', label: '自定义', template: '' },
];

export const DEFAULT_SEARCH_TEMPLATE = SEARCH_ENGINES[0].template;

export interface SearchConfig {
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
    placeholder: '搜索，或按 / 聚焦…',
    openInNewTab: true,
  };
}

export function normalizeSearchConfig(raw: unknown): SearchConfig {
  const defaults = createDefaultSearchConfig();
  const source = asRecord(raw);
  const engine = asString(source.engine, defaults.engine) as SearchEngineId;
  return {
    engine: (SEARCH_ENGINE_IDS as readonly string[]).includes(engine) ? engine : defaults.engine,
    customTemplate: trimTo(asString(source.customTemplate, defaults.customTemplate), LIMITS.urlLength),
    placeholder: trimTo(asString(source.placeholder, defaults.placeholder), 60) || defaults.placeholder,
    openInNewTab: asBoolean(source.openInNewTab, defaults.openInNewTab),
  };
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

/* ------------------------------------------------------------------ */
/* 视图配置                                                            */
/* ------------------------------------------------------------------ */

export interface ViewConfig {
  /** 是否显示站点名称。 */
  showNames: boolean;
  /** 图标尺寸（px）。 */
  iconSize: number;
  /** 固定列数；0 表示随宽度自适应。 */
  columns: number;
  /** 是否显示环境切换条。 */
  showEnvTabs: boolean;
}

export const COLUMN_OPTIONS: readonly number[] = [0, 2, 3, 4, 5, 6];

export function createDefaultViewConfig(): ViewConfig {
  return { showNames: true, iconSize: 44, columns: 0, showEnvTabs: true };
}

export function normalizeViewConfig(raw: unknown): ViewConfig {
  const defaults = createDefaultViewConfig();
  const source = asRecord(raw);
  const columns = Math.round(asNumber(source.columns, defaults.columns));
  return {
    showNames: asBoolean(source.showNames, defaults.showNames),
    iconSize: Math.round(clamp(asNumber(source.iconSize, defaults.iconSize), 24, 72)),
    columns: COLUMN_OPTIONS.includes(columns) ? columns : defaults.columns,
    showEnvTabs: asBoolean(source.showEnvTabs, defaults.showEnvTabs),
  };
}

/** 视图配置对应的 CSS 变量。 */
export function viewCssVars(view: ViewConfig): Record<string, string> {
  const iconSize = Math.round(clamp(view.iconSize, 24, 72));
  return {
    '--icon-size': `${iconSize}px`,
    '--tile-min': `${Math.round(clamp(iconSize * 2.2, 84, 132))}px`,
  };
}

/* ------------------------------------------------------------------ */
/* 插件配置总入口                                                      */
/* ------------------------------------------------------------------ */

export interface HomeConfig {
  background: BackgroundConfig;
  search: SearchConfig;
  view: ViewConfig;
}

export function createDefaultHomeConfig(): HomeConfig {
  return {
    background: createDefaultBackgroundConfig(),
    search: createDefaultSearchConfig(),
    view: createDefaultViewConfig(),
  };
}

/** 宽容归一化私有配置；任何字段缺失或非法都回退到默认值。 */
export function normalizeHomeConfig(raw: PluginConfig | null | undefined): HomeConfig {
  const source = asRecord(raw);
  return {
    background: normalizeBackgroundConfig(source.background),
    search: normalizeSearchConfig(source.search),
    view: normalizeViewConfig(source.view),
  };
}

/* ------------------------------------------------------------------ */
/* 导航数据编辑 reducer                                                */
/* ------------------------------------------------------------------ */

export interface NavItemDraft {
  name: string;
  icon: string;
  urls: Record<string, string>;
}

/** 过滤掉空值与非法地址，保留合法的 http(s) 网址。 */
export function sanitizeUrls(raw: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(asRecord(raw))) {
    if (typeof value !== 'string') continue;
    const url = value.trim();
    const envId = key.trim().toLowerCase();
    if (!envId || !url || !isSafeHref(url)) continue;
    result[envId] = url;
  }
  return result;
}

/** 校验站点表单输入，返回错误列表；空列表表示可以写入。 */
export function validateItemDraft(draft: Partial<NavItemDraft>): string[] {
  const errors: string[] = [];
  const name = typeof draft.name === 'string' ? draft.name.trim() : '';
  if (!name) errors.push('站点名称不能为空');
  else if (name.length > LIMITS.nameLength) {
    errors.push(`站点名称最多 ${LIMITS.nameLength} 个字符`);
  }
  const icon = typeof draft.icon === 'string' ? draft.icon.trim() : '';
  if (icon.length > LIMITS.iconLength) {
    errors.push(`图标字符串最多 ${LIMITS.iconLength} 个字符`);
  }
  for (const [envId, rawUrl] of Object.entries(draft.urls ?? {})) {
    const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!url) continue;
    if (url.length > LIMITS.urlLength) errors.push(`「${envId}」的网址过长`);
    else if (!isSafeHref(url)) errors.push(`「${envId}」的网址不是合法的 http(s) 地址`);
  }
  return errors;
}

/** 新增站点，返回新导航数据与新站点 ID。 */
export function createNavItem(
  nav: NavData,
  draft: NavItemDraft,
): { nav: NavData; itemId: string } {
  const next = cloneNavData(nav);
  const item: NavItem = {
    id: nextNavItemId(next.items),
    name: trimTo(draft.name, LIMITS.nameLength) || '未命名站点',
    icon: trimTo(draft.icon, LIMITS.iconLength),
    urls: sanitizeUrls(draft.urls),
  };
  next.items.push(item);
  return { nav: next, itemId: item.id };
}

/** 更新已有站点；站点不存在时原样返回副本。 */
export function updateNavItem(nav: NavData, itemId: string, draft: NavItemDraft): NavData {
  const next = cloneNavData(nav);
  const item = next.items.find((entry) => entry.id === itemId);
  if (!item) return next;
  const name = trimTo(draft.name, LIMITS.nameLength);
  if (name) item.name = name;
  item.icon = trimTo(draft.icon, LIMITS.iconLength);
  item.urls = sanitizeUrls(draft.urls);
  return next;
}

export function removeNavItem(nav: NavData, itemId: string): NavData {
  const next = cloneNavData(nav);
  next.items = next.items.filter((item) => item.id !== itemId);
  return next;
}

/** 上移 / 下移一位；越界时保持原顺序。 */
export function moveNavItem(nav: NavData, itemId: string, delta: -1 | 1): NavData {
  const next = cloneNavData(nav);
  const index = next.items.findIndex((item) => item.id === itemId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= next.items.length) return next;
  const [item] = next.items.splice(index, 1);
  next.items.splice(target, 0, item);
  return next;
}

export function setActiveEnv(nav: NavData, envId: string): NavData {
  const next = cloneNavData(nav);
  if (next.envs.some((env) => env.id === envId)) next.activeEnv = envId;
  return next;
}

/** 新增环境，返回新导航数据与环境 ID。 */
export function addEnv(nav: NavData, label: string): { nav: NavData; envId: string } {
  const next = cloneNavData(nav);
  const envId = nextEnvId(next.envs);
  next.envs.push({ id: envId, label: trimTo(label, 64) || envId });
  return { nav: next, envId };
}

export function renameEnv(nav: NavData, envId: string, label: string): NavData {
  const next = cloneNavData(nav);
  const env = next.envs.find((entry) => entry.id === envId);
  const trimmed = trimTo(label, 64);
  if (env && trimmed) env.label = trimmed;
  return next;
}

/** 删除环境：同步清理各站点在该环境下的网址，并在必要时修正 activeEnv。 */
export function removeEnv(nav: NavData, envId: string): NavData {
  const next = cloneNavData(nav);
  if (next.envs.length <= 1) return next;
  next.envs = next.envs.filter((env) => env.id !== envId);
  for (const item of next.items) delete item.urls[envId];
  if (!next.envs.some((env) => env.id === next.activeEnv)) {
    next.activeEnv = next.envs[0]?.id ?? next.activeEnv;
  }
  return next;
}

/** 从某个展示环境出发的回退顺序。 */
export function fallbackOrderFor(nav: NavData, displayEnv: string): string[] {
  return envFallbackOrder({ ...nav, activeEnv: displayEnv });
}

export interface NavCardModel {
  id: string;
  name: string;
  icon: ResolvedIcon;
  /** 当前展示环境下可用的地址，空串表示不可点击。 */
  url: string;
  available: boolean;
  /** 若地址来自回退环境，记录该环境 ID。 */
  fallbackEnv: string | null;
}

/** 生成导航卡片视图模型：环境回退与图标降级都在此处完成。 */
export function buildNavCards(nav: NavData, displayEnv: string): NavCardModel[] {
  const order = fallbackOrderFor(nav, displayEnv);
  return nav.items.map((item) => {
    const url = resolveNavUrl(item, displayEnv, order);
    const usedEnv = order.find((envId) => Boolean(item.urls[envId])) ?? null;
    return {
      id: item.id,
      name: item.name,
      icon: resolveIcon(item.icon, item.name),
      url,
      available: Boolean(url),
      fallbackEnv: usedEnv && usedEnv !== displayEnv ? usedEnv : null,
    };
  });
}

/** 某环境网址输入框的回退提示。 */
export function fallbackHint(
  nav: NavData,
  urls: Record<string, string> | null | undefined,
  envId: string,
): string {
  const map = urls ?? {};
  if (map[envId]) return '';
  const fallback = nav.envs.find((env) => env.id !== envId && Boolean(map[env.id]));
  return fallback ? `留空则回退至「${fallback.label}」` : '留空则该站点不可点击';
}

/** 站点表单初始值。 */
export function draftFromItem(item: NavItem | undefined): NavItemDraft {
  return {
    name: item?.name ?? '',
    icon: item?.icon ?? '',
    urls: { ...(item?.urls ?? {}) },
  };
}

/* ------------------------------------------------------------------ */
/* 环境会话覆盖（localStorage）                                        */
/* ------------------------------------------------------------------ */

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

/** 读取本地会话环境覆盖；数据损坏时返回 null。 */
export function readEnvOverride(storage: StorageLike | null | undefined): string | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.getItem(ENV_OVERRIDE_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'string') return parsed.trim() || null;
    const envId = asString(asRecord(parsed).envId).trim();
    return envId || null;
  } catch {
    // 兼容早期直接写入环境 ID 的裸字符串。
    const legacy = raw.trim();
    return /^[a-z0-9._-]{1,64}$/i.test(legacy) ? legacy : null;
  }
}

/** 写入 / 清除本地会话环境覆盖；写入失败（如隐私模式）静默忽略。 */
export function writeEnvOverride(
  storage: StorageLike | null | undefined,
  envId: string | null,
): void {
  if (!storage) return;
  try {
    if (!envId) {
      storage.removeItem?.(ENV_OVERRIDE_STORAGE_KEY);
      return;
    }
    storage.setItem(ENV_OVERRIDE_STORAGE_KEY, JSON.stringify({ envId }));
  } catch {
    /* localStorage 不可用时不影响展示。 */
  }
}

/** 本地覆盖仅在其环境仍存在时生效，否则回退到导航数据的 activeEnv。 */
export function resolveDisplayEnv(nav: NavData, override: string | null | undefined): string {
  if (override && nav.envs.some((env) => env.id === override)) return override;
  return nav.activeEnv;
}

/* ------------------------------------------------------------------ */
/* 写权与错误文案                                                      */
/* ------------------------------------------------------------------ */

/** 写权持有者的展示名称：内置插件用清单名称，其余直接展示 ID。 */
export function holderLabel(holderId: string | null | undefined): string {
  if (!holderId) return '其他插件';
  return findBuiltin(holderId)?.name ?? holderId;
}

/** `ctx.data.nav.write` 失败时的用户可读文案。 */
export function navWriteErrorMessage(
  result: NavWriteResult,
  holderId?: string | null,
): string {
  if (result.ok) return '';
  switch (result.reason) {
    case 'no-write-lock':
      return `导航写入被拒绝：写权由「${holderLabel(holderId)}」持有`;
    case 'invalid-data':
      return result.message
        ? `导航数据校验未通过：${result.message}`
        : '导航数据校验未通过';
    case 'network':
      return result.message ? `导航保存失败：${result.message}` : '导航保存失败：无法连接服务端';
    default:
      return '导航保存失败';
  }
}

/** 只读横幅文案。 */
export function readonlyBannerText(holderId: string | null | undefined): string {
  return `只读模式：导航写权由「${holderLabel(holderId)}」持有`;
}
