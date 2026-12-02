/**
 * 设置页样式令牌契约。
 *
 * 设置页外壳的全部视觉值都通过 `--sp-settings-*` 变量表达，默认回退到主题变量
 * （`--sp-*`）。挂载 `style.settings` 权限的插件可以覆盖这些令牌实现换肤；令牌是
 * 一份受控白名单，未列出的变量不允许写入，值也要经过安全校验，避免任意 CSS 注入。
 */
import { SETTINGS_STYLE_PERMISSION } from './types';

/** 令牌名前缀。 */
export const SETTINGS_TOKEN_PREFIX = '--sp-settings-';
/** 合法的设置页样式令牌名：任意 `--sp-settings-*` 自定义属性。 */
const SETTINGS_TOKEN_NAME_PATTERN = /^--sp-settings-[a-z0-9][a-z0-9-]*$/i;

export interface SettingsTokenSpec {
  /** 完整 CSS 变量名，如 `--sp-settings-surface`。 */
  name: string;
  /** 说明，用于管理界面展示。 */
  description: string;
}

/** 允许覆盖的设置页样式令牌白名单。 */
export const SETTINGS_TOKENS: readonly SettingsTokenSpec[] = [
  { name: '--sp-settings-surface', description: '对话框与浮动按钮主背景' },
  { name: '--sp-settings-surface-2', description: '次级表面（标签栏、悬浮态）' },
  { name: '--sp-settings-surface-3', description: '三级表面（悬停）' },
  { name: '--sp-settings-text', description: '主文字颜色' },
  { name: '--sp-settings-text-muted', description: '次要文字颜色' },
  { name: '--sp-settings-border', description: '边框颜色' },
  { name: '--sp-settings-accent', description: '强调/焦点颜色' },
  { name: '--sp-settings-radius', description: '对话框圆角' },
  { name: '--sp-settings-radius-sm', description: '小部件圆角' },
  { name: '--sp-settings-shadow', description: '对话框阴影' },
  { name: '--sp-settings-overlay', description: '遮罩背景' },
  { name: '--sp-settings-backdrop-blur', description: '遮罩模糊，如 `blur(2px)`' },
  { name: '--sp-settings-font', description: '字体族' },
  { name: '--sp-settings-fab-bg', description: '设置浮动按钮背景' },
  { name: '--sp-settings-fab-fg', description: '设置浮动按钮前景' },
  { name: '--sp-settings-fab-size', description: '浮动按钮边长' },
  { name: '--sp-settings-fab-radius', description: '浮动按钮圆角' },
  { name: '--sp-settings-tabs-bg', description: '标签栏背景' },
  { name: '--sp-settings-tabs-width', description: '标签栏宽度' },
  { name: '--sp-settings-dialog-width', description: '对话框宽度' },
  { name: '--sp-settings-dialog-height', description: '对话框高度' },
] as const;

/** 白名单令牌名集合。 */
export const SETTINGS_TOKEN_NAMES: readonly string[] = SETTINGS_TOKENS.map((token) => token.name);

/** 单条令牌值长度上限。 */
export const SETTINGS_TOKEN_VALUE_MAX = 256;

/** 禁止出现在令牌值中的片段：防止跳出 CSS 声明。 */
const FORBIDDEN_VALUE = /[;{}<>\\]|@import|expression\s*\(|javascript:|\/\*/i;

/** 令牌写入结果。 */
export type SettingsStyleResult =
  | { ok: true }
  | { ok: false; reason: 'no-permission' | 'no-write-lock' | 'invalid-token'; message?: string };

/** 单条令牌值校验。 */
export function validateSettingsTokenValue(
  value: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof value !== 'string') return { ok: false, error: '值必须是字符串' };
  const trimmed = value.trim();
  if (!trimmed) return { ok: false, error: '值不能为空' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f]/.test(trimmed)) return { ok: false, error: '值不能包含控制字符' };
  if (FORBIDDEN_VALUE.test(trimmed)) return { ok: false, error: '值包含不允许的字符或函数' };
  return { ok: true, value: trimmed };
}

/** 归一化并校验一组令牌。任一非法则整体失败，返回全部错误。 */
export function normalizeSettingsTokens(
  raw: unknown,
): { ok: true; tokens: Record<string, string> } | { ok: false; errors: string[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['令牌必须是对象'] };
  }
  const errors: string[] = [];
  const tokens: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!SETTINGS_TOKEN_NAME_PATTERN.test(name)) {
      errors.push(`非法令牌名（需以 ${SETTINGS_TOKEN_PREFIX} 开头）：${name}`);
      continue;
    }
    const validated = validateSettingsTokenValue(value);
    if (!validated.ok) {
      errors.push(`${name}: ${validated.error}`);
      continue;
    }
    tokens[name] = validated.value;
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, tokens };
}

/** 该字符串是否为一个已声明的设置页样式权限。 */
export function isSettingsStylePermission(value: string): boolean {
  return value === SETTINGS_STYLE_PERMISSION;
}
