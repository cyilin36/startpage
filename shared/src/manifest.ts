import {
  BASE_IDENTIFIERS,
  DATA_NAV_PERMISSION,
  DATA_SETTINGS_PERMISSION,
  SETTINGS_STYLE_PERMISSION,
} from './types';
import type { BaseIdentifier, PluginManifest, WorkAreaAnchor, WorkAreaSpec } from './types';
import { isPlainObject } from './nav';

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const VERSION_PATTERN = /^[0-9][0-9a-zA-Z.+-]{0,31}$/;
const IDENTIFIER_PATTERN = /^\S{1,64}$/;
const CSS_LENGTH_PATTERN = /^(?:\d+(?:\.\d+)?(?:px|%|rem|em|vh|vw)|auto)$/;

const ANCHORS: readonly WorkAreaAnchor[] = [
  'fullscreen',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
  'center',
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
    if (typeof value !== 'string' || !CSS_LENGTH_PATTERN.test(value)) {
      errors.push(`workArea.${key} 必须是合法的 CSS 长度`);
    } else {
      spec[key] = value;
    }
  }
  return spec;
}

export type ManifestValidationResult =
  | { ok: true; value: PluginManifest }
  | { ok: false; errors: string[] };

/** 严格校验插件清单。插件装载时由核心调用。 */
export function validateManifest(raw: unknown): ManifestValidationResult {
  const errors: string[] = [];
  if (!isPlainObject(raw)) return { ok: false, errors: ['清单必须是对象'] };

  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!ID_PATTERN.test(id)) errors.push('id 必须为小写 kebab-case，长度 1-64');
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || name.length > 64) errors.push('name 必填且不超过 64 字符');
  const version = typeof raw.version === 'string' ? raw.version.trim() : '';
  if (!VERSION_PATTERN.test(version)) errors.push('version 必填且符合语义化版本格式');

  const identifiers: string[] = [];
  if (!Array.isArray(raw.identifiers)) {
    errors.push('identifiers 必须是数组');
  } else if (raw.identifiers.length > 64) {
    errors.push('identifiers 最多 64 项');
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
      if (seen.has(value)) return;
      seen.add(value);
      identifiers.push(value);
    });
  }

  const permissions: string[] = [];
  if (raw.permissions !== undefined) {
    if (!Array.isArray(raw.permissions)) {
      errors.push('permissions 必须是数组');
    } else if (raw.permissions.length > 64) {
      errors.push('permissions 最多 64 项');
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
