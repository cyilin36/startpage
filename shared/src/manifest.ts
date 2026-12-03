import {
  BASE_IDENTIFIERS,
  DATA_NAV_PERMISSION,
  DATA_SETTINGS_PERMISSION,
  PLUGIN_STORAGE_PERMISSION,
  SETTINGS_STYLE_PERMISSION,
} from './types';
import type {
  BaseIdentifier,
  PluginActionConfirm,
  PluginActionPlacement,
  PluginActionSpec,
  PluginActionTone,
  PluginManifest,
  PluginSettingsSchema,
  SettingsField,
  SettingsFieldType,
  SettingsLayout,
  SettingsPanelId,
  SettingsSection,
  SettingsVisibilityRule,
  WorkAreaAnchor,
  WorkAreaSpec,
} from './types';
import { isPlainObject, isSafeHref } from './nav';
import { normalizePluginPrerequisites } from './repository';

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const VERSION_PATTERN = /^\S{1,64}$/;
const IDENTIFIER_PATTERN = /^\S+$/;
/** 合法的 CSS 长度/尺寸表达式（支持 px/%/rem/em/vh/vw/dvh/calc/min/max/clamp/fit-content 等，仅拦截注入字符）。 */
const FORBIDDEN_CSS_VALUE = /[;{}<>\\]|url\s*\(|@import|expression\s*\(|javascript:|\/\*/i;
const SETTING_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const ACTION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;
const SETTINGS_FIELD_TYPES: readonly SettingsFieldType[] = [
  'text',
  'password',
  'textarea',
  'number',
  'boolean',
  'select',
  'color',
  'range',
  'file',
  'list',
  'action',
  'info',
];
const SETTINGS_LAYOUTS: readonly SettingsLayout[] = ['horizontal', 'vertical'];
const ACTION_TONES: readonly PluginActionTone[] = ['default', 'primary', 'danger', 'ghost'];
const ACTION_PLACEMENTS: readonly PluginActionPlacement[] = [
  'settings-header',
  'settings-footer',
  'plugins-row',
  'toolbar',
];
const SETTINGS_PANELS: readonly SettingsPanelId[] = [
  'plugins',
  'plugin-settings',
  'conflicts',
  'data',
  'recovery',
  'about',
];

const ANCHORS: readonly WorkAreaAnchor[] = [
  'fullscreen',
  'top-left',
  'top-center',
  'top-right',
  'left-center',
  'center',
  'right-center',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

export function isBaseIdentifier(identifier: string): identifier is BaseIdentifier {
  return (BASE_IDENTIFIERS as readonly string[]).includes(identifier);
}

function validateWorkArea(raw: unknown, errors: string[]): WorkAreaSpec | undefined {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    errors.push('workArea 必须是对象');
    return undefined;
  }
  const spec: WorkAreaSpec = {};
  if (raw.anchor !== undefined) {
    if (typeof raw.anchor !== 'string' || !ANCHORS.includes(raw.anchor as WorkAreaAnchor)) {
      errors.push(`workArea.anchor 必须是 ${ANCHORS.join('/')} 之一`);
    } else {
      spec.anchor = raw.anchor as WorkAreaAnchor;
    }
  }
  for (const key of ['width', 'height', 'offsetX', 'offsetY'] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    // eslint-disable-next-line no-control-regex
    if (typeof value !== 'string' || !value.trim() || /[\u0000-\u001f]/.test(value) || FORBIDDEN_CSS_VALUE.test(value)) {
      errors.push(`workArea.${key} 必须是合法的 CSS 长度`);
    } else {
      spec[key] = value.trim();
    }
  }
  return spec;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateSettingsLayout(
  raw: unknown,
  path: string,
  errors: string[],
): SettingsLayout | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !SETTINGS_LAYOUTS.includes(raw as SettingsLayout)) {
    errors.push(`${path}.layout 必须是 ${SETTINGS_LAYOUTS.join('/')} 之一`);
    return undefined;
  }
  return raw as SettingsLayout;
}

function isPrimitiveRuleValue(value: unknown): value is string | number | boolean {
  return (
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    typeof value === 'boolean'
  );
}

function validateSingleVisibilityRule(
  raw: unknown,
  path: string,
  errors: string[],
): SettingsVisibilityRule | undefined {
  if (!isPlainObject(raw)) {
    errors.push(`${path} 必须是对象`);
    return undefined;
  }
  const key = typeof raw.key === 'string' ? raw.key.trim() : '';
  if (!SETTING_KEY_PATTERN.test(key)) {
    errors.push(`${path}.key 必须为字母数字与 ._- 组合`);
    return undefined;
  }
  const rule: SettingsVisibilityRule = { key };
  if (raw.equals !== undefined) {
    if (!isPrimitiveRuleValue(raw.equals)) errors.push(`${path}.equals 必须是字符串、数字或布尔值`);
    else rule.equals = raw.equals;
  }
  if (raw.notEquals !== undefined) {
    if (!isPrimitiveRuleValue(raw.notEquals)) errors.push(`${path}.notEquals 必须是字符串、数字或布尔值`);
    else rule.notEquals = raw.notEquals;
  }
  if (raw.in !== undefined) {
    if (!Array.isArray(raw.in) || !raw.in.every(isPrimitiveRuleValue)) {
      errors.push(`${path}.in 必须是基础值数组`);
    } else {
      rule.in = [...raw.in];
    }
  }
  if (raw.truthy !== undefined) {
    if (typeof raw.truthy !== 'boolean') errors.push(`${path}.truthy 必须是布尔值`);
    else rule.truthy = raw.truthy;
  }
  return rule;
}

function validateVisibilityRule(
  raw: unknown,
  path: string,
  errors: string[],
): SettingsVisibilityRule | SettingsVisibilityRule[] | undefined {
  if (raw === undefined) return undefined;
  if (Array.isArray(raw)) {
    const rules: SettingsVisibilityRule[] = [];
    raw.forEach((item, index) => {
      const parsed = validateSingleVisibilityRule(item, `${path}[${index}]`, errors);
      if (parsed) rules.push(parsed);
    });
    return rules;
  }
  return validateSingleVisibilityRule(raw, path, errors);
}

function validateActionConfirm(
  raw: unknown,
  path: string,
  errors: string[],
): string | PluginActionConfirm | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) errors.push(`${path}.confirm 不能为空`);
    return text || undefined;
  }
  if (!isPlainObject(raw)) {
    errors.push(`${path}.confirm 必须是字符串或对象`);
    return undefined;
  }
  const message = typeof raw.message === 'string' ? raw.message.trim() : '';
  if (!message) errors.push(`${path}.confirm.message 必填`);
  for (const textKey of ['title', 'confirmLabel', 'cancelLabel'] as const) {
    if (raw[textKey] !== undefined && typeof raw[textKey] !== 'string') {
      errors.push(`${path}.confirm.${textKey} 必须是字符串`);
    }
  }
  if (raw.danger !== undefined && typeof raw.danger !== 'boolean') {
    errors.push(`${path}.confirm.danger 必须是布尔值`);
  }
  if (!message) return undefined;
  const result: PluginActionConfirm = { message };
  if (typeof raw.title === 'string' && raw.title.trim()) result.title = raw.title.trim();
  if (typeof raw.confirmLabel === 'string' && raw.confirmLabel.trim()) result.confirmLabel = raw.confirmLabel.trim();
  if (typeof raw.cancelLabel === 'string' && raw.cancelLabel.trim()) result.cancelLabel = raw.cancelLabel.trim();
  if (raw.danger === true) result.danger = true;
  return result;
}

