/**
 * 持久层：数据目录布局、原子写入、快照轮转、镜像插件与图标缓存。
 *
 * 布局（与 docs/api.md 一致）：
 *   data/state.json       当前 ServerState
 *   data/auth.json        密码散列与会话签名密钥
 *   data/snapshots/       <kind>-<时间戳>-<随机>.json
 *   data/plugins/         镜像的远程插件 <hash>.js
 *   data/icons/           图标缓存 <hash>.<ext>
 *   data/plugin-storage/  插件私有持久数据 <插件 ID>.json（独立于 state.json 与设置数据）
 */
import { mkdir, readFile, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  LIMITS,
  createDefaultState,
  isPlainObject,
  normalizeServerState,
} from '@shared';
import type {
  PluginConfig,
  PluginStorageDocument,
  ServerState,
  SnapshotKind,
  SnapshotMeta,
} from '@shared';
import type { AuthFile, SnapshotFile } from './types';
import {
  ICON_CACHE_EXTENSIONS,
  cloneJson,
  randomHex,
  sha256Hex,
  writeFileAtomic,
} from './util';

const SNAPSHOT_KINDS: readonly SnapshotKind[] = ['nav', 'config', 'import'];
const SNAPSHOT_FILE_PATTERN = /^(nav|config|import)-\d{8}T\d{9}Z-[a-f0-9]{8}\.json$/;
const SNAPSHOT_ID_PATTERN = /^(nav|config|import)-\d{8}T\d{9}Z-[a-f0-9]{8}$/;
const ICON_HASH_PATTERN = /^[a-f0-9]{64}$/;
const PLUGIN_ASSET_FILE_PATTERN = /^([a-f0-9]{16,64})(?:\.js)?$/;
const PLUGIN_STORAGE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function isSnapshotKind(value: unknown): value is SnapshotKind {
  return typeof value === 'string' && (SNAPSHOT_KINDS as readonly string[]).includes(value);
}

export function isValidSnapshotId(value: string): boolean {
  return SNAPSHOT_ID_PATTERN.test(value);
}

function createSnapshotId(kind: SnapshotKind, now: Date): string {
  const stamp = now.toISOString().replace(/[-:.]/g, '');
  return `${kind}-${stamp}-${randomHex(4)}`;
}

function isSnapshotMeta(value: unknown): value is SnapshotMeta {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.id === 'string' &&
    isValidSnapshotId(value.id) &&
    isSnapshotKind(value.kind) &&
    typeof value.createdAt === 'string' &&
    typeof value.size === 'number' &&
    Number.isFinite(value.size) &&
    (value.reason === undefined || typeof value.reason === 'string')
  );
}

export interface PluginAssetRecord {
  hash: string;
  entry: string;
  bytes: number;
}

export class DataStore {
  readonly dataDir: string;
  readonly version: string;

  private readonly now: () => number;
  private state: ServerState;
  private authFile: AuthFile | null = null;
  private stateQueue: Promise<void> = Promise.resolve();
  private authQueue: Promise<void> = Promise.resolve();
  private snapshotQueue: Promise<void> = Promise.resolve();

  constructor(dataDir: string, version: string, now: () => number = Date.now) {
    this.dataDir = dataDir;
    this.version = version;
    this.now = now;
    this.state = createDefaultState(version);
  }

  get statePath(): string {
    return path.join(this.dataDir, 'state.json');
  }

  get authPath(): string {
    return path.join(this.dataDir, 'auth.json');
  }

  get snapshotsDir(): string {
    return path.join(this.dataDir, 'snapshots');
  }

  get pluginsDir(): string {
    return path.join(this.dataDir, 'plugins');
  }

  get iconsDir(): string {
    return path.join(this.dataDir, 'icons');
  }

  get pluginStorageDir(): string {
    return path.join(this.dataDir, 'plugin-storage');
  }

