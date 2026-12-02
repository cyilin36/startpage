import { constants } from 'node:fs';
import { mkdir, open, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isPlainObject, isSettingsImageAsset, type SettingsImageAsset, type ServerState } from '@shared';
import { HttpError } from './http';
import { sha256Hex, writeFileAtomic } from './util';

const ASSET_PREFIX = '/api/settings/assets/';
const HASH = /^[0-9a-f]{64}$/;
const ATOMIC_TEMP = /^\.[0-9a-f]{64}\.\d+\.[0-9a-f]{8}\.tmp$/;
const IMAGE_DATA_URL = /^data:(image\/[a-z0-9.+-]{1,120});base64,/i;
const IMAGE_FILE_KEYS = new Set(['name', 'type', 'size', 'dataUrl']);

function validName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 1024;
}

function refOf(raw: unknown): SettingsImageAsset | null {
  if (!isSettingsImageAsset(raw) || !validName(raw.name) || !/^image\/[a-z0-9.+-]{1,120}$/i.test(raw.type)) return null;
  const { name, type, size, assetUrl } = raw;
  return { name, type, size, assetUrl };
}

function isAssetRefCandidate(raw: unknown): boolean {
  return isPlainObject(raw) && typeof raw.assetUrl === 'string' && raw.assetUrl.startsWith(ASSET_PREFIX);
}

function isImageFileCandidate(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false;
  if (typeof raw.dataUrl !== 'string' || !IMAGE_DATA_URL.test(raw.dataUrl)) return false;
  if (!validName(raw.name) || typeof raw.type !== 'string' || typeof raw.size !== 'number') return false;
  return Object.keys(raw).every((key) => IMAGE_FILE_KEYS.has(key));
}

function walkData(value: unknown, visit: (node: Record<string, unknown>) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) walkData(item, visit);
    return;
  }
  if (!isPlainObject(value)) return;
  visit(value);
  for (const child of Object.values(value)) walkData(child, visit);
}

function collectRefs(state: ServerState): Map<string, SettingsImageAsset> {
  const refs = new Map<string, SettingsImageAsset>();
  for (const entry of Object.values(state.settings.pluginSettings)) {
    walkData(entry?.data, (node) => {
      const ref = refOf(node);
      if (ref && !refs.has(ref.assetUrl)) refs.set(ref.assetUrl, ref);
    });
  }
  return refs;
}

export function faviconRef(state: ServerState) {
  return refOf(state.settings.pluginSettings['builtin-background']?.data?.faviconFile);
}

/** 仅保留被任意插件设置字段引用的摘要，包括元数据不完整但路径仍有效的引用（后者不可用于读取）。 */
export function retainedHashes(state: ServerState): Set<string> {
  const hashes = new Set<string>();
  for (const entry of Object.values(state.settings.pluginSettings)) {
    walkData(entry?.data, (node) => {
      if (!isAssetRefCandidate(node)) return;
      const hash = String(node.assetUrl).slice(ASSET_PREFIX.length);
      if (HASH.test(hash)) hashes.add(hash);
    });
  }
  return hashes;
}

/**
 * 通用插件设置图片文件托管：所有插件（内置与第三方）的设置数据中，
 * 上传的图片文件（`data:image/...;base64,...`）均统一落盘为独立资产文件，
 * 运行时以 `/api/settings/assets/<hash>` 引用，导出配置包时自动还原为内联 dataUrl。
 */
