/**
 * 持久层：数据目录布局、原子写入、镜像插件与图标缓存。
 *
 * 布局（与 docs/api.md 一致）：
 *   data/state.json       当前 ServerState
 *   data/auth.json        密码散列与会话签名密钥
 *   data/plugins/         镜像的远程插件 <hash>.js
 *   data/settings-assets/ 内置背景与标签图标共用的图片文件 <hash>
 *   data/icons/           图标缓存 <hash>.<ext>
 *   data/plugin-storage/  插件私有持久数据 <插件 ID>.json（独立于 state.json 与设置数据）
 */
import { cp, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  createDefaultState,
  findBuiltin,
  isPlainObject,
  normalizeServerState,
} from '@shared';
import type {
  PluginEntry,
  PluginConfig,
  PluginStorageDocument,
  ServerState,
} from '@shared';
import { faviconRef, retainedHashes, SettingsAssets } from './wallpaper-assets';
import { HttpError } from './http';
import { parseGitSource } from './repository';
import type { AuthFile } from './types';
import { normalizeBackgroundConfig } from '../../plugins/builtin-background/src/model';
import {
  ICON_CACHE_EXTENSIONS,
  cloneJson,
  randomHex,
  sha256Hex,
  writeFileAtomic,
} from './util';

const ICON_HASH_PATTERN = /^[a-f0-9]{64}$/;
const PLUGIN_ASSET_FILE_PATTERN = /^([a-f0-9]{16,64})(?:\.js)?$/;
const PLUGIN_STORAGE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MANAGED_BACKEND_HASH_PATTERN = /^[a-f0-9]{64}$/;

type BackendIdentity =
  | { managed: true; relativeEntry: string }
  | { managed: false; resolvedPath: string };

function tryNormalizeGitRepo(raw: string): string | null {
  try {
    return parseGitSource(raw).repoUrl;
  } catch {
    return null;
  }
}

function normalizeRepoRelativePath(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+|\/+$/g, '');
  return cleaned || null;
}

export interface PluginAssetRecord {
  hash: string;
  entry: string;
  bytes: number;
}

export class DataStore {
  readonly dataDir: string;
  readonly version: string;

  private readonly settingsAssets: SettingsAssets;
  private readonly now: () => number;
  private state: ServerState;
  private authFile: AuthFile | null = null;
  private stateQueue: Promise<void> = Promise.resolve();
  private authQueue: Promise<void> = Promise.resolve();
  private secretsQueue: Promise<void> = Promise.resolve();
  onStateChange?: () => void;

