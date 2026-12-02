/**
 * 插件仓库契约：索引文件、插件信息文件、安装来源与展示信息的校验与归一化。
 *
 * 仓库根目录的 `startpage-plugins.json` 声明仓库内可安装的插件；
 * 每个插件可在入口文件同目录提供 `plugin.json` 声明展示信息。
 * 校验失败时返回错误列表，由调用方决定展示方式。
 */
import {
  PLUGIN_INFO_FILE,
  REPOSITORY_INDEX_FILE,
  REPOSITORY_SCHEMA_VERSION,
} from './constants';
import type {
  PluginInfo,
  PluginManifest,
  PluginOrigin,
  PluginPrerequisite,
  RepositoryIndex,
  RepositoryIndexItem,
} from './types';
import { isPlainObject, isSafeHref } from './nav';

const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const VERSION_PATTERN = /^[0-9][0-9a-zA-Z.+-]{0,31}$/;

/** 是否为合法的插件 ID（与清单一致）。 */
export function isRepositoryPluginId(value: unknown): value is string {
  return typeof value === 'string' && PLUGIN_ID_PATTERN.test(value);
}

/** 是否为合法的版本字符串。 */
export function isRepositoryVersion(value: unknown): value is string {
  return typeof value === 'string' && VERSION_PATTERN.test(value);
}

/**
 * 仓库相对路径是否安全：POSIX 相对路径、无穿越、无查询与反斜杠，
 * 并以指定扩展名结尾（如 `.js`/`.mjs`）。
 */
export function isSafeRepositoryPath(
  value: unknown,
  extensions: readonly string[],
): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') || trimmed.includes('\\')) return false;
  if (trimmed.includes('?') || trimmed.includes('#') || trimmed.includes('\0')) return false;
  const segments = trimmed.split('/');
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) return false;
  const lower = trimmed.toLowerCase();
  return extensions.some((extension) => lower.endsWith(extension));
}

/** 仓库内目录相对路径是否安全（POSIX 相对路径、无穿越、无查询与反斜杠）。 */
export function isSafeRepositoryDir(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) return false;
  if (trimmed.startsWith('/') || trimmed.includes('\\')) return false;
  if (trimmed.includes('?') || trimmed.includes('#') || trimmed.includes('\0')) return false;
  const segments = trimmed.split('/');
  return !segments.some((segment) => !segment || segment === '.' || segment === '..');
}

function readText(
  raw: Record<string, unknown>,
  key: string,
  errors: string[] | null,
  path: string,
  maxLength?: number,
): string | undefined {
  const value = raw[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    errors?.push(`${path}.${key} 必须是字符串`);
    return undefined;
  }
  const trimmed = value.trim();
  if (maxLength !== undefined && trimmed.length > maxLength) {
    errors?.push(`${path}.${key} 长度不能超过 ${maxLength}`);
    return undefined;
  }
  return trimmed || undefined;
}

function readTags(
  raw: Record<string, unknown>,
  errors: string[] | null,
  path: string,
): string[] | undefined {
  const value = raw.tags;
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 10) {
    errors?.push(`${path}.tags 必须是不超过 10 项的数组`);
    return undefined;
  }
  const tags: string[] = [];
  for (const tag of value) {
    if (typeof tag !== 'string' || !tag.trim() || tag.trim().length > 32) {
      errors?.push(`${path}.tags 每项必须是不超过 32 字符的非空字符串`);
      return undefined;
    }
    tags.push(tag.trim());
  }
  return tags.length > 0 ? tags : undefined;
}

/** 前置仅供展示；忽略无效项，仅显式空数组清除低优先级声明。 */
export function normalizePluginPrerequisites(
  raw: unknown,
  ownerId?: string,
): PluginPrerequisite[] | undefined {
  if (!Array.isArray(raw) || raw.length > 64) return undefined;
  const items: PluginPrerequisite[] = [];
  const seen = new Set<string>();
  raw.forEach((entry) => {
    if (!isPlainObject(entry)) return;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!isRepositoryPluginId(id) || id === ownerId || seen.has(id)) return;
    seen.add(id);
    const item: PluginPrerequisite = { id };
    const name = readText(entry, 'name', null, '', 64);
    const url = readText(entry, 'url', null, '');
    if (name) item.name = name;
    if (url && /^https?:\/\//i.test(url) && isSafeHref(url)) item.url = url;
    items.push(item);
  });
  return items.length > 0 || raw.length === 0 ? items : undefined;
}

