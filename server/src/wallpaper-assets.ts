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
const FIELDS = ['imageFile', 'faviconFile'] as const;
type ImageField = (typeof FIELDS)[number];

function settings(state: ServerState) {
  return state.settings.pluginSettings['builtin-background']?.data;
}

function validName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 1024;
}

function refOf(raw: unknown): SettingsImageAsset | null {
  if (!isSettingsImageAsset(raw) || !validName(raw.name) || !/^image\/[a-z0-9.+-]{1,120}$/.test(raw.type)) return null;
  const { name, type, size, assetUrl } = raw;
  return { name, type, size, assetUrl };
}

export function faviconRef(state: ServerState) {
  return refOf(settings(state)?.faviconFile);
}

/** 仅保留被字段引用的摘要，包括旧版本中元数据损坏但路径仍有效的引用。后者不可用于读取。 */
export function retainedHashes(state: ServerState): Set<string> {
  const hashes = new Set<string>();
  for (const field of FIELDS) {
    const raw = settings(state)?.[field];
    if (!isPlainObject(raw) || typeof raw.assetUrl !== 'string' || !raw.assetUrl.startsWith(ASSET_PREFIX)) continue;
    const hash = raw.assetUrl.slice(ASSET_PREFIX.length);
    if (HASH.test(hash)) hashes.add(hash);
  }
  return hashes;
}

/** 仅内置背景插件的两个图片字段参与文件托管。所有操作在状态写入队列内执行。 */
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
    for (const field of FIELDS) {
      const ref = refOf(settings(state)?.[field]);
      if (ref?.assetUrl === ASSET_PREFIX + hash) {
        const asset = await this.readRef(ref, withBody);
        if (asset) return asset;
      }
    }
    return null;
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

  private async prepareField(next: ServerState, previous: ServerState, field: ImageField, staged: Set<string>): Promise<boolean> {
    const config = settings(next);
    const raw = config?.[field];
    if (!config || raw == null) return false;
    if (!isPlainObject(raw)) throw new HttpError(400, `${field} 必须是图片文件`);
    if ('assetUrl' in raw) {
      const ref = refOf(raw);
      const existing = refOf(settings(previous)?.[field]);
      if (!ref || !isDeepStrictEqual(ref, existing) || !await this.readRef(ref, false)) {
        throw new HttpError(400, `${field} 引用无效或已被替换，请重新上传`);
      }
      config[field] = ref;
      return Object.keys(raw).length !== 4;
    }

    if (typeof raw.dataUrl !== 'string' || !validName(raw.name)) throw new HttpError(400, `${field} 文件格式无效`);
    const prefix = /^data:(image\/[a-z0-9.+-]{1,120});base64,/i.exec(raw.dataUrl);
    if (!prefix) throw new HttpError(400, `${field} 必须是 base64 编码的图片`);
    const type = prefix[1].toLowerCase();
    const encoded = raw.dataUrl.slice(prefix[0].length);
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.toString('base64') !== encoded) throw new HttpError(400, `${field} base64 数据无效`);
    const hash = sha256Hex(bytes);
    if (!staged.has(hash)) {
      await writeFileAtomic(path.join(this.dir, hash), bytes);
      staged.add(hash);
    }
    config[field] = { name: raw.name, type, size: bytes.length, assetUrl: ASSET_PREFIX + hash };
    return true;
  }

  async prepare(next: ServerState, previous: ServerState, staged: Set<string>, migrate = false): Promise<boolean> {
    let changed = false;
    for (const field of FIELDS) {
      if (!migrate && isDeepStrictEqual(settings(next)?.[field], settings(previous)?.[field])) continue;
      try {
        const rewritten = await this.prepareField(next, previous, field, staged);
        changed ||= rewritten || !migrate;
      } catch (error) {
        if (!migrate || !(error instanceof HttpError) || error.status !== 400) throw error;
        console.warn(`[server] ${field} 迁移未完成，已保留原数据：`, error.message);
      }
    }
    return changed;
  }

  async inline(state: ServerState): Promise<void> {
    const config = settings(state);
    if (!config) return;
    for (const field of FIELDS) {
      const ref = refOf(config[field]);
      if (!ref) continue;
      const asset = await this.readRef(ref, true);
      if (!asset?.bytes) throw new HttpError(500, `当前 ${field} 文件缺失，无法导出`);
      config[field] = {
        name: ref.name, type: ref.type, size: ref.size,
        dataUrl: `data:${ref.type};base64,${asset.bytes.toString('base64')}`,
      };
    }
  }

  /** 失败只撤销本次写入；正常提交或启动后才全量清理旧文件。 */
  async prune(keep: Set<string>, candidates?: Set<string>): Promise<void> {
    for (const name of candidates ?? await readdir(this.dir)) {
      if (!keep.has(name) && (HASH.test(name) || ATOMIC_TEMP.test(name))) await unlink(path.join(this.dir, name));
    }
  }
}