function validateOpenSettings(
  raw: unknown,
  path: string,
  errors: string[],
): boolean | SettingsPanelId | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string' && SETTINGS_PANELS.includes(raw as SettingsPanelId)) {
    return raw as SettingsPanelId;
  }
  errors.push(`${path}.openSettings 必须是布尔值或有效面板 ID`);
  return undefined;
}

function validateActionSpec(
  raw: unknown,
  path: string,
  errors: string[],
  seenIds: Set<string>,
  defaultPlacements: PluginActionPlacement[],
): PluginActionSpec | null {
  const startErrors = errors.length;
  if (!isPlainObject(raw)) {
    errors.push(`${path} 必须是对象`);
    return null;
  }
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!ACTION_ID_PATTERN.test(id)) {
    errors.push(`${path}.id 必须为字母数字与 ._-: 组合`);
  } else if (seenIds.has(id)) {
    errors.push(`${path}.id 重复：${id}`);
  }
  seenIds.add(id);
  const label = typeof raw.label === 'string' ? raw.label.trim() : '';
  if (!label) errors.push(`${path}.label 必填`);

  for (const textKey of ['description', 'icon', 'busyLabel', 'backendRoute', 'method', 'badge'] as const) {
    if (raw[textKey] !== undefined && typeof raw[textKey] !== 'string') {
      errors.push(`${path}.${textKey} 必须是字符串`);
    }
  }
  if (raw.tone !== undefined && (typeof raw.tone !== 'string' || !ACTION_TONES.includes(raw.tone as PluginActionTone))) {
    errors.push(`${path}.tone 必须是 ${ACTION_TONES.join('/')} 之一`);
  }
  let placements: PluginActionPlacement[] | undefined;
  if (raw.placements !== undefined) {
    if (!Array.isArray(raw.placements) || raw.placements.length === 0) {
      errors.push(`${path}.placements 必须是非空数组`);
    } else {
      placements = [];
      for (const item of raw.placements) {
        if (typeof item !== 'string' || !ACTION_PLACEMENTS.includes(item as PluginActionPlacement)) {
          errors.push(`${path}.placements 包含未知位置：${String(item)}`);
        } else if (!placements.includes(item as PluginActionPlacement)) {
          placements.push(item as PluginActionPlacement);
        }
      }
    }
  }
  const confirm = validateActionConfirm(raw.confirm, path, errors);
  const openSettings = validateOpenSettings(raw.openSettings, path, errors);
  if (raw.openUrl !== undefined) {
    if (typeof raw.openUrl !== 'string' || !isSafeHref(raw.openUrl)) {
      errors.push(`${path}.openUrl 必须是合法的 http(s) 地址`);
    }
  }
  for (const boolKey of ['closeSettingsAfter', 'disabled', 'active'] as const) {
    if (raw[boolKey] !== undefined && typeof raw[boolKey] !== 'boolean') {
      errors.push(`${path}.${boolKey} 必须是布尔值`);
    }
  }
  if (errors.length > startErrors) return null;
  const spec: PluginActionSpec = {
    id,
    label,
    placements: placements ?? [...defaultPlacements],
  };
  if (typeof raw.description === 'string' && raw.description.trim()) spec.description = raw.description.trim();
  if (typeof raw.tone === 'string') spec.tone = raw.tone as PluginActionTone;
  if (typeof raw.icon === 'string' && raw.icon.trim()) spec.icon = raw.icon.trim();
  if (confirm !== undefined) spec.confirm = confirm;
  if (typeof raw.busyLabel === 'string' && raw.busyLabel.trim()) spec.busyLabel = raw.busyLabel.trim();
  if (typeof raw.backendRoute === 'string' && raw.backendRoute.trim()) spec.backendRoute = raw.backendRoute.trim();
  if (typeof raw.method === 'string' && raw.method.trim()) spec.method = raw.method.trim().toUpperCase();
  if (typeof raw.openUrl === 'string' && raw.openUrl.trim()) spec.openUrl = raw.openUrl.trim();
  if (openSettings !== undefined) spec.openSettings = openSettings;
  if (raw.closeSettingsAfter === true) spec.closeSettingsAfter = true;
  if (raw.disabled === true) spec.disabled = true;
  if (raw.active === true) spec.active = true;
  if (typeof raw.badge === 'string' && raw.badge.trim()) spec.badge = raw.badge.trim();
  return spec;
}

