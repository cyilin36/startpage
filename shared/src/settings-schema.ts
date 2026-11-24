/**
 * 插件设置契约的读写辅助。
 *
 * 设置数据按点路径（如 `background.type`）映射到插件配置的嵌套结构；
 * 核心据此渲染表单并把字段值写回 `pluginSettings[id].data`。
 */
import type { PluginConfig, SettingsField, SettingsFileValue } from './types';

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

function pathSegments(key: string): string[] {
  return key
    .split('.')
    .map((segment) => segment.trim())
    .filter((segment) => segment && !FORBIDDEN_SEGMENTS.has(segment));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 读取点路径对应的值。 */
export function getSettingValue(data: PluginConfig | undefined, key: string): unknown {
  if (!data) return undefined;
  let current: unknown = data;
  for (const segment of pathSegments(key)) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

/** 深拷贝设置数据（仅处理普通对象与数组）。 */
export function cloneSettingsData(data: PluginConfig): PluginConfig {
  return JSON.parse(JSON.stringify(data ?? {})) as PluginConfig;
}

/**
 * 将值写入点路径，必要时创建中间对象。
 * 直接修改传入对象，调用方应先做深拷贝。
 */
export function setSettingValue(target: PluginConfig, key: string, value: unknown): void {
  const segments = pathSegments(key);
  if (segments.length === 0) return;
  let current: Record<string, unknown> = target;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index] as string;
    const next = current[segment];
    if (!isRecord(next)) {
      current[segment] = {};
    }
    current = current[segment] as Record<string, unknown>;
  }
  current[segments[segments.length - 1] as string] = value;
}

/** 字段默认值：优先使用声明值，否则按类型给出空值。 */
export function defaultFieldValue(
  field: SettingsField,
): string | number | boolean | SettingsFileValue | SettingsFileValue[] | null {
  if (field.type === 'file') return field.multiple ? [] : null;
  if (field.default !== undefined) return field.default;
  switch (field.type) {
    case 'boolean':
      return false;
    case 'number':
    case 'range':
      return field.min ?? 0;
    case 'select':
      return field.options?.[0]?.value ?? '';
    default:
      return '';
  }
}

/* ------------------------------------------------------------------ */
/* 文件字段值                                                          */
/* ------------------------------------------------------------------ */

/** 文件字段值的结构校验：只接受 `data:` 开头的 base64 内容。 */
export function isSettingsFileValue(value: unknown): value is SettingsFileValue {
  if (!isRecord(value)) return false;
  const { name, type, size, dataUrl } = value;
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name.length <= 1024 &&
    typeof type === 'string' &&
    type.length <= 256 &&
    typeof size === 'number' &&
    Number.isFinite(size) &&
    size >= 0 &&
    typeof dataUrl === 'string' &&
    dataUrl.startsWith('data:') &&
    dataUrl.includes(';base64,')
  );
}

/** 读取文件字段的当前值：结构非法的项被丢弃。 */
export function readFileFieldValue(
  data: PluginConfig | undefined,
  field: SettingsField,
): SettingsFileValue | SettingsFileValue[] | null {
  const raw = getSettingValue(data, field.key);
  if (field.multiple) {
    return Array.isArray(raw) ? raw.filter(isSettingsFileValue) : [];
  }
  return isSettingsFileValue(raw) ? raw : null;
}

/** 读取字段当前值：类型不符时回退默认值。 */
export function readFieldValue(
  data: PluginConfig | undefined,
  field: SettingsField,
):
  | string
  | number
  | boolean
  | SettingsFileValue
  | SettingsFileValue[]
  | null {
  if (field.type === 'file') return readFileFieldValue(data, field);
  const raw = getSettingValue(data, field.key);
  switch (field.type) {
    case 'boolean':
      return typeof raw === 'boolean' ? raw : defaultFieldValue(field);
    case 'number':
    case 'range': {
      const value = typeof raw === 'number' ? raw : Number(raw);
      return Number.isFinite(value) ? value : defaultFieldValue(field);
    }
    default:
      return typeof raw === 'string' ? raw : defaultFieldValue(field);
  }
}

/** 是否为十六进制颜色（可用于原生颜色选择器）。 */
export function isHexColor(value: string): boolean {
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
}

export type FieldCoerceResult =
  | { ok: true; value: string | number | boolean | SettingsFileValue | SettingsFileValue[] | null }
  | { ok: false; error: string };

/** 把表单原始值按字段类型归一化并校验。 */
export function coerceFieldValue(field: SettingsField, raw: unknown): FieldCoerceResult {
  if (field.type === 'file') {
    if (field.multiple) {
      if (raw === null || raw === undefined) return { ok: true, value: [] };
      if (!Array.isArray(raw)) return { ok: false, error: `${field.label} 必须是文件列表` };
      const files = raw.filter(isSettingsFileValue);
      if (files.length !== raw.length) {
        return { ok: false, error: `${field.label} 包含无效文件` };
      }
      return { ok: true, value: files };
    }
    if (raw === null || raw === undefined) return { ok: true, value: null };
    return isSettingsFileValue(raw)
      ? { ok: true, value: raw }
      : { ok: false, error: `${field.label} 必须是文件` };
  }
  switch (field.type) {
    case 'boolean':
      return typeof raw === 'boolean'
        ? { ok: true, value: raw }
        : { ok: false, error: `${field.label} 必须是布尔值` };
    case 'number':
    case 'range': {
      const value = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(value)) return { ok: false, error: `${field.label} 必须是数字` };
      if (field.min !== undefined && value < field.min) {
        return { ok: false, error: `${field.label} 不能小于 ${field.min}` };
      }
      if (field.max !== undefined && value > field.max) {
        return { ok: false, error: `${field.label} 不能大于 ${field.max}` };
      }
      return { ok: true, value };
    }
    case 'select': {
      const value = typeof raw === 'string' ? raw : '';
      const valid = (field.options ?? []).some((option) => option.value === value);
      return valid
        ? { ok: true, value }
        : { ok: false, error: `${field.label} 的取值不在可选项内` };
    }
    default: {
      const value = typeof raw === 'string' ? raw : String(raw ?? '');
      if (field.maxLength !== undefined && value.length > field.maxLength) {
        return { ok: false, error: `${field.label} 最多 ${field.maxLength} 个字符` };
      }
      return { ok: true, value };
    }
  }
}