export class SettingsAssets {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, 'settings-assets');
  }

  async init() {
    await mkdir(this.dir, { recursive: true });
  }

  async read(state: ServerState, hash: string, withBody: boolean) {
    if (!HASH.test(hash)) return null;
    const ref = collectRefs(state).get(ASSET_PREFIX + hash);
    if (!ref) return null;
    return this.readRef(ref, withBody);
  }

  /** HEAD 和条件 GET 只打开并检查文件，不分配图片缓冲区。 */
  private async readRef(ref: SettingsImageAsset, withBody: boolean) {
    const hash = ref.assetUrl.slice(ASSET_PREFIX.length);
    try {
      const file = await open(path.join(this.dir, hash), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const info = await file.stat();
        if (!info.isFile() || info.size !== ref.size) return null;
        return { ...ref, bytes: withBody ? await file.readFile() : undefined };
      } finally {
        await file.close();
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ELOOP') return null;
      throw error;
    }
  }

  private async prepareValue(
    value: unknown,
    previousRefs: Map<string, SettingsImageAsset>,
    staged: Set<string>,
    migrate: boolean,
    label: string,
  ): Promise<{ value: unknown; changed: boolean }> {
    if (Array.isArray(value)) {
      let changed = false;
      for (let i = 0; i < value.length; i += 1) {
        const result = await this.prepareValue(value[i], previousRefs, staged, migrate, `${label}[${i}]`);
        if (result.changed) {
          value[i] = result.value;
          changed = true;
        }
      }
      return { value, changed };
    }
    if (!isPlainObject(value)) return { value, changed: false };

    if (isAssetRefCandidate(value)) {
      const ref = refOf(value);
      const existing = ref ? previousRefs.get(ref.assetUrl) : undefined;
      if (!ref || !isDeepStrictEqual(ref, existing) || !await this.readRef(ref, false)) {
        if (migrate) {
          console.warn(`[server] ${label} 图片引用无效，已保留原数据`);
          return { value, changed: false };
        }
        throw new HttpError(400, `${label} 引用无效或已被替换，请重新上传`);
      }
      return { value: ref, changed: Object.keys(value).length !== 4 };
    }

    if (isImageFileCandidate(value)) {
      try {
        const dataUrl = value.dataUrl as string;
        const prefix = IMAGE_DATA_URL.exec(dataUrl);
        if (!prefix) throw new HttpError(400, `${label} 必须是 base64 编码的图片`);
        const type = prefix[1]!.toLowerCase();
        const encoded = dataUrl.slice(prefix[0].length);
        const bytes = Buffer.from(encoded, 'base64');
        if (bytes.toString('base64') !== encoded) throw new HttpError(400, `${label} base64 数据无效`);
        const hash = sha256Hex(bytes);
        if (!staged.has(hash)) {
          await writeFileAtomic(path.join(this.dir, hash), bytes);
          staged.add(hash);
        }
        return {
          value: { name: value.name as string, type, size: bytes.length, assetUrl: ASSET_PREFIX + hash },
          changed: true,
        };
      } catch (error) {
        if (!migrate || !(error instanceof HttpError) || error.status !== 400) throw error;
        console.warn(`[server] ${label} 迁移未完成，已保留原数据：`, error.message);
        return { value, changed: false };
      }
    }

    let changed = false;
    for (const [key, child] of Object.entries(value)) {
      const result = await this.prepareValue(child, previousRefs, staged, migrate, `${label}.${key}`);
      if (result.changed) {
        value[key] = result.value;
        changed = true;
      }
    }
    return { value, changed };
  }

  async prepare(next: ServerState, previous: ServerState, staged: Set<string>, migrate = false): Promise<boolean> {
    const previousRefs = collectRefs(previous);
    let changed = false;
    for (const [pluginId, entry] of Object.entries(next.settings.pluginSettings)) {
      if (!entry?.data) continue;
      if (!migrate && isDeepStrictEqual(entry.data, previous.settings.pluginSettings[pluginId]?.data)) continue;
      const result = await this.prepareValue(entry.data, previousRefs, staged, migrate, pluginId);
      if (result.changed) changed = true;
    }
    return changed;
  }

  private async inlineValue(value: unknown, label: string): Promise<unknown> {
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        value[i] = await this.inlineValue(value[i], `${label}[${i}]`);
      }
      return value;
    }
    if (!isPlainObject(value)) return value;
    const ref = refOf(value);
    if (ref) {
      const asset = await this.readRef(ref, true);
      if (!asset?.bytes) throw new HttpError(500, `当前 ${label} 文件缺失，无法导出`);
      return {
        name: ref.name,
        type: ref.type,
        size: ref.size,
        dataUrl: `data:${ref.type};base64,${asset.bytes.toString('base64')}`,
      };
    }
    for (const [key, child] of Object.entries(value)) {
      value[key] = await this.inlineValue(child, `${label}.${key}`);
    }
    return value;
  }

  async inline(state: ServerState): Promise<void> {
    for (const [pluginId, entry] of Object.entries(state.settings.pluginSettings)) {
      if (!entry?.data) continue;
      await this.inlineValue(entry.data, pluginId);
    }
  }

  /** 失败只撤销本次写入；正常提交或启动后才全量清理旧文件。 */
  async prune(keep: Set<string>, candidates?: Set<string>): Promise<void> {
    for (const name of candidates ?? await readdir(this.dir)) {
      if (!keep.has(name) && (HASH.test(name) || ATOMIC_TEMP.test(name))) await unlink(path.join(this.dir, name));
    }
  }
}