function validateActionList(
  raw: unknown,
  path: string,
  errors: string[],
  defaultPlacements: PluginActionPlacement[],
): PluginActionSpec[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    errors.push(`${path} 必须是数组`);
    return undefined;
  }
  const actions: PluginActionSpec[] = [];
  const seenIds = new Set<string>();
  raw.forEach((item, index) => {
    const parsed = validateActionSpec(item, `${path}[${index}]`, errors, seenIds, defaultPlacements);
    if (parsed) actions.push(parsed);
  });
  return actions;
}

function validateSettingsField(
  raw: unknown,
  path: string,
  errors: string[],
  seenKeys: Set<string>,
): SettingsField | null {
  const startErrors = errors.length;
  if (!isPlainObject(raw)) {
    errors.push(`${path} 必须是对象`);
    return null;
  }
  const key = typeof raw.key === 'string' ? raw.key.trim() : '';
  if (!SETTING_KEY_PATTERN.test(key)) {
    errors.push(`${path}.key 必须为字母数字与 ._- 组合`);
  } else if (seenKeys.has(key)) {
    errors.push(`${path}.key 重复：${key}`);
  }
  seenKeys.add(key);
  const type = typeof raw.type === 'string' ? (raw.type as SettingsFieldType) : undefined;
  if (!type || !SETTINGS_FIELD_TYPES.includes(type)) {
    errors.push(`${path}.type 必须是 ${SETTINGS_FIELD_TYPES.join('/')} 之一`);
  }
  const label = typeof raw.label === 'string' ? raw.label.trim() : '';
  if (!label) errors.push(`${path}.label 必填`);
  for (const textKey of ['description', 'placeholder'] as const) {
    if (raw[textKey] !== undefined && typeof raw[textKey] !== 'string') {
      errors.push(`${path}.${textKey} 必须是字符串`);
    }
  }
  if (raw.required !== undefined && typeof raw.required !== 'boolean') {
    errors.push(`${path}.required 必须是布尔值`);
  }
  if (raw.format !== undefined) {
    if (raw.format !== 'search-url-template') {
      errors.push(`${path}.format 必须是 search-url-template`);
    } else if (type !== 'text' && type !== 'textarea') {
      errors.push(`${path}.format 只适用于 text/textarea`);
    }
  }
  if (raw.pattern !== undefined) {
    if (typeof raw.pattern !== 'string') {
      errors.push(`${path}.pattern 必须是字符串`);
    } else {
      try {
        new RegExp(raw.pattern);
      } catch {
        errors.push(`${path}.pattern 必须是合法正则表达式`);
      }
    }
  }
  if (raw.maxLength !== undefined && (!isFiniteNumber(raw.maxLength) || raw.maxLength <= 0)) {
    errors.push(`${path}.maxLength 必须是正数`);
  }
  if (raw.rows !== undefined && (!isFiniteNumber(raw.rows) || raw.rows <= 0)) {
    errors.push(`${path}.rows 必须是正数`);
  }
  if (type === 'number' || type === 'range') {
    for (const numKey of ['min', 'max', 'step'] as const) {
      if (raw[numKey] !== undefined && !isFiniteNumber(raw[numKey])) {
        errors.push(`${path}.${numKey} 必须是数字`);
      }
    }
    if (type === 'range' && (raw.min === undefined || raw.max === undefined)) {
      errors.push(`${path} 的 range 字段必须声明 min 与 max`);
    }
  }

  let options: SettingsField['options'];
  if (type === 'select') {
    const hasOptions = raw.options !== undefined;
    const hasSource = raw.optionsSource !== undefined;
    if (!hasOptions && !hasSource) errors.push(`${path}.options 或 optionsSource 至少声明一项`);
    if (hasOptions) {
      if (!Array.isArray(raw.options) || raw.options.length === 0) {
        errors.push(`${path}.options 必填且不能为空`);
      } else {
        options = [];
        const seenValues = new Set<string>();
        raw.options.forEach((option, index) => {
          if (!isPlainObject(option)) {
            errors.push(`${path}.options[${index}] 必须是对象`);
            return;
          }
          const value = typeof option.value === 'string' ? option.value : null;
          const optionLabel = typeof option.label === 'string' ? option.label.trim() : '';
          if (value === null || !optionLabel) {
            errors.push(`${path}.options[${index}] 需要字符串 value 与非空 label`);
            return;
          }
          if (seenValues.has(value)) {
            errors.push(`${path}.options[${index}].value 重复：${value}`);
            return;
          }
          seenValues.add(value);
          options!.push({ value, label: optionLabel });
        });
      }
    }
    if (hasSource) {
      const source = raw.optionsSource;
      if (!isPlainObject(source)) {
        errors.push(`${path}.optionsSource 必须是对象`);
      } else {
        for (const keyName of ['key', 'valueKey', 'labelKey'] as const) {
          if (typeof source[keyName] !== 'string' || !SETTING_KEY_PATTERN.test(source[keyName].trim())) {
            errors.push(`${path}.optionsSource.${keyName} 必须是合法字段路径`);
          }
        }
      }
    }
  } else if (raw.options !== undefined || raw.optionsSource !== undefined) {
    errors.push(`${path}.options/optionsSource 只适用于 select`);
  }

  let fields: SettingsField[] | undefined;
  if (type === 'list') {
    if (raw.fields !== undefined) {
      if (!Array.isArray(raw.fields)) {
        errors.push(`${path}.fields 必须是数组`);
      } else {
        fields = [];
        const nestedKeys = new Set<string>();
        raw.fields.forEach((child, index) => {
          const parsed = validateSettingsField(child, `${path}.fields[${index}]`, errors, nestedKeys);
          if (parsed) fields!.push(parsed);
        });
      }
    }
    if (raw.itemLabel !== undefined && typeof raw.itemLabel !== 'string') {
      errors.push(`${path}.itemLabel 必须是字符串`);
    }
  } else if (raw.fields !== undefined || raw.itemLabel !== undefined) {
    errors.push(`${path}.fields/itemLabel 只适用于 list`);
  }

  if (raw.default !== undefined && type !== 'file' && type !== 'list' && type !== 'action') {
    const expected = type === 'boolean' ? 'boolean' : type === 'number' || type === 'range' ? 'number' : 'string';
    if (typeof raw.default !== expected) errors.push(`${path}.default 类型必须是 ${expected}`);
  }
  if (raw.multiple !== undefined && typeof raw.multiple !== 'boolean') {
    errors.push(`${path}.multiple 必须是布尔值`);
  }
  if (raw.accept !== undefined && typeof raw.accept !== 'string') {
    errors.push(`${path}.accept 必须是字符串`);
  }
  if (raw.secret !== undefined && typeof raw.secret !== 'boolean') {
    errors.push(`${path}.secret 必须是布尔值`);
  }
  const visibleWhen = validateVisibilityRule(raw.visibleWhen, `${path}.visibleWhen`, errors);
  const actionConfirm = validateActionConfirm(raw.confirm, path, errors);
  const actionOpenSettings = validateOpenSettings(raw.openSettings, path, errors);
  for (const textKey of ['buttonLabel', 'actionId', 'icon', 'busyLabel', 'backendRoute', 'method'] as const) {
    if (raw[textKey] !== undefined && typeof raw[textKey] !== 'string') {
      errors.push(`${path}.${textKey} 必须是字符串`);
    }
  }
  if (raw.tone !== undefined && (typeof raw.tone !== 'string' || !ACTION_TONES.includes(raw.tone as PluginActionTone))) {
    errors.push(`${path}.tone 必须是 ${ACTION_TONES.join('/')} 之一`);
  }
  if (raw.openUrl !== undefined && (typeof raw.openUrl !== 'string' || !isSafeHref(raw.openUrl))) {
    errors.push(`${path}.openUrl 必须是合法的 http(s) 地址`);
  }
  if (raw.closeSettingsAfter !== undefined && typeof raw.closeSettingsAfter !== 'boolean') {
    errors.push(`${path}.closeSettingsAfter 必须是布尔值`);
  }
  const layout = validateSettingsLayout(raw.layout, path, errors);
  if (errors.length > startErrors) return null;
  const field: SettingsField = { key, type: type as SettingsFieldType, label };
  if (typeof raw.description === 'string') field.description = raw.description;
  if (typeof raw.placeholder === 'string') field.placeholder = raw.placeholder;
  if (raw.default !== undefined) field.default = raw.default as string | number | boolean;
  if (raw.required === true) field.required = true;
  if (typeof raw.pattern === 'string') field.pattern = raw.pattern;
  if (raw.format === 'search-url-template') field.format = raw.format;
  for (const numKey of ['min', 'max', 'step'] as const) {
    if (isFiniteNumber(raw[numKey])) field[numKey] = raw[numKey];
  }
  if (isFiniteNumber(raw.maxLength)) field.maxLength = raw.maxLength;
  if (isFiniteNumber(raw.rows)) field.rows = raw.rows;
  if (options) field.options = options;
  if (type === 'select' && isPlainObject(raw.optionsSource)) {
    field.optionsSource = {
      key: String(raw.optionsSource.key).trim(),
      valueKey: String(raw.optionsSource.valueKey).trim(),
      labelKey: String(raw.optionsSource.labelKey).trim(),
    };
  }
  if (fields) field.fields = fields;
  if (typeof raw.itemLabel === 'string' && raw.itemLabel.trim()) field.itemLabel = raw.itemLabel.trim();
  if (raw.multiple === true) field.multiple = true;
  if (typeof raw.accept === 'string' && raw.accept.trim()) field.accept = raw.accept.trim();
  if (raw.secret === true) field.secret = true;
  if (layout) field.layout = layout;
  if (visibleWhen !== undefined) field.visibleWhen = visibleWhen;
  if (typeof raw.buttonLabel === 'string' && raw.buttonLabel.trim()) field.buttonLabel = raw.buttonLabel.trim();
  if (typeof raw.actionId === 'string' && raw.actionId.trim()) field.actionId = raw.actionId.trim();
  if (typeof raw.tone === 'string') field.tone = raw.tone as PluginActionTone;
  if (typeof raw.icon === 'string' && raw.icon.trim()) field.icon = raw.icon.trim();
  if (actionConfirm !== undefined) field.confirm = actionConfirm;
  if (typeof raw.busyLabel === 'string' && raw.busyLabel.trim()) field.busyLabel = raw.busyLabel.trim();
  if (typeof raw.backendRoute === 'string' && raw.backendRoute.trim()) field.backendRoute = raw.backendRoute.trim();
  if (typeof raw.method === 'string' && raw.method.trim()) field.method = raw.method.trim().toUpperCase();
  if (typeof raw.openUrl === 'string' && raw.openUrl.trim()) field.openUrl = raw.openUrl.trim();
  if (actionOpenSettings !== undefined) field.openSettings = actionOpenSettings;
  if (raw.closeSettingsAfter === true) field.closeSettingsAfter = true;
  return field;
}

