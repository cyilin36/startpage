/**
 * 插件设置契约的读写辅助。
 *
 * 设置数据按点路径（如 `background.type`）映射到插件配置的嵌套结构；
 * 核心据此渲染表单并把字段值写回 `pluginSettings[id].data`。
 */
import { isUsableSearchTemplate } from './search';
import type {
  PluginConfig,
  PluginSettingsSchema,
  SettingsField,
  SettingsFileValue,
  SettingsListItem,
  SettingsSelectOption,
  SettingsVisibilityRule,
} from './types';

/** 判断字段是否属于纯交互/展示型非数据字段（不参与读写与持久化）。 */
export function isNonDataField(field: SettingsField): boolean {
  return field.type === 'action' || field.type === 'info';
}

function matchSingleVisibilityRule(rule: SettingsVisibilityRule, data: PluginConfig | undefined): boolean {
  const actual = getSettingValue(data, rule.key);
  if (rule.equals !== undefined && actual !== rule.equals) return false;
  if (rule.notEquals !== undefined && actual === rule.notEquals) return false;
  if (rule.in !== undefined && !rule.in.includes(actual as string | number | boolean)) return false;
  if (rule.truthy !== undefined && Boolean(actual) !== rule.truthy) return false;
  if (
    rule.equals === undefined &&
    rule.notEquals === undefined &&
    rule.in === undefined &&
    rule.truthy === undefined
  ) {
    return Boolean(actual);
  }
  return true;
}

/** 计算显隐规则（规则数组按全部满足 AND 求值）。 */
export function evaluateVisibility(
  rule: SettingsVisibilityRule | readonly SettingsVisibilityRule[] | undefined,
  data: PluginConfig | undefined,
): boolean {
  if (!rule) return true;
  if (Array.isArray(rule)) {
    return rule.every((item) => matchSingleVisibilityRule(item, data));
  }
  return matchSingleVisibilityRule(rule as SettingsVisibilityRule, data);
}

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

