/**
 * 背景插件的纯逻辑：配置归一化、CSS 颜色校验与背景层样式计算。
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

export function asNumber(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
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
  /** 背景类型：跟随主题 / 渐变 / 纯色 / 图片。 */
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
  /** 上传的图片文件，随设置数据保存；优先生效。 */
  image: BackgroundImageFile | null;
  /** 图片模糊半径（px）。 */
  blur: number;
  /** 遮罩不透明度（0–1）。 */
  overlay: number;
}

/** 上传的背景图片：内容为 base64 data URL。 */
export interface BackgroundImageFile {
  name: string;
  dataUrl: string;
}

const IMAGE_DATA_URL = /^data:image\/[a-z0-9.+-]+;base64,/i;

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
    image: null,
    blur: 12,
    overlay: 0.35,
  };
}

/** 校验上传图片：仅接受 `data:image/*;base64,`，不解析内容。 */
export function normalizeImageFile(raw: unknown): BackgroundImageFile | null {
  const source = asRecord(raw);
  const dataUrl = asString(source.dataUrl);
  if (!IMAGE_DATA_URL.test(dataUrl)) return null;
  const name = trimTo(asString(source.name), 256) || '背景图片';
  return { name, dataUrl };
}

/** 宽容归一化：任何字段缺失或非法都回退到默认值。 */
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
    image: normalizeImageFile(source.image),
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

/**
 * 计算背景层与遮罩层样式。
 *
 * 「跟随主题」直接使用核心提供的主题变量，明暗切换无需重新渲染。
 */
export function backgroundCss(background: BackgroundConfig): BackgroundLayerStyles {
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

  if (background.type === 'image') {
    const imageUrl = background.image?.dataUrl ?? background.imageUrl;
    if (imageUrl) {
      const layer: Record<string, string> = {
        backgroundImage: `url("${imageUrl}")`,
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
  }

  if (background.type === 'solid') {
    return { mode: 'solid', layer: { backgroundColor: background.color }, overlay };
  }

  // 渐变；图片模式缺少可用地址时同样回退到渐变，避免空白背景。
  return { mode: 'gradient', layer: { backgroundImage: gradientCss(background) }, overlay };
}