/** 校验插件设置契约；非法时返回 undefined 并收集错误。 */
export function validatePluginSettingsSchema(
  raw: unknown,
  errors: string[],
): PluginSettingsSchema | undefined {
  if (!isPlainObject(raw)) {
    errors.push('settings 必须是对象');
    return undefined;
  }
  const version = raw.version === undefined ? 1 : raw.version;
  if (!isFiniteNumber(version) || version < 1) errors.push('settings.version 必须是正整数');
  const schemaLayout = validateSettingsLayout(raw.layout, 'settings', errors);
  const schemaActions = validateActionList(raw.actions, 'settings.actions', errors, ['settings-footer']);
  const rawSections = raw.sections === undefined ? [] : raw.sections;
  if (!Array.isArray(rawSections)) {
    errors.push('settings.sections 必须是数组');
    return undefined;
  }
  if (rawSections.length === 0 && (!schemaActions || schemaActions.length === 0)) {
    errors.push('settings.sections 或 settings.actions 至少声明一项');
    return undefined;
  }
  const sections: SettingsSection[] = [];
  const seenSectionIds = new Set<string>();
  const seenKeys = new Set<string>();
  rawSections.forEach((item, index) => {
    const path = `settings.sections[${index}]`;
    if (!isPlainObject(item)) {
      errors.push(`${path} 必须是对象`);
      return;
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!SETTING_KEY_PATTERN.test(id)) errors.push(`${path}.id 必须为字母数字与 ._- 组合`);
    else if (seenSectionIds.has(id)) errors.push(`${path}.id 重复：${id}`);
    seenSectionIds.add(id);
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title) errors.push(`${path}.title 必填`);
    if (item.description !== undefined && typeof item.description !== 'string') {
      errors.push(`${path}.description 必须是字符串`);
    }
    const sectionLayout = validateSettingsLayout(item.layout, path, errors);
    const sectionVisibleWhen = validateVisibilityRule(item.visibleWhen, `${path}.visibleWhen`, errors);
    const sectionActions = validateActionList(item.actions, `${path}.actions`, errors, ['settings-footer']);
    const rawFields = item.fields === undefined ? [] : item.fields;
    if (!Array.isArray(rawFields)) {
      errors.push(`${path}.fields 必须是数组`);
      return;
    }
    if (
      rawFields.length === 0 &&
      (!sectionActions || sectionActions.length === 0) &&
      !(typeof item.description === 'string' && item.description.trim())
    ) {
      errors.push(`${path}.fields 或 ${path}.actions 至少声明一项`);
      return;
    }
    const fields: SettingsField[] = [];
    rawFields.forEach((field, fieldIndex) => {
      const parsed = validateSettingsField(
        field,
        `${path}.fields[${fieldIndex}]`,
        errors,
        seenKeys,
      );
      if (parsed) fields.push(parsed);
    });
    const section: SettingsSection = { id, title, fields };
    if (typeof item.description === 'string') section.description = item.description;
    if (sectionLayout) section.layout = sectionLayout;
    if (sectionVisibleWhen !== undefined) section.visibleWhen = sectionVisibleWhen;
    if (sectionActions && sectionActions.length > 0) section.actions = sectionActions;
    sections.push(section);
  });
  if (errors.length > 0) return undefined;
  const schema: PluginSettingsSchema = { version: version as number, sections };
  if (schemaLayout) schema.layout = schemaLayout;
  if (schemaActions && schemaActions.length > 0) schema.actions = schemaActions;
  return schema;
}