  constructor(dataDir: string, version: string, now: () => number = Date.now) {
    this.dataDir = dataDir;
    this.settingsAssets = new SettingsAssets(dataDir);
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

  get pluginsDir(): string {
    return path.join(this.dataDir, 'plugins');
  }

  get iconsDir(): string {
    return path.join(this.dataDir, 'icons');
  }

  get pluginStorageDir(): string {
    return path.join(this.dataDir, 'plugin-storage');
  }

  get backendPluginsDir(): string { return path.join(this.dataDir, 'backend-plugins'); }
  get pluginSecretsDir(): string { return path.join(this.dataDir, 'plugin-secrets'); }

  /** 创建目录并载入状态与鉴权文件；幂等。 */
  async init(): Promise<void> {
    await mkdir(this.dataDir, { recursive: true });
    await Promise.all([
      mkdir(this.pluginsDir, { recursive: true }),
      mkdir(this.iconsDir, { recursive: true }),
      mkdir(this.pluginStorageDir, { recursive: true }),
      mkdir(this.backendPluginsDir, { recursive: true }),
      mkdir(this.pluginSecretsDir, { recursive: true }),
      this.settingsAssets.init(),
    ]);
    await this.enqueueState(async () => {
      const { state: loaded, recovered } = await this.loadState();
      const before = retainedHashes(loaded);
      const staged = new Set<string>();
      try {
        if (await this.settingsAssets.prepare(loaded, loaded, staged, true)) {
          await writeFileAtomic(this.statePath, JSON.stringify(loaded, null, 2));
        }
      } catch (error) {
        await this.pruneAssets(before, staged);
        throw error;
      }
      this.state = loaded;
      if (!recovered) await this.pruneAssets(retainedHashes(loaded));
    });
    this.authFile = await this.loadAuthFile();
  }

  private async loadState(): Promise<{ state: ServerState; recovered: boolean }> {
    let raw: string;
    try {
      raw = await readFile(this.statePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return { state: createDefaultState(this.version), recovered: true };
      }
      throw error;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      const state = normalizeServerState(parsed, this.version);
      state.meta.version = this.version;
      return { state, recovered: false };
    } catch {
      // 损坏的状态文件先备份，再以默认状态继续提供服务，避免服务端整体不可用。
      await rename(this.statePath, `${this.statePath}.corrupt-${this.now()}`).catch(() => undefined);
      return { state: createDefaultState(this.version), recovered: true };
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

  /** 首屏只投影有效的内置标签外观，不复制导航、设置文件或第三方配置。 */
  getIndexAppearance() {
    const entry = this.state.settings.pluginSettings['builtin-background'];
    if (!entry?.enabled || !this.state.plugins.some(plugin =>
      plugin.id === 'builtin-background' && plugin.enabled && plugin.source === 'builtin')) return {};
    const title = typeof entry.data.tabTitle === 'string' ? entry.data.tabTitle.trim() : '';
    const icon = faviconRef(this.state);
    const config = normalizeBackgroundConfig({ ...(isPlainObject(entry.data.background) ? entry.data.background : {}), image: entry.data.imageFile });
    // 只投影可单独加载的图片，不把旧版内联上传内容写回 HTML。
    const src = config.image ? ('assetUrl' in config.image ? config.image.assetUrl : '') : config.imageUrl;
    return {
      ...(title && { title }),
      ...(icon && { icon: { assetUrl: icon.assetUrl, type: icon.type } }),
      ...(src && config.type === 'image' && { wallpaper: { src, blur: config.blur, overlay: config.overlay } }),
    };
  }

  /** 导出快照与文件读取处于同一状态事务，不会读到已替换的图片。 */
  getPortableState(): Promise<ServerState> {
    return this.enqueueState(async () => {
      const snapshot = this.getState();
      await this.settingsAssets.inline(snapshot);
      return snapshot;
    });
  }

  readSettingsAsset(hash: string, withBody: boolean) {
    return this.enqueueState(() => this.settingsAssets.read(this.state, hash, withBody));
  }

  private async pruneAssets(keep: Set<string>, candidates?: Set<string>): Promise<void> {
    // 文件回收失败不会改变事务结果；下次替换或启动时再次清理。
    await this.settingsAssets.prune(keep, candidates).catch((error: unknown) => {
      console.warn('[server] 清理旧设置图片失败：', error);
    });
  }

  /** 仅投影可公开的登录模块；匿名读取不复制可能很大的导航、设置或原始安装地址。 */
  getLoginPlugins(): PluginEntry[] {
    const result: PluginEntry[] = [];
    for (const { id, enabled, entry, manifest } of this.state.plugins) {
      if (!enabled) continue;
      const builtin = findBuiltin(id);
      if (builtin) {
        if (builtin.identifier === 'login') result.push({ id, enabled, source: 'builtin', entry: builtin.entry,
          manifest: { id, name: builtin.name, version: this.version, identifiers: [builtin.identifier] } });
        continue;
      }
      if (!entry || manifest?.id !== id || !manifest.identifiers.includes('login')) continue;
      // 仅允许部署者安装到静态插件目录的脚本、或由本服务写入的固定格式镜像。
      if (!/^\/plugins\/(?:[\w-]+\/)*[\w.-]+\.m?js$/.test(entry) &&
          !/^\/api\/plugins\/assets\/[a-f0-9]{32}\.js$/.test(entry)) continue;
      result.push({ id, enabled, source: entry, entry,
        manifest: { id, name: manifest.name, version: manifest.version, identifiers: ['login'] } });
    }
    // 兜底：若全部登录插件均被禁用，仍回退内置登录页，防止开启密码后无法登录。
    if (result.length === 0) {
      const builtinLogin = findBuiltin('builtin-login');
      if (builtinLogin) {
        result.push({
          id: builtinLogin.id,
          enabled: true,
          source: 'builtin',
          entry: builtinLogin.entry,
          manifest: {
            id: builtinLogin.id,
            name: builtinLogin.name,
            version: this.version,
            identifiers: [builtinLogin.identifier],
          },
        });
      }
    }
    return result;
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
      const before = retainedHashes(this.state);
      const staged = new Set<string>();
      let imagesChanged: boolean;
      try {
        imagesChanged = await this.settingsAssets.prepare(next, this.state, staged);
        await writeFileAtomic(this.statePath, JSON.stringify(next, null, 2));
      } catch (error) {
        await this.pruneAssets(before, staged);
        throw error;
      }
      this.state = next;
      queueMicrotask(() => this.onStateChange?.());
      if (imagesChanged) await this.pruneAssets(retainedHashes(next));
      return cloneJson(next);
    });
  }

  /** 保存镜像插件，返回哈希与同源入口。 */
  async savePluginAsset(bytes: Uint8Array): Promise<PluginAssetRecord> {
    const hash = sha256Hex(bytes).slice(0, 32);
    await writeFileAtomic(path.join(this.pluginsDir, `${hash}.js`), bytes);
    return { hash, entry: `/api/plugins/assets/${hash}.js`, bytes: bytes.length };
  }

  /** 保留仓库目录结构，使 Node 的相对 ESM 导入仍可解析。 */
  async saveBackendPluginTree(root: string, relativeEntry: string, key: string): Promise<string> {
    const hash = sha256Hex(key);
    const destination = path.join(this.backendPluginsDir, hash);
    const temporary = path.join(this.backendPluginsDir, `.${hash}.${randomHex(6)}.tmp`);
    try {
      await cp(root, temporary, { recursive: true, filter: source => path.basename(source) !== '.git' });
      await rename(temporary, destination);
    } catch (error) {
      await rm(temporary, { recursive: true, force: true });
      if (!['EEXIST', 'ENOTEMPTY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    }
    return path.join(destination, relativeEntry);
  }

  async readPluginSecrets(id: string): Promise<PluginConfig> {
    if (!PLUGIN_STORAGE_ID_PATTERN.test(id)) throw new Error('非法插件 ID');
    return this.enqueueSecrets(async () => {
      const entry = this.state.plugins.find(plugin => plugin.id === id);
      if (!entry) return {};
      const file = path.join(this.pluginSecretsDir, `${id}.json`);
      try {
        const raw: unknown = JSON.parse(await readFile(file, 'utf8'));
        if (!isPlainObject(raw) || raw.version !== 1 || typeof raw.owner !== 'string' || !isPlainObject(raw.secrets)) {
          throw new Error('插件敏感配置文件格式无效');
        }
        const expectedOwner = this.secretOwnerForEntry(entry);
        if (raw.owner === expectedOwner) return raw.secrets as PluginConfig;
        if (this.matchesLegacySecretOwner(raw.owner, entry)) {
          // 老版本升级后首次读取时将旧格式 owner 平滑迁移为稳定归属标识。
          await writeFileAtomic(
            file,
            JSON.stringify({ version: 1, owner: expectedOwner, secrets: raw.secrets }, null, 2),
            0o600,
          ).catch(() => undefined);
          return raw.secrets as PluginConfig;
        }
        return {};
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
        throw error;
      }
    });
  }

  async writePluginSecrets(id: string, secrets: PluginConfig): Promise<void> {
    if (!PLUGIN_STORAGE_ID_PATTERN.test(id)) throw new Error('非法插件 ID');
    await this.enqueueSecrets(async () => {
      await writeFileAtomic(
        path.join(this.pluginSecretsDir, `${id}.json`),
        JSON.stringify({ version: 1, owner: this.secretOwner(id), secrets }, null, 2),
        0o600,
      );
    });
  }

  private normalizeBackendIdentity(backend: string | undefined): BackendIdentity | null {
    if (typeof backend !== 'string' || !backend.trim()) return null;
    const baseDir = path.resolve(this.backendPluginsDir);
    const resolved = path.resolve(backend);
    const relative = path.relative(baseDir, resolved);
    if (relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)) {
      const segments = relative.split(path.sep).filter(Boolean);
      if (
        segments.length >= 2 &&
        MANAGED_BACKEND_HASH_PATTERN.test(segments[0]!) &&
        segments.slice(1).every(seg => seg !== '.' && seg !== '..')
      ) {
        return { managed: true, relativeEntry: segments.slice(1).join('/') };
      }
    }
    return { managed: false, resolvedPath: resolved };
  }

  private secretOwnerForEntry(entry: PluginEntry | undefined): string {
    if (!entry) return JSON.stringify([null, null]);
    const backendId = this.normalizeBackendIdentity(entry.backend);
    const unmanagedBackend = backendId && !backendId.managed ? backendId.resolvedPath : null;

    if (entry.origin?.kind === 'git' && entry.origin.repo) {
      const repo =
        tryNormalizeGitRepo(entry.origin.repo) ??
        entry.origin.repo.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
      const pluginPath =
        normalizeRepoRelativePath(entry.origin.path) ??
        (backendId?.managed ? backendId.relativeEntry : null);
      return JSON.stringify(['v2', 'git', repo, pluginPath, unmanagedBackend]);
    }

    if (entry.origin?.kind === 'upload' || (!entry.origin && entry.source.startsWith('upload:'))) {
      return JSON.stringify(['v2', 'upload', entry.id, unmanagedBackend]);
    }

    const backendKey = backendId
      ? backendId.managed
        ? `managed:${backendId.relativeEntry}`
        : backendId.resolvedPath
      : null;

    if (entry.origin?.kind === 'builtin' || entry.source === 'builtin') {
      return JSON.stringify(['v2', 'builtin', backendKey]);
    }

    if (entry.origin?.kind === 'url') {
      return JSON.stringify(['v2', 'url', entry.origin.source || entry.source, backendKey]);
    }

    return JSON.stringify(['v2', 'source', entry.source, backendKey]);
  }

  private matchesLegacySecretOwner(rawOwner: string, entry: PluginEntry): boolean {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawOwner);
    } catch {
      return false;
    }
    if (!Array.isArray(parsed) || parsed.length !== 2) return false;
    const [oldSource, oldBackend] = parsed;
    if (typeof oldSource !== 'string') return false;
    if (oldBackend !== null && typeof oldBackend !== 'string') return false;

    const oldBackendId = typeof oldBackend === 'string' ? this.normalizeBackendIdentity(oldBackend) : null;
    const curBackendId = this.normalizeBackendIdentity(entry.backend);

    const sameBackendIdentity = (allowDifferentManagedRel = false): boolean => {
      if (!curBackendId) return !oldBackendId;
      if (curBackendId.managed) {
        return (
          oldBackendId?.managed === true &&
          (allowDifferentManagedRel || oldBackendId.relativeEntry === curBackendId.relativeEntry)
        );
      }
      return (
        oldBackendId !== null &&
        !oldBackendId.managed &&
        oldBackendId.resolvedPath === curBackendId.resolvedPath
      );
    };

    if (entry.origin?.kind === 'git' && entry.origin.repo) {
      const curRepo = tryNormalizeGitRepo(entry.origin.repo);
      const oldRepo = tryNormalizeGitRepo(oldSource);
      const sourceMatches = curRepo !== null ? oldRepo === curRepo : oldSource === entry.source;
      return sourceMatches && sameBackendIdentity(false);
    }

    if (entry.origin?.kind === 'upload' || (!entry.origin && entry.source.startsWith('upload:'))) {
      return oldSource.startsWith('upload:') && sameBackendIdentity(true);
    }

    if (entry.origin?.kind === 'builtin' || entry.source === 'builtin') {
      return oldSource === 'builtin' && sameBackendIdentity(false);
    }

    if (entry.origin?.kind === 'url') {
      return oldSource === (entry.origin.source || entry.source) && sameBackendIdentity(false);
    }

    return oldSource === entry.source && sameBackendIdentity(false);
  }

  private secretOwner(id: string): string {
    const entry = this.state.plugins.find(plugin => plugin.id === id);
    return this.secretOwnerForEntry(entry);
  }

  async deletePluginSecrets(id: string): Promise<void> {
    if (!PLUGIN_STORAGE_ID_PATTERN.test(id)) throw new Error('非法插件 ID');
    await this.enqueueSecrets(async () => {
      await rm(path.join(this.pluginSecretsDir, `${id}.json`), { force: true });
    });
  }

  /** 完整写盘并计算摘要后再发布内容寻址的镜像入口。 */
  async savePluginAssetStream(
    source: AsyncIterable<Uint8Array>,
    options: { rejectEmpty?: boolean } = {},
  ): Promise<PluginAssetRecord> {
    const digest = createHash('sha256');
    let bytes = 0;
    async function* chunks() {
      for await (const chunk of source) {
        bytes += chunk.byteLength;
        digest.update(chunk);
        yield chunk;
      }
      if (!bytes && options.rejectEmpty) throw new HttpError(502, '插件内容为空');
    }
    const tmp = path.join(this.pluginsDir, `.${randomHex(16)}.tmp`);
    await writeFileAtomic(tmp, chunks());
    const hash = digest.digest('hex').slice(0, 32);
    try {
      await rename(tmp, path.join(this.pluginsDir, `${hash}.js`));
    } catch (error) {
      await rm(tmp, { force: true });
      throw error;
    }
    return { hash, entry: `/api/plugins/assets/${hash}.js`, bytes };
  }

  /** 读取镜像插件；文件名非法或不存在时返回 null。 */
  async locatePluginAsset(fileName: string): Promise<{ file: string; size: number } | null> {
    const match = PLUGIN_ASSET_FILE_PATTERN.exec(fileName);
    if (!match) return null;
    try {
      const file = path.join(this.pluginsDir, `${match[1]}.js`);
      const entry = await stat(file);
      return entry.isFile() ? { file, size: entry.size } : null;
    } catch {
      return null;
    }
  }

  /** 读取图标缓存（按已知扩展名依次探测）。 */
  async readIconCache(hash: string): Promise<{ file: string; ext: string } | null> {
    if (!ICON_HASH_PATTERN.test(hash)) return null;
    for (const ext of ICON_CACHE_EXTENSIONS) {
      try {
        const file = path.join(this.iconsDir, `${hash}.${ext}`);
        if ((await stat(file)).isFile()) return { file, ext };
      } catch {
        // 继续尝试下一个扩展名。
      }
    }
    return null;
  }

  /** 写入图标缓存。 */
  async writeIconCache(hash: string, ext: string, bytes: AsyncIterable<Uint8Array>): Promise<string> {
    if (!ICON_HASH_PATTERN.test(hash) || !ICON_CACHE_EXTENSIONS.includes(ext)) throw new Error('无效图标缓存路径');
    const file = path.join(this.iconsDir, `${hash}.${ext}`);
    await writeFileAtomic(file, bytes);
    return file;
  }

  /** 插件私有数据文件路径；插件 ID 非法时返回 null。 */
  private pluginStoragePath(id: string): string | null {
    if (!PLUGIN_STORAGE_ID_PATTERN.test(id)) return null;
    return path.join(this.pluginStorageDir, `${id}.json`);
  }

  /** 仅不存在的私有文档视为尚无数据；读取失败不能当作空配置。 */
  async readPluginStorage(id: string): Promise<PluginStorageDocument | null> {
    const file = this.pluginStoragePath(id);
    if (!file) return null;
    let raw: string;
    try {
      raw = await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new HttpError(500, `无法读取插件 ${id} 的私有数据`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new HttpError(500, `插件 ${id} 的私有数据文件损坏：无效 JSON`);
    }
    if (!isPlainObject(parsed) || !isPlainObject(parsed.data)) {
      throw new HttpError(500, `插件 ${id} 的私有数据文件损坏：data 必须是对象`);
    }
    return {
      version: typeof parsed.version === 'number' ? parsed.version : 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date(this.now()).toISOString(),
      data: parsed.data as PluginConfig,
    };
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

  private enqueueSecrets<T>(task: () => Promise<T>): Promise<T> {
    const result = this.secretsQueue.then(task);
    this.secretsQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