/** 宽容归一化插件展示信息：非法字段丢弃，不抛异常。 */
export function normalizePluginInfo(raw: unknown, ownerId?: string): PluginInfo | undefined {
  if (!isPlainObject(raw)) return undefined;
  const info: PluginInfo = {};
  const name = readText(raw, 'name', null, '', 64);
  const version = readText(raw, 'version', null, '', 32);
  const description = readText(raw, 'description', null, '', 500);
  const author = readText(raw, 'author', null, '', 100);
  const homepage = readText(raw, 'homepage', null, '');
  const license = readText(raw, 'license', null, '', 64);
  const repository = readText(raw, 'repository', null, '');
  const changelog = readText(raw, 'changelog', null, '', 20000);
  const tags = readTags(raw, null, '');
  const prerequisites = normalizePluginPrerequisites(raw.prerequisites, ownerId);
  if (prerequisites !== undefined) info.prerequisites = prerequisites;
  if (name) info.name = name;
  if (version && isRepositoryVersion(version)) info.version = version;
  if (description) info.description = description;
  if (author) info.author = author;
  if (homepage) info.homepage = homepage;
  if (license) info.license = license;
  if (repository) info.repository = repository;
  if (changelog) info.changelog = changelog;
  if (tags) info.tags = tags;
  return Object.keys(info).length > 0 ? info : undefined;
}

/** 从插件清单提取展示信息，作为信息文件与仓库索引的兜底。 */
export function pluginInfoFromManifest(
  manifest: PluginManifest | undefined,
): PluginInfo | undefined {
  if (!manifest) return undefined;
  return normalizePluginInfo({
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    author: manifest.author,
    homepage: manifest.website,
    prerequisites: manifest.prerequisites,
  }, manifest.id);
}