export type ManifestValidationResult =
  | { ok: true; value: PluginManifest }
  | { ok: false; errors: string[] };

/** 严格校验插件清单。插件装载时由核心调用。 */
export function validateManifest(raw: unknown): ManifestValidationResult {
  const errors: string[] = [];
  if (!isPlainObject(raw)) return { ok: false, errors: ['清单必须是对象'] };

  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!ID_PATTERN.test(id)) errors.push('id 必须为小写 kebab-case，长度 1-128');
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) errors.push('name 必填');
  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  if (!VERSION_PATTERN.test(version)) errors.push('version 必填且符合语义化版本格式');

  const identifiers: string[] = [];
  if (raw.identifiers !== undefined) {
    if (!Array.isArray(raw.identifiers)) {
      errors.push('identifiers 必须是数组');
    } else {
      const seen = new Set<string>();
      raw.identifiers.forEach((entry, index) => {
        if (typeof entry !== 'string' || !IDENTIFIER_PATTERN.test(entry.trim())) {
          errors.push(`identifiers[${index}] 必须是非空且不含空白的标识`);
          return;
        }
        const value = entry.trim();
        if (value === DATA_NAV_PERMISSION) {
          errors.push(`identifiers 不能包含 ${DATA_NAV_PERMISSION}：它是权限，请写入 permissions`);
          return;
        }
        if (value === SETTINGS_STYLE_PERMISSION) {
          errors.push(
            `identifiers 不能包含 ${SETTINGS_STYLE_PERMISSION}：它是权限，请写入 permissions`,
          );
          return;
        }
        if (value === DATA_SETTINGS_PERMISSION) {
          errors.push(
            `identifiers 不能包含 ${DATA_SETTINGS_PERMISSION}：它是权限，请写入 permissions`,
          );
          return;
        }
        if (value === PLUGIN_STORAGE_PERMISSION) {
          errors.push(
            `identifiers 不能包含 ${PLUGIN_STORAGE_PERMISSION}：它是权限，请写入 permissions`,
          );
          return;
        }
        if (seen.has(value)) return;
        seen.add(value);
        identifiers.push(value);
      });
    }
  }

  const permissions: string[] = [];
  if (raw.permissions !== undefined) {
    if (!Array.isArray(raw.permissions)) {
      errors.push('permissions 必须是数组');
    } else {
      const seenPermissions = new Set<string>();
      raw.permissions.forEach((entry, index) => {
        if (typeof entry !== 'string' || !IDENTIFIER_PATTERN.test(entry.trim())) {
          errors.push(`permissions[${index}] 必须是非空且不含空白的权限名`);
          return;
        }
        const value = entry.trim();
        if (seenPermissions.has(value)) return;
        seenPermissions.add(value);
        permissions.push(value);
      });
    }
  }

  const prerequisites = normalizePluginPrerequisites(raw.prerequisites, id);
  const actions = validateActionList(raw.actions, 'actions', errors, ['plugins-row']);
  const settings = raw.settings === undefined ? undefined : validatePluginSettingsSchema(raw.settings, errors);
  const workArea = validateWorkArea(raw.workArea, errors);
  if (raw.dynamicWorkArea !== undefined && typeof raw.dynamicWorkArea !== 'boolean') {
    errors.push('dynamicWorkArea 必须是布尔值');
  }
  for (const key of ['description', 'author', 'icon', 'website'] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') {
      errors.push(`${key} 必须是字符串`);
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  const manifest: PluginManifest = {
    id,
    name,
    version,
    identifiers,
    ...(permissions.length > 0 ? { permissions } : {}),
    ...(prerequisites !== undefined ? { prerequisites } : {}),
    ...(actions && actions.length > 0 ? { actions } : {}),
    ...(settings ? { settings } : {}),
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    ...(typeof raw.author === 'string' ? { author: raw.author } : {}),
    ...(typeof raw.icon === 'string' ? { icon: raw.icon } : {}),
    ...(typeof raw.website === 'string' ? { website: raw.website } : {}),
    ...(workArea ? { workArea } : {}),
    ...(raw.dynamicWorkArea === true ? { dynamicWorkArea: true } : {}),
  };
  return { ok: true, value: manifest };
}

/** 宽容归一化：用于已持久化清单的展示，不抛异常。 */
export function normalizeManifest(raw: unknown): PluginManifest | undefined {
  const result = validateManifest(raw);
  return result.ok ? result.value : undefined;
}