  /** 创建目录并载入状态与鉴权文件；幂等。 */
  async init(): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    await Promise.all([
      mkdir(this.snapshotsDir, { recursive: true }),
      mkdir(this.pluginsDir, { recursive: true }),
      mkdir(this.iconsDir, { recursive: true }),
      mkdir(this.pluginStorageDir, { recursive: true }),
    ]);
    this.state = await this.loadState();
    this.authFile = await this.loadAuthFile();
  }

  private async loadState(): Promise<ServerState> {
    let raw: string;
    try {
      raw = await readFile(this.statePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return createDefaultState(this.version);
      }
      throw error;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      const state = normalizeServerState(parsed, this.version);
      state.meta.version = this.version;
      return state;
    } catch {
      // 损坏的状态文件先备份，再以默认状态继续提供服务，避免服务端整体不可用。
      await rename(this.statePath, `${this.statePath}.corrupt-${this.now()}`).catch(() => undefined);
      return createDefaultState(this.version);
    }
  }

  private async loadAuthFile(): Promise<AuthFile | null> {
    let raw: string;
    try {
      raw = await readFile(this.authPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!isPlainObject(parsed) || typeof parsed.sessionSecret !== 'string' || !parsed.sessionSecret) {
        return null;
      }
      return parsed as unknown as AuthFile;
    } catch {
      await rename(this.authPath, `${this.authPath}.corrupt-${this.now()}`).catch(() => undefined);
      return null;
    }
  }

  /** 当前状态的只读副本。 */
  getState(): ServerState {
    return cloneJson(this.state);
  }

  /** 当前鉴权文件副本；未配置密码时返回 null。 */
  getAuthFile(): AuthFile | null {
    return this.authFile ? cloneJson(this.authFile) : null;
  }

  /** 写入鉴权文件（原子）。 */
  async saveAuthFile(file: AuthFile): Promise<AuthFile> {
    const next: AuthFile = {
      ...file,
      version: 1,
      updatedAt: new Date(this.now()).toISOString(),
    };
    return this.enqueueAuth(async () => {
      await writeFileAtomic(this.authPath, JSON.stringify(next, null, 2));
      this.authFile = next;
      return cloneJson(next);
    });
  }

  /**
   * 串行更新状态：修改副本 -> 原子写盘 -> 更新内存。
   * 所有写入路径都经过此方法，避免并发写互相覆盖。
   */
  async updateState(
    mutator: (draft: ServerState) => void | ServerState,
  ): Promise<ServerState> {
    return this.enqueueState(async () => {
      const draft = cloneJson(this.state);
      const result = mutator(draft);
      const next = (result ?? draft) as ServerState;
      next.meta = {
        schemaVersion:
          typeof next.meta?.schemaVersion === 'number' ? next.meta.schemaVersion : 1,
        updatedAt: new Date(this.now()).toISOString(),
        version: this.version,
      };
      await writeFileAtomic(this.statePath, JSON.stringify(next, null, 2));
      this.state = next;
      return cloneJson(next);
    });
  }

  /** 写入快照并轮转；返回快照元数据。 */
  async writeSnapshot(
    kind: SnapshotKind,
    payload: unknown,
    reason?: string,
  ): Promise<SnapshotMeta> {
    return this.enqueueSnapshot(async () => {
      const createdAt = new Date(this.now());
      const id = createSnapshotId(kind, createdAt);
      const payloadJson = JSON.stringify(payload);
      const meta: SnapshotMeta = {
        id,
        kind,
        createdAt: createdAt.toISOString(),
        size: Buffer.byteLength(payloadJson),
        ...(reason ? { reason } : {}),
      };
      await writeFileAtomic(
        path.join(this.snapshotsDir, `${id}.json`),
        JSON.stringify({ meta, payload }),
      );
      await this.pruneSnapshots(kind);
      return meta;
    });
  }

  /** 快照元数据列表，按创建时间倒序。 */
  async listSnapshots(kind?: SnapshotKind, limit?: number): Promise<SnapshotMeta[]> {
    let names: string[];
    try {
      names = await readdir(this.snapshotsDir);
    } catch {
      return [];
    }
    const filtered = names.filter(
      (name) =>
        SNAPSHOT_FILE_PATTERN.test(name) && (!kind || name.startsWith(`${kind}-`)),
    );
    const metas: SnapshotMeta[] = [];
    for (const name of filtered) {
      try {
        const raw = JSON.parse(
          await readFile(path.join(this.snapshotsDir, name), 'utf8'),
        ) as unknown;
        if (!isPlainObject(raw)) continue;
        const candidate = raw.meta;
        if (!isSnapshotMeta(candidate)) continue;
        if (kind && candidate.kind !== kind) continue;
        metas.push(candidate);
      } catch {
        // 损坏的快照文件跳过，不影响列表。
      }
    }
    metas.sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
    );
    const effectiveLimit =
      typeof limit === 'number' && limit > 0 ? Math.min(limit, 500) : metas.length;
    return metas.slice(0, effectiveLimit);
  }

  /** 读取完整快照；不存在或格式非法时返回 null。 */
  async readSnapshot(id: string): Promise<SnapshotFile | null> {
    if (!isValidSnapshotId(id)) return null;
    try {
      const raw = JSON.parse(
        await readFile(path.join(this.snapshotsDir, `${id}.json`), 'utf8'),
      ) as unknown;
      if (!isPlainObject(raw)) return null;
      const { meta, payload } = raw;
      if (!isSnapshotMeta(meta) || meta.id !== id) return null;
      return { meta, payload };
    } catch {
      return null;
    }
  }

  private async pruneSnapshots(kind: SnapshotKind): Promise<void> {
    const limit = kind === 'nav' ? LIMITS.navSnapshots : LIMITS.configSnapshots;
    let names: string[];
    try {
      names = await readdir(this.snapshotsDir);
    } catch {
      return;
    }
    const matching = names
      .filter((name) => SNAPSHOT_FILE_PATTERN.test(name) && name.startsWith(`${kind}-`))
      .sort();
    if (matching.length <= limit) return;
    for (const name of matching.slice(0, matching.length - limit)) {
      await rm(path.join(this.snapshotsDir, name), { force: true });
    }
  }

  /** 保存镜像插件，返回哈希与同源入口。 */
  async savePluginAsset(bytes: Uint8Array): Promise<PluginAssetRecord> {
    const hash = sha256Hex(bytes).slice(0, 32);
    await writeFileAtomic(path.join(this.pluginsDir, `${hash}.js`), bytes);
    return { hash, entry: `/api/plugins/assets/${hash}.js`, bytes: bytes.length };
  }

  /** 读取镜像插件；文件名非法或不存在时返回 null。 */
  async readPluginAsset(fileName: string): Promise<Buffer | null> {
    const match = PLUGIN_ASSET_FILE_PATTERN.exec(fileName);
    if (!match) return null;
    try {
      return await readFile(path.join(this.pluginsDir, `${match[1]}.js`));
    } catch {
      return null;
    }
  }

  /** 读取图标缓存（按已知扩展名依次探测）。 */
  async readIconCache(hash: string): Promise<{ data: Buffer; ext: string } | null> {
    if (!ICON_HASH_PATTERN.test(hash)) return null;
    for (const ext of ICON_CACHE_EXTENSIONS) {
      try {
        const data = await readFile(path.join(this.iconsDir, `${hash}.${ext}`));
        return { data, ext };
      } catch {
        // 继续尝试下一个扩展名。
      }
    }
    return null;
  }

  /** 写入图标缓存。 */
  async writeIconCache(hash: string, ext: string, bytes: Uint8Array): Promise<void> {
    if (!ICON_HASH_PATTERN.test(hash) || !/^[a-z0-9]{1,8}$/.test(ext)) return;
    await writeFileAtomic(path.join(this.iconsDir, `${hash}.${ext}`), bytes);
  }

  /** 插件私有数据文件路径；插件 ID 非法时返回 null。 */
  private pluginStoragePath(id: string): string | null {
    if (!PLUGIN_STORAGE_ID_PATTERN.test(id)) return null;
    return path.join(this.pluginStorageDir, `${id}.json`);
  }

  /** 读取插件私有数据；文件不存在或损坏时返回 null。 */
  async readPluginStorage(id: string): Promise<PluginStorageDocument | null> {
    const file = this.pluginStoragePath(id);
    if (!file) return null;
    let raw: string;
    try {
      raw = await readFile(file, 'utf8');
    } catch {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (!isPlainObject(parsed) || !isPlainObject(parsed.data)) return null;
      return {
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        updatedAt:
          typeof parsed.updatedAt === 'string'
            ? parsed.updatedAt
            : new Date(this.now()).toISOString(),
        data: parsed.data as PluginConfig,
      };
    } catch {
      return null;
    }
  }

  /** 写入插件私有数据（原子）；插件 ID 非法时抛出。 */
  async writePluginStorage(id: string, data: PluginConfig): Promise<PluginStorageDocument> {
    const file = this.pluginStoragePath(id);
    if (!file) throw new Error(`非法插件 ID：${id}`);
    const document: PluginStorageDocument = {
      version: 1,
      updatedAt: new Date(this.now()).toISOString(),
      data: cloneJson(data),
    };
    await writeFileAtomic(file, JSON.stringify(document, null, 2));
    return cloneJson(document);
  }

  /** 删除插件私有数据；不存在时静默成功。 */
  async deletePluginStorage(id: string): Promise<void> {
    const file = this.pluginStoragePath(id);
    if (!file) return;
    await rm(file, { force: true });
  }

  private enqueueState<T>(task: () => Promise<T>): Promise<T> {
    const result = this.stateQueue.then(task);
    this.stateQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private enqueueAuth<T>(task: () => Promise<T>): Promise<T> {
    const result = this.authQueue.then(task);
    this.authQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private enqueueSnapshot<T>(task: () => Promise<T>): Promise<T> {
    const result = this.snapshotQueue.then(task);
    this.snapshotQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