/** 合并展示信息：靠后的来源优先，空字段不覆盖已有值。 */
export function mergePluginInfo(
  ...sources: ReadonlyArray<PluginInfo | undefined>
): PluginInfo | undefined {
  const merged: PluginInfo = {};
  for (const source of sources) {
    if (!source) continue;
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined || value === '') continue;
      (merged as Record<string, unknown>)[key] = value;
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function readOriginText(
  raw: Record<string, unknown>,
  key: string,
  maxLength?: number,
): string | undefined {
  const value = raw[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || (maxLength !== undefined && trimmed.length > maxLength)) return undefined;
  return trimmed;
}

/** 宽容归一化安装来源；结构不完整时返回 undefined。 */
export function normalizePluginOrigin(raw: unknown): PluginOrigin | undefined {
  if (!isPlainObject(raw)) return undefined;
  const kind = raw.kind;
  if (kind !== 'builtin' && kind !== 'url' && kind !== 'git') return undefined;
  const source = readOriginText(raw, 'source');
  if (!source) return undefined;
  const origin: PluginOrigin = { kind, source };
  const repo = readOriginText(raw, 'repo');
  const ref = readOriginText(raw, 'ref', 128);
  const path = readOriginText(raw, 'path', 255);
  const commit = readOriginText(raw, 'commit', 64);
  const installedAt = readOriginText(raw, 'installedAt', 64);
  const updatedAt = readOriginText(raw, 'updatedAt', 64);
  if (repo) origin.repo = repo;
  if (ref) origin.ref = ref;
  if (path) origin.path = path;
  if (commit) origin.commit = commit;
  if (installedAt) origin.installedAt = installedAt;
  if (updatedAt) origin.updatedAt = updatedAt;
  if (kind === 'git' && !origin.repo) return undefined;
  return origin;
}

/** 展示用的安装方式标签。 */
export function originKindLabel(origin: PluginOrigin | undefined): string {
  if (!origin) return '未知';
  if (origin.kind === 'git') return 'git 仓库';
  if (origin.kind === 'url') return '远程脚本';
  return '内置';
}

function validateInfoFile(
  raw: Record<string, unknown>,
  errors: string[],
  path: string,
): string | undefined {
  const value = raw.info;
  if (value === undefined) return undefined;
  if (!isSafeRepositoryPath(value, ['.json'])) {
    errors.push(`${path}.info 必须是仓库内的 .json 相对路径`);
    return undefined;
  }
  return value.trim();
}

/** 严格校验仓库索引文件。 */
export function validateRepositoryIndex(
  raw: unknown,
):
  | { ok: true; value: RepositoryIndex }
  | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isPlainObject(raw)) return { ok: false, errors: ['仓库索引必须是 JSON 对象'] };

  const schemaVersion = raw.schemaVersion === undefined ? 1 : raw.schemaVersion;
  if (schemaVersion !== REPOSITORY_SCHEMA_VERSION) {
    errors.push(`schemaVersion 必须是 ${REPOSITORY_SCHEMA_VERSION}`);
  }
  const name = readText(raw, 'name', errors, 'index', 80);
  const description = readText(raw, 'description', errors, 'index', 1000);
  const homepage = readText(raw, 'homepage', errors, 'index');

  const plugins: RepositoryIndexItem[] = [];
  if (!Array.isArray(raw.plugins) || raw.plugins.length === 0) {
    errors.push('plugins 必填且不能为空');
  } else {
    const seenIds = new Set<string>();
    const seenEntries = new Set<string>();
    raw.plugins.forEach((item, index) => {
      const path = `plugins[${index}]`;
      if (!isPlainObject(item)) {
        errors.push(`${path} 必须是对象`);
        return;
      }
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      if (!PLUGIN_ID_PATTERN.test(id)) {
        errors.push(`${path}.id 必须为小写 kebab-case，长度 1-64`);
      } else if (seenIds.has(id)) {
        errors.push(`${path}.id 重复：${id}`);
      }
      seenIds.add(id);
      const dir = typeof item.dir === 'string' ? item.dir.trim().replace(/\/+$/, '') : '';
      const entry = typeof item.entry === 'string' ? item.entry.trim() : '';
      const backend = typeof item.backend === 'string' ? item.backend.trim() : '';
      if (!dir && !entry && !backend) errors.push(`${path} 至少需要 dir、entry 或 backend`);
      if (dir && (entry || backend)) errors.push(`${path}.dir 不能与 entry/backend 同时声明`);
      if (dir && !isSafeRepositoryDir(dir)) errors.push(`${path}.dir 必须是仓库内的相对目录路径`);
      if (entry && !isSafeRepositoryPath(entry, ['.js', '.mjs'])) errors.push(`${path}.entry 必须是仓库内的 .js/.mjs 相对路径`);
      if (backend && !isSafeRepositoryPath(backend, ['.js', '.mjs'])) errors.push(`${path}.backend 必须是仓库内的 .js/.mjs 相对路径`);
      const key = dir || entry || backend;
      if (seenEntries.has(key)) errors.push(`${path} 入口重复：${key}`);
      seenEntries.add(key);

      const entryItem: RepositoryIndexItem = {
        id,
        ...(dir ? { dir } : {}),
        ...(entry ? { entry } : {}),
        ...(backend ? { backend } : {}),
      };
      const itemName = readText(item, 'name', errors, path, 64);
      const descriptionValue = readText(item, 'description', errors, path, 500);
      const version = readText(item, 'version', errors, path, 32);
      const author = readText(item, 'author', errors, path, 100);
      const homepageValue = readText(item, 'homepage', errors, path);
      const license = readText(item, 'license', errors, path, 64);
      const info = validateInfoFile(item, errors, path);
      const tags = readTags(item, errors, path);
      const prerequisites = normalizePluginPrerequisites(item.prerequisites, id);
      if (prerequisites !== undefined) entryItem.prerequisites = prerequisites;
      if (itemName) entryItem.name = itemName;
      if (descriptionValue) entryItem.description = descriptionValue;
      if (version) {
        if (isRepositoryVersion(version)) entryItem.version = version;
        else errors.push(`${path}.version 必须是合法版本号`);
      }
      if (author) entryItem.author = author;
      if (homepageValue) {
        if (/^https?:\/\//i.test(homepageValue)) entryItem.homepage = homepageValue;
        else errors.push(`${path}.homepage 必须是 http(s) 地址`);
      }
      if (license) entryItem.license = license;
      if (tags) entryItem.tags = tags;
      if (info) entryItem.info = info;
      plugins.push(entryItem);
    });
  }

  if (errors.length > 0) return { ok: false, errors };
  const value: RepositoryIndex = {
    schemaVersion: REPOSITORY_SCHEMA_VERSION,
    plugins,
  };
  if (name) value.name = name;
  if (description) value.description = description;
  if (homepage && /^https?:\/\//i.test(homepage)) value.homepage = homepage;
  return { ok: true, value };
}

/** 插件信息文件的默认位置：与入口文件同目录的 `plugin.json`。 */
export function defaultInfoPath(entryPath: string): string {
  const index = entryPath.lastIndexOf('/');
  return index < 0 ? PLUGIN_INFO_FILE : `${entryPath.slice(0, index)}/${PLUGIN_INFO_FILE}`;
}

/** 仓库索引文件名（补充导出，便于提示信息复用）。 */
export const REPOSITORY_INDEX_FILENAME = REPOSITORY_INDEX_FILE;

/** 判断来源是否看起来像仓库地址而非插件脚本。 */
export function isRepositorySource(source: string): boolean {
  const trimmed = source.trim();
  if (!trimmed || trimmed.startsWith('builtin:')) return false;
  if (trimmed.startsWith('/')) return false;
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const url = new URL(trimmed);
    return !/\.m?js$/i.test(url.pathname);
  } catch {
    return false;
  }
}