function createSettingsItemId(): string {
  const source = globalThis.crypto;
  if (source && typeof source.randomUUID === 'function') return source.randomUUID();
  return `settings-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function createDefaultListItem(field: SettingsField): SettingsListItem {
  const item: SettingsListItem = { id: createSettingsItemId() };
  for (const child of field.fields ?? []) {
    if (isNonDataField(child)) continue;
    setSettingValue(item, child.key, defaultFieldValue(child));
  }
  return item;
}

function itemValue(item: SettingsListItem, key: string): unknown {
  return getSettingValue(item, key);
}

/** 合并静态选项与当前设置数据中的动态选项。 */
export function resolveSelectOptions(
  field: SettingsField,
  data: PluginConfig | undefined,
): SettingsSelectOption[] {
  const options: SettingsSelectOption[] = [];
  const values = new Set<string>();
  for (const option of field.options ?? []) {
    if (!values.has(option.value)) {
      values.add(option.value);
      options.push({ ...option });
    }
  }
  const source = field.optionsSource;
  if (!source) return options;
  const raw = getSettingValue(data, source.key);
  if (!Array.isArray(raw)) return options;
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const value = itemValue(entry, source.valueKey);
    const label = itemValue(entry, source.labelKey);
    if (typeof value !== 'string' || !value || typeof label !== 'string' || !label) continue;
    if (values.has(value)) continue;
    values.add(value);
    options.push({ value, label });
  }
  return options;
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

/** 删除点路径对应的值，并清理因此变空的中间对象。 */
export function deleteSettingValue(target: PluginConfig, key: string): void {
  const segments = pathSegments(key);
  if (segments.length === 0) return;
  const parents: Array<{ node: Record<string, unknown>; segment: string }> = [];
  let current: Record<string, unknown> = target;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index] as string;
    const next = current[segment];
    if (!isRecord(next)) return;
    parents.push({ node: current, segment });
    current = next;
  }
  const leaf = segments[segments.length - 1] as string;
  if (!(leaf in current)) return;
  delete current[leaf];
  for (let index = parents.length - 1; index >= 0; index -= 1) {
    const { node, segment } = parents[index]!;
    const child = node[segment];
    if (isRecord(child) && Object.keys(child).length === 0) {
      delete node[segment];
    } else {
      break;
    }
  }
}

function fieldsHaveSecret(fields: readonly SettingsField[] | undefined): boolean {
  if (!fields) return false;
  for (const field of fields) {
    if (field.secret === true) return true;
    if (field.type === 'list' && fieldsHaveSecret(field.fields)) return true;
  }
  return false;
}

/** 设置契约中是否包含任意敏感字段（含列表子字段）。 */
export function schemaHasSecretFields(schema: PluginSettingsSchema | undefined): boolean {
  if (!schema) return false;
  return schema.sections.some((section) => fieldsHaveSecret(section.fields));
}

function splitFieldsBySecret(
  fields: readonly SettingsField[],
  publicData: PluginConfig,
  secretData: PluginConfig,
): void {
  for (const field of fields) {
    if (isNonDataField(field)) continue;
    const value = getSettingValue(publicData, field.key);
    if (field.secret === true) {
      if (value !== undefined) {
        setSettingValue(secretData, field.key, value);
        deleteSettingValue(publicData, field.key);
      }
      continue;
    }
    if (field.type === 'list' && field.fields && fieldsHaveSecret(field.fields) && Array.isArray(value)) {
      const publicItems: SettingsListItem[] = [];
      const secretItems: SettingsListItem[] = [];
      for (const rawItem of value) {
        if (!isRecord(rawItem)) continue;
        const pubItem = cloneSettingsData(rawItem);
        const secItem: SettingsListItem = {};
        splitFieldsBySecret(field.fields, pubItem, secItem);
        publicItems.push(pubItem);
        if (Object.keys(secItem).length > 0 && typeof rawItem.id === 'string' && rawItem.id) {
          secretItems.push({ id: rawItem.id, ...secItem });
        }
      }
      setSettingValue(publicData, field.key, publicItems);
      if (secretItems.length > 0) setSettingValue(secretData, field.key, secretItems);
      else deleteSettingValue(secretData, field.key);
    }
  }
}

/** 按设置契约把配置拆分为普通设置与敏感设置两部分。 */
export function splitSettingsBySecret(
  schema: PluginSettingsSchema | undefined,
  data: PluginConfig,
): { publicData: PluginConfig; secretData: PluginConfig } {
  const publicData = cloneSettingsData(data);
  const secretData: PluginConfig = {};
  if (!schema) return { publicData, secretData };
  for (const section of schema.sections) {
    splitFieldsBySecret(section.fields, publicData, secretData);
  }
  return { publicData, secretData };
}

function mergeRecordValues(base: Record<string, unknown>, overlay: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overlay)) {
    if (FORBIDDEN_SEGMENTS.has(key)) continue;
    const existing = result[key];
    if (isRecord(existing) && isRecord(value)) {
      result[key] = mergeRecordValues(existing, value);
    } else if (Array.isArray(existing) && Array.isArray(value)) {
      const byId = new Map<string, Record<string, unknown>>();
      let allHaveId = value.length > 0;
      for (const item of value) {
        if (isRecord(item) && typeof item.id === 'string' && item.id) {
          byId.set(item.id, item);
        } else {
          allHaveId = false;
          break;
        }
      }
      if (allHaveId && existing.every((item) => isRecord(item) && typeof item.id === 'string' && item.id)) {
        result[key] = existing.map((item) => {
          const record = item as Record<string, unknown>;
          const secretItem = byId.get(record.id as string);
          return secretItem ? mergeRecordValues(record, secretItem) : record;
        });
      } else {
        result[key] = value;
      }
    } else {
      result[key] = value;
    }
  }
  return result;
}

/** 合并普通设置与服务端敏感设置，用于表单回显及后端插件读取完整配置。 */
export function mergeSettingsData(
  publicData: PluginConfig | undefined,
  secretData: PluginConfig | undefined,
): PluginConfig {
  const base = cloneSettingsData(publicData ?? {});
  const overlay = cloneSettingsData(secretData ?? {});
  if (Object.keys(overlay).length === 0) return base;
  return mergeRecordValues(base, overlay);
}

/** 字段默认值：优先使用声明值，否则按类型给出空值。 */
export function defaultFieldValue(
  field: SettingsField,
): string | number | boolean | SettingsFileValue | SettingsFileValue[] | SettingsListItem[] | null {
  if (isNonDataField(field)) return null;
  if (field.type === 'file') return field.multiple ? [] : null;
  if (field.type === 'list') return [];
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

/** 托管图片的运行时引用；普通文件字段与导出包仍使用 SettingsFileValue。 */
export interface SettingsImageAsset extends Omit<SettingsFileValue, 'dataUrl'> {
  assetUrl: string;
}

export function isSettingsImageAsset(value: unknown): value is SettingsImageAsset {
  if (!isRecord(value)) return false;
  return typeof value.assetUrl === 'string' && /^\/api\/settings\/assets\/[a-f0-9]{64}$/.test(value.assetUrl)
    && typeof value.name === 'string' && value.name.length > 0
    && typeof value.type === 'string' && /^image\/[a-z0-9.+-]+$/i.test(value.type)
    && typeof value.size === 'number' && Number.isSafeInteger(value.size) && value.size >= 0
    && !('dataUrl' in value);
}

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

export type SettingsFileEntry = SettingsFileValue | SettingsImageAsset;

export function isSettingsFileEntry(value: unknown): value is SettingsFileEntry {
  return isSettingsFileValue(value) || isSettingsImageAsset(value);
}

/** 读取文件/图片字段的可展示地址（兼容托管引用 assetUrl 与内联 dataUrl）。 */
export function settingsFileSrc(file: SettingsFileEntry): string {
  return 'assetUrl' in file ? file.assetUrl : file.dataUrl;
}

/** 读取文件字段的当前值：结构非法的项被丢弃，同时兼容内联 dataUrl 与托管 assetUrl。 */
export function readFileFieldValue(
  data: PluginConfig | undefined,
  field: SettingsField,
): SettingsFileEntry | SettingsFileEntry[] | null {
  const raw = getSettingValue(data, field.key);
  if (field.multiple) {
    return Array.isArray(raw) ? raw.filter(isSettingsFileEntry) : [];
  }
  return isSettingsFileEntry(raw) ? raw : null;
}

/** 读取字段当前值：类型不符时回退默认值。 */
export function readFieldValue(
  data: PluginConfig | undefined,
  field: SettingsField,
):
  | string
  | number
  | boolean
  | SettingsFileEntry
  | SettingsFileEntry[]
  | SettingsListItem[]
  | null {
  if (isNonDataField(field)) return null;
  if (field.type === 'file') return readFileFieldValue(data, field);
  const raw = getSettingValue(data, field.key);
  if (field.type === 'list') {
    if (!Array.isArray(raw)) return [];
    return raw.filter(isRecord).map((entry) => ({
      ...entry,
      id: typeof entry.id === 'string' && entry.id ? entry.id : createSettingsItemId(),
    }));
  }
  switch (field.type) {
    case 'boolean':
      return typeof raw === 'boolean' ? raw : defaultFieldValue(field);
    case 'number':
    case 'range': {
      const value = typeof raw === 'number' ? raw : Number(raw);
      return Number.isFinite(value) ? value : defaultFieldValue(field);
    }
    case 'select':
      // 旧版导航将列数保存为数字；仅在存在对应选项时按字符串回显。
      if (typeof raw === 'number' && resolveSelectOptions(field, data ?? {}).some((option) => option.value === String(raw))) {
        return String(raw);
      }
      return typeof raw === 'string' ? raw : defaultFieldValue(field);
    default:
      return typeof raw === 'string' ? raw : defaultFieldValue(field);
  }
}

/** 是否为十六进制颜色（可用于原生颜色选择器）。 */
export function isHexColor(value: string): boolean {
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim());
}

export type FieldCoerceResult =
  | {
      ok: true;
      value:
        | string
        | number
        | boolean
        | SettingsFileEntry
        | SettingsFileEntry[]
        | SettingsListItem[]
        | null;
    }
  | { ok: false; error: string };

function requiredValue(field: SettingsField, value: unknown): string | null {
  if (!field.required) return null;
  const missing = Array.isArray(value)
    ? value.length === 0
    : value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
  return missing ? `${field.label} 为必填项` : null;
}

/** 把值按字段契约归一化并校验；context 用于动态 select 的选项来源。 */
export function coerceFieldValue(
  field: SettingsField,
  raw: unknown,
  context?: PluginConfig,
): FieldCoerceResult {
  if (isNonDataField(field)) {
    return { ok: true, value: null };
  }
  if (field.type === 'list') {
    if (!Array.isArray(raw)) return { ok: false, error: `${field.label} 必须是列表` };
    const items: SettingsListItem[] = [];
    const ids = new Set<string>();
    for (const [index, value] of raw.entries()) {
      if (!isRecord(value)) return { ok: false, error: `${field.label}第 ${index + 1} 项必须是对象` };
      let id = typeof value.id === 'string' && value.id.trim() ? value.id : createSettingsItemId();
      if (ids.has(id)) id = createSettingsItemId();
      ids.add(id);
      const item: SettingsListItem = { ...value, id };
      for (const child of field.fields ?? []) {
        if (isNonDataField(child)) continue;
        const result = coerceFieldValue(child, getSettingValue(item, child.key), context);
        if (!result.ok) return { ok: false, error: `${field.label}第 ${index + 1} 项：${result.error}` };
        setSettingValue(item, child.key, result.value);
      }
      items.push(item);
    }
    const requiredError = requiredValue(field, items);
    return requiredError ? { ok: false, error: requiredError } : { ok: true, value: items };
  }

  if (field.type === 'file') {
    if (field.multiple) {
      if (raw === null || raw === undefined) return field.required
        ? { ok: false, error: `${field.label} 为必填项` }
        : { ok: true, value: [] };
      if (!Array.isArray(raw)) return { ok: false, error: `${field.label} 必须是文件列表` };
      const files = raw.filter(isSettingsFileEntry);
      if (files.length !== raw.length) return { ok: false, error: `${field.label} 包含无效文件` };
      const requiredError = requiredValue(field, files);
      return requiredError ? { ok: false, error: requiredError } : { ok: true, value: files };
    }
    if (raw === null || raw === undefined) {
      return field.required ? { ok: false, error: `${field.label} 为必填项` } : { ok: true, value: null };
    }
    if (!isSettingsFileEntry(raw)) return { ok: false, error: `${field.label} 必须是文件` };
    return { ok: true, value: raw };
  }

  let value: string | number | boolean;
  switch (field.type) {
    case 'boolean':
      if (typeof raw !== 'boolean') return { ok: false, error: `${field.label} 必须是布尔值` };
      value = raw;
      break;
    case 'number':
    case 'range': {
      const numberValue = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(numberValue)) return { ok: false, error: `${field.label} 必须是数字` };
      if (field.min !== undefined && numberValue < field.min) return { ok: false, error: `${field.label} 不能小于 ${field.min}` };
      if (field.max !== undefined && numberValue > field.max) return { ok: false, error: `${field.label} 不能大于 ${field.max}` };
      value = numberValue;
      break;
    }
    case 'select': {
      value = typeof raw === 'string' ? raw : '';
      const valid = resolveSelectOptions(field, context).some((option) => option.value === value);
      if (!valid) return { ok: false, error: `${field.label} 的取值不在可选项内` };
      break;
    }
    default:
      value = typeof raw === 'string' ? raw : String(raw ?? '');
      if (field.maxLength !== undefined && value.length > field.maxLength) {
        return { ok: false, error: `${field.label} 最多 ${field.maxLength} 个字符` };
      }
      if (field.format === 'search-url-template') {
        value = value.trim();
        if (!isUsableSearchTemplate(value)) {
          return { ok: false, error: `${field.label} 必须是包含 {q} 的有效 http(s) 地址` };
        }
      }
      if (field.pattern) {
        try {
          if (!new RegExp(field.pattern).test(value)) return { ok: false, error: `${field.label} 格式不正确` };
        } catch {
          return { ok: false, error: `${field.label} 的校验规则无效` };
        }
      }
      break;
  }
  const requiredError = requiredValue(field, value);
  return requiredError ? { ok: false, error: requiredError } : { ok: true, value };
}
