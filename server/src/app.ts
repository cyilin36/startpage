/**
 * HTTP 应用：路由、鉴权门禁与全部 REST 接口实现。
 *
 * 对外入口：`createApp(options)` 返回可挂到任意 `node:http` 服务器的处理器；
 * `startServer(options)` 读取环境变量并直接监听。
 */
import http from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  APP_NAME,
  LIMITS,
  applyPluginOrder,
  buildConfigPackage,
  buildNavPackage,
  buildSettingsPackage,
  createDefaultState,
  derivePluginOrder,
  ensureBaseLayerPlugins,
  isBaseLayerPlugin,
  isPlainObject,
  normalizeNavData,
  normalizePlugins,
  normalizeServerState,
  normalizeSettingsData,
  validateConfigPackage,
  validateManifest,
  validateNavData,
  validateNavPackage,
  validateSettingsPackage,
} from '@shared';
import type {
  GlobalConfigPackage,
  ImportMode,
  NavData,
  PluginConfig,
  PluginEntry,
  PluginInfo,
  ServerState,
  SnapshotKind,
} from '@shared';
import { AuthManager, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, buildClearSessionCookie, buildSessionCookie } from './auth';
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  MIRROR_TIMEOUT_MS,
  resolveAppOptions,
} from './config';
import type { AppOptions } from './config';
import {
  HttpError,
  applySecurityHeaders,
  extractSessionToken,
  getRequestIp,
  readJsonBody,
  sendBytes,
  sendError,
  sendJson,
} from './http';
import { proxyIcon } from './icons';
import { isRemoteHttpSource, isSafeSameOriginEntry, mirrorPlugin } from './mirror';
import { RepositoryManager } from './repository';
import { DataStore, isSnapshotKind, isValidSnapshotId } from './store';
import { StaticHandler } from './static';
import type { EmbeddedAssets } from './types';
import { byteLength } from './util';

const PLUGIN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PLUGIN_ASSET_ROUTE = /^\/api\/plugins\/assets\/([^/]+)$/;
const PLUGIN_CONFIG_ROUTE = /^\/api\/plugins\/([^/]+)\/config$/;
const PLUGIN_STORAGE_ROUTE = /^\/api\/plugins\/([^/]+)\/storage$/;
const PLUGIN_ITEM_ROUTE = /^\/api\/plugins\/([^/]+)$/;
const SETTINGS_PLUGIN_ROUTE = /^\/api\/settings\/plugins\/([^/]+)$/;
const SNAPSHOT_RESTORE_ROUTE = /^\/api\/snapshots\/([^/]+)\/restore$/;
const SNAPSHOT_ITEM_ROUTE = /^\/api\/snapshots\/([^/]+)$/;

interface AppDependencies {
  options: AppOptions;
  store: DataStore;
  auth: AuthManager;
  staticAssets: StaticHandler;
  repository: RepositoryManager;
  fetchImpl: typeof fetch;
  ready: Promise<void>;
}

export interface App {
  readonly handler: http.RequestListener;
  /** 初始化（创建目录、载入状态）完成；失败时拒绝。 */
  readonly ready: Promise<void>;
  readonly options: AppOptions;
  readonly store: DataStore;
  readonly auth: AuthManager;
  close(): Promise<void>;
}

export interface ServerHandle {
  readonly server: http.Server;
  readonly app: App;
  readonly url: string;
  readonly host: string;
  readonly port: number;
  close(): Promise<void>;
}

function nowOf(options: AppOptions): number {
  return options.now ? options.now() : Date.now();
}

function isSecureRequest(req: IncomingMessage, trustProxy: boolean): boolean {
  if ((req.socket as { encrypted?: boolean } | undefined)?.encrypted) return true;
  if (!trustProxy) return false;
  const raw = req.headers['x-forwarded-proto'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value?.split(',')[0]?.trim().toLowerCase() === 'https';
}

function methodNotAllowed(allow: string[]): never {
  throw new HttpError(405, '方法不允许', { headers: { Allow: allow.join(', ') } });
}

function decodeRouteParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, '路径参数编码非法');
  }
}

function requirePluginId(raw: string): string {
  const id = decodeRouteParam(raw);
  if (!PLUGIN_ID_PATTERN.test(id)) throw new HttpError(400, '插件 ID 非法');
  return id;
}

function requireSnapshotId(raw: string): string {
  const id = decodeRouteParam(raw);
  if (!isValidSnapshotId(id)) throw new HttpError(404, '快照不存在');
  return id;
}

/** 严格校验 PUT /api/plugins 的入参，再交给共享层归一化。 */
function validatePluginsInput(raw: unknown): PluginEntry[] {
  if (!Array.isArray(raw)) throw new HttpError(400, 'plugins 必须是数组');
  const errors: string[] = [];
  const seen = new Set<string>();
  raw.forEach((item, index) => {
    if (!isPlainObject(item)) {
      errors.push(`plugins[${index}] 必须是对象`);
      return;
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!PLUGIN_ID_PATTERN.test(id)) errors.push(`plugins[${index}].id 非法`);
    else if (seen.has(id)) errors.push(`plugins[${index}].id 重复：${id}`);
    else seen.add(id);
    if (item.source !== undefined && typeof item.source !== 'string') {
      errors.push(`plugins[${index}].source 必须是字符串`);
    }
    if (item.entry !== undefined && !isSafeSameOriginEntry(item.entry)) {
      errors.push(`plugins[${index}].entry 必须是同源相对路径`);
    }
    if (item.manifest !== undefined) {
      const check = validateManifest(item.manifest);
      if (!check.ok) {
        errors.push(...check.errors.map((error) => `plugins[${index}].manifest：${error}`));
      }
    }
  });
  if (errors.length > 0) {
    throw new HttpError(400, '插件列表校验失败', { details: errors });
  }
  return normalizePlugins(raw);
}

function patchPluginEntry(entry: PluginEntry, body: Record<string, unknown>): PluginEntry {
  const next: PluginEntry = { ...entry };
  if ('enabled' in body) {
    if (typeof body.enabled !== 'boolean') {
      throw new HttpError(400, 'enabled 必须是布尔值');
    }
    next.enabled = body.enabled;
  }
  if ('entry' in body) {
    if (!isSafeSameOriginEntry(body.entry)) {
      throw new HttpError(400, 'entry 必须是同源相对路径');
    }
    next.entry = body.entry;
  }
  if ('manifest' in body) {
    const check = validateManifest(body.manifest);
    if (!check.ok) {
      throw new HttpError(400, '清单校验失败', { details: check.errors });
    }
    next.manifest = check.value;
  }
  return next;
}

/** 简单比较点分版本号：返回 1 表示 a 高于 b，-1 表示低于，0 表示相同或无法比较。 */
function compareVersions(a: string | undefined, b: string | undefined): number {
  if (!a || !b) return 0;
  const parse = (value: string): number[] =>
    value
      .replace(/^v/i, '')
      .split(/[.+-]/)
      .map((part) => Number.parseInt(part, 10))
      .filter((part) => Number.isFinite(part));
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const x = left[index] ?? 0;
    const y = right[index] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/** 仓库安装响应的插件项。 */
interface RepositoryInstallPluginItem {
  id: string;
  entryPath: string;
  entry: string;
  info?: PluginInfo;
}

function parsePluginConfig(raw: unknown): PluginConfig {
  if (!isPlainObject(raw)) throw new HttpError(400, 'config 必须是对象');
  const size = byteLength(raw);
  if (size > LIMITS.pluginConfigBytes) {
    throw new HttpError(
      413,
      `插件配置超过 ${Math.floor(LIMITS.pluginConfigBytes / 1024)}KB 上限`,
    );
  }
  return raw as PluginConfig;
}

function assertNavSize(nav: NavData): void {
  if (byteLength(nav) > LIMITS.navDataBytes) {
    throw new HttpError(
      413,
      `导航数据超过 ${Math.floor(LIMITS.navDataBytes / 1024)}KB 上限`,
    );
  }
}

interface ImportOutcome {
  state: ServerState;
  missingPlugins: string[];
  warnings: string[];
}

async function applyImport(
  deps: AppDependencies,
  mode: ImportMode,
  rawPackage: unknown,
): Promise<ImportOutcome> {
  const warnings: string[] = [];
  const missingPlugins: string[] = [];

  if (mode === 'nav') {
    const validation = validateConfigPackage(rawPackage);
    let nav: NavData;
    if (validation.ok) {
      warnings.push(...validation.warnings);
      nav = validation.value.data.nav;
    } else {
      // 仅导入导航数据时允许缺少插件字段：只要 data.nav 是对象即尽力修复。
      const navRaw =
        isPlainObject(rawPackage) && isPlainObject(rawPackage.data)
          ? rawPackage.data.nav
          : undefined;
      if (!isPlainObject(navRaw)) {
        throw new HttpError(400, '配置包校验失败', { details: validation.errors });
      }
      warnings.push(...validation.errors.map((error) => `已忽略：${error}`));
      const navCheck = validateNavData(navRaw);
      if (!navCheck.ok) {
        warnings.push(...navCheck.errors.map((error) => `data.nav 已修复：${error}`));
      }
      nav = normalizeNavData(navRaw);
    }
    assertNavSize(nav);
    const state = await deps.store.updateState((draft) => {
      draft.nav = nav;
    });
    return { state, missingPlugins, warnings };
  }

  const validation = validateConfigPackage(rawPackage);
  if (!validation.ok) {
    throw new HttpError(400, '配置包校验失败', { details: validation.errors });
  }
  warnings.push(...validation.warnings);
  const pkg: GlobalConfigPackage = validation.value;

  const nextPlugins: PluginEntry[] = [];
  for (const entry of pkg.plugins) {
    const source = entry.source;
    // git 来源按记录的仓库与路径重新拉取，不能当作单文件脚本镜像。
    if (entry.origin?.kind === 'git' && entry.origin.repo) {
      try {
        const ref = entry.origin.ref;
        const repoSource = ref ? `${entry.origin.repo}#${ref}` : entry.origin.repo;
        const catalog = await deps.repository.preview(repoSource);
        const target = catalog.plugins.find(
          (item) =>
            item.id === entry.id &&
            (!entry.origin?.path || item.entryPath === entry.origin.path),
        );
        if (!target) throw new Error('仓库中未找到该插件');
        const resolution = deps.repository.resolve(catalog.token, [target.entryPath]);
        const resolved = resolution.plugins[0];
        if (!resolved) throw new Error('仓库未返回插件入口');
        const asset = await deps.store.savePluginAsset(resolved.bytes);
        nextPlugins.push({
          ...entry,
          entry: asset.entry,
          ...(resolved.info && Object.keys(resolved.info).length > 0
            ? { info: resolved.info }
            : {}),
          origin: { ...entry.origin, commit: resolution.repository.commit },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        missingPlugins.push(entry.id);
        warnings.push(`插件 ${entry.id} 从仓库重新拉取失败：${message}，已保留占位`);
        nextPlugins.push(entry);
      }
      continue;
    }
    if (isRemoteHttpSource(source)) {
      try {
        const mirrored = await mirrorPlugin(
          deps.store,
          source,
          deps.fetchImpl,
          MIRROR_TIMEOUT_MS,
        );
        nextPlugins.push({ ...entry, entry: mirrored.entry });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        missingPlugins.push(entry.id);
        warnings.push(`插件 ${entry.id} 重新镜像失败：${message}，已保留占位`);
        nextPlugins.push({
          id: entry.id,
          enabled: entry.enabled,
          source: entry.source,
          ...(entry.manifest ? { manifest: entry.manifest } : {}),
        });
      }
      continue;
    }
    if (isSafeSameOriginEntry(source)) {
      nextPlugins.push({ ...entry, entry: entry.entry ?? source });
      continue;
    }
    nextPlugins.push(entry);
  }

  assertNavSize(pkg.data.nav);
  const normalizedPlugins = ensureBaseLayerPlugins(normalizePlugins(nextPlugins));
  const importedConfigs: Record<string, PluginConfig> = {};
  for (const [id, config] of Object.entries(pkg.pluginConfigs)) {
    if (byteLength(config) > LIMITS.pluginConfigBytes) {
      warnings.push(`插件 ${id} 的私有配置超过体积上限，已忽略`);
      continue;
    }
    importedConfigs[id] = config;
  }
  const settings = normalizeSettingsData(
    {
      version: 1,
      pluginOrder: derivePluginOrder(normalizedPlugins),
      pluginSettings: Object.fromEntries(
        Object.entries(importedConfigs).map(([id, data]) => [id, { enabled: true, data }]),
      ),
    },
    undefined,
    normalizedPlugins,
  );
  const state = await deps.store.updateState((draft) => {
    draft.plugins = applyPluginOrder(normalizedPlugins, settings.pluginOrder);
    draft.settings = settings;
    draft.nav = pkg.data.nav;
  });
  return { state, missingPlugins, warnings };
}

async function applySettingsImport(
  deps: AppDependencies,
  rawPackage: unknown,
): Promise<ImportOutcome> {
  const validation = validateSettingsPackage(rawPackage);
  if (!validation.ok) {
    throw new HttpError(400, '设置包校验失败', { details: validation.errors });
  }
  const warnings = [...validation.warnings];
  const pkg = validation.value;
  const state = await deps.store.updateState((draft) => {
    const settings = normalizeSettingsData(pkg.data.settings, undefined, draft.plugins);
    for (const [id, entry] of Object.entries(settings.pluginSettings)) {
      if (byteLength(entry.data) > LIMITS.pluginConfigBytes) {
        warnings.push(`插件 ${id} 的设置数据超过体积上限，已忽略`);
        delete settings.pluginSettings[id];
      }
    }
    draft.settings = settings;
    draft.plugins = applyPluginOrder(draft.plugins, settings.pluginOrder);
  });
  return { state, missingPlugins: [], warnings };
}

async function applyNavImport(deps: AppDependencies, rawPackage: unknown): Promise<ImportOutcome> {
  const validation = validateNavPackage(rawPackage);
  if (!validation.ok) {
    throw new HttpError(400, '导航包校验失败', { details: validation.errors });
  }
  const warnings = [...validation.warnings];
  const nav = validation.value.data.nav;
  assertNavSize(nav);
  const state = await deps.store.updateState((draft) => {
    draft.nav = nav;
  });
  return { state, missingPlugins: [], warnings };
}

async function handleImport(deps: AppDependencies, req: IncomingMessage): Promise<ImportOutcome & { snapshotId: string; mode: ImportMode }> {
  const body = await readJsonBody(req);
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是对象');
  const mode = body.mode;
  if (mode !== 'full' && mode !== 'nav') {
    throw new HttpError(400, "mode 必须是 'full' 或 'nav'");
  }
  if (!('package' in body)) throw new HttpError(400, '缺少 package 字段');
  const snapshot = await deps.store.writeSnapshot(
    'import',
    deps.store.getState(),
    `导入前自动快照（${mode}）`,
  );
  const outcome = await applyImport(deps, mode, body.package);
  return { ...outcome, snapshotId: snapshot.id, mode };
}

async function routeRequest(
  deps: AppDependencies,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const { options, store, auth } = deps;
  const method = req.method ?? 'GET';
  const rawUrl = req.url ?? '/';
  const url = new URL(rawUrl, 'http://localhost');
  const pathname = url.pathname;
  const token = extractSessionToken(req);

  if (!pathname.startsWith('/api')) {
    if (method !== 'GET' && method !== 'HEAD') methodNotAllowed(['GET', 'HEAD']);
    await deps.staticAssets.serve(req, res, pathname);
    return;
  }

  // ---------- 公开接口 ----------
  if (pathname === '/api/health') {
    if (method !== 'GET') methodNotAllowed(['GET']);
    sendJson(res, 200, {
      ok: true,
      name: APP_NAME,
      version: options.version,
      auth: await auth.authState(token),
    });
    return;
  }

  if (pathname === '/api/auth/status') {
    if (method !== 'GET') methodNotAllowed(['GET']);
    sendJson(res, 200, await auth.authState(token));
    return;
  }

  if (pathname === '/api/auth/login') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const body = await readJsonBody(req);
    if (!isPlainObject(body) || typeof body.password !== 'string') {
      throw new HttpError(400, 'password 必须是字符串');
    }
    const current = await auth.authState(token);
    if (!current.required) {
      sendJson(res, 200, { ok: true, auth: current });
      return;
    }
    const ip = getRequestIp(req, options.trustProxy);
    const retryAfter = auth.loginRetryAfter(ip);
    if (retryAfter !== null) {
      throw new HttpError(429, `登录尝试过于频繁，请 ${retryAfter} 秒后再试`, {
        headers: { 'Retry-After': String(retryAfter) },
      });
    }
    const result = await auth.login(body.password);
    if (!result.ok) {
      auth.recordLoginFailure(ip);
      throw new HttpError(401, result.error);
    }
    auth.recordLoginSuccess(ip);
    sendJson(
      res,
      200,
      { ok: true, auth: result.auth },
      result.token
        ? { 'Set-Cookie': buildSessionCookie(result.token, isSecureRequest(req, options.trustProxy)) }
        : {},
    );
    return;
  }

  if (pathname === '/api/auth/logout') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    sendJson(res, 200, { ok: true }, {
      'Set-Cookie': buildClearSessionCookie(isSecureRequest(req, options.trustProxy)),
    });
    return;
  }

  if (pathname === '/api/icons/proxy') {
    if (method !== 'GET') methodNotAllowed(['GET']);
    const result = await proxyIcon(
      store,
      url.searchParams.get('url'),
      deps.fetchImpl,
    );
    sendBytes(res, 200, result.data, result.contentType, {
      headers: {
        'Cache-Control': 'public, max-age=86400',
        'X-Icon-Cache': result.cached ? 'HIT' : 'MISS',
      },
    });
    return;
  }

  // ---------- 以下接口要求鉴权 ----------
  const authState = await auth.authState(token);
  if (!authState.authenticated) {
    throw new HttpError(401, '未通过鉴权');
  }

  if (pathname === '/api/auth/password') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const body = await readJsonBody(req);
    if (!isPlainObject(body) || typeof body.password !== 'string') {
      throw new HttpError(400, 'password 必须是字符串');
    }
    const password = body.password;
    if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
      throw new HttpError(
        400,
        `访问密码长度必须为 ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} 个字符`,
      );
    }
    const result = await auth.setPassword(password);
    sendJson(
      res,
      200,
      { ok: true, auth: await auth.authState(result.token) },
      { 'Set-Cookie': buildSessionCookie(result.token, isSecureRequest(req, options.trustProxy)) },
    );
    return;
  }

  if (pathname === '/api/state') {
    if (method !== 'GET') methodNotAllowed(['GET']);
    sendJson(res, 200, store.getState());
    return;
  }

  if (pathname === '/api/plugins/mirror') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const body = await readJsonBody(req);
    if (!isPlainObject(body) || typeof body.source !== 'string') {
      throw new HttpError(400, 'source 必须是字符串');
    }
    const result = await mirrorPlugin(
      store,
      body.source,
      deps.fetchImpl,
      MIRROR_TIMEOUT_MS,
    );
    sendJson(res, 200, { ok: true, ...result });
    return;
  }

  if (pathname === '/api/plugins/repository/preview') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const body = await readJsonBody(req);
    if (!isPlainObject(body) || typeof body.source !== 'string') {
      throw new HttpError(400, 'source 必须是字符串');
    }
    const catalog = await deps.repository.preview(body.source);
    const state = store.getState();
    const plugins = catalog.plugins.map((item) => {
      const installed = state.plugins.find((plugin) => plugin.id === item.id);
      const installedVersion = installed
        ? installed.manifest?.version ?? installed.info?.version
        : undefined;
      return {
        id: item.id,
        entryPath: item.entryPath,
        info: item.info,
        installed: Boolean(installed),
        ...(installedVersion ? { installedVersion } : {}),
        updateAvailable:
          installedVersion !== undefined
            ? compareVersions(item.info.version, installedVersion) > 0
            : false,
      };
    });
    sendJson(res, 200, {
      ok: true,
      token: catalog.token,
      repository: catalog.repository,
      plugins,
    });
    return;
  }

  if (pathname === '/api/plugins/repository/install') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const body = await readJsonBody(req);
    if (!isPlainObject(body) || typeof body.token !== 'string' || !Array.isArray(body.plugins)) {
      throw new HttpError(400, 'token 必须是字符串，plugins 必须是数组');
    }
    if (!body.plugins.every((item): item is string => typeof item === 'string')) {
      throw new HttpError(400, 'plugins 必须是入口路径字符串数组');
    }
    const resolution = deps.repository.resolve(body.token, body.plugins);
    const plugins: RepositoryInstallPluginItem[] = [];
    for (const plugin of resolution.plugins) {
      const asset = await store.savePluginAsset(plugin.bytes);
      plugins.push({
        id: plugin.id,
        entryPath: plugin.entryPath,
        entry: asset.entry,
        ...(Object.keys(plugin.info).length > 0 ? { info: plugin.info } : {}),
      });
    }
    sendJson(res, 200, { ok: true, plugins });
    return;
  }

  if (pathname === '/api/plugins') {
    if (method !== 'PUT') methodNotAllowed(['PUT']);
    const body = await readJsonBody(req);
    if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是对象');
    // 基础层插件始终存在、启用并固定在最底层；扩展插件按传入顺序写入 pluginOrder。
    const plugins = ensureBaseLayerPlugins(validatePluginsInput(body.plugins));
    const state = await store.updateState((draft) => {
      const settings = normalizeSettingsData(
        { ...draft.settings, pluginOrder: derivePluginOrder(plugins) },
        undefined,
        plugins,
      );
      draft.settings = settings;
      draft.plugins = applyPluginOrder(plugins, settings.pluginOrder);
    });
    sendJson(res, 200, state);
    return;
  }

  const pluginAssetMatch = PLUGIN_ASSET_ROUTE.exec(pathname);
  if (pluginAssetMatch) {
    if (method !== 'GET') methodNotAllowed(['GET']);
    const fileName = decodeRouteParam(pluginAssetMatch[1] ?? '');
    const data = await store.readPluginAsset(fileName);
    if (!data) throw new HttpError(404, '插件资源不存在');
    sendBytes(res, 200, data, 'text/javascript; charset=utf-8', {
      headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
    });
    return;
  }

  const pluginConfigMatch = PLUGIN_CONFIG_ROUTE.exec(pathname);
  if (pluginConfigMatch) {
    if (method !== 'PUT') methodNotAllowed(['PUT']);
    const id = requirePluginId(pluginConfigMatch[1] ?? '');
    const body = await readJsonBody(req);
    if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是对象');
    const config = parsePluginConfig(body.config);
    const state = await store.updateState((draft) => {
      const existing = draft.settings.pluginSettings[id];
      draft.settings.pluginSettings[id] = {
        enabled: existing ? existing.enabled : true,
        data: config,
      };
    });
    sendJson(res, 200, state);
    return;
  }

  const pluginStorageMatch = PLUGIN_STORAGE_ROUTE.exec(pathname);
  if (pluginStorageMatch) {
    const id = requirePluginId(pluginStorageMatch[1] ?? '');
    if (method === 'GET') {
      const document = await store.readPluginStorage(id);
      sendJson(res, 200, {
        ok: true,
        data: document?.data ?? {},
        ...(document ? { updatedAt: document.updatedAt } : {}),
      });
      return;
    }
    if (method === 'PUT') {
      // 插件私有数据不设体积配额：内容由插件自行控制，服务端只做对象校验与落盘。
      const body = await readJsonBody(req, Number.POSITIVE_INFINITY);
      if (!isPlainObject(body) || !isPlainObject(body.data)) {
        throw new HttpError(400, 'data 必须是对象');
      }
      const document = await store.writePluginStorage(id, body.data as PluginConfig);
      sendJson(res, 200, { ok: true, updatedAt: document.updatedAt });
      return;
    }
    methodNotAllowed(['GET', 'PUT']);
  }

  const pluginItemMatch = PLUGIN_ITEM_ROUTE.exec(pathname);
  if (pluginItemMatch) {
    const id = requirePluginId(pluginItemMatch[1] ?? '');
    if (method === 'DELETE') {
      if (isBaseLayerPlugin(id)) throw new HttpError(400, '基础层插件不可卸载');
      const state = await store.updateState((draft) => {
        draft.plugins = draft.plugins.filter((plugin) => plugin.id !== id);
        draft.settings.pluginOrder = draft.settings.pluginOrder.filter((pluginId) => pluginId !== id);
        delete draft.settings.pluginSettings[id];
      });
      await store.deletePluginStorage(id);
      sendJson(res, 200, state);
      return;
    }
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是对象');
      const index = store.getState().plugins.findIndex((plugin) => plugin.id === id);
      if (index < 0) throw new HttpError(404, `插件不存在：${id}`);
      const patched = patchPluginEntry(store.getState().plugins[index] as PluginEntry, body);
      const state = await store.updateState((draft) => {
        const target = draft.plugins.findIndex((plugin) => plugin.id === id);
        if (target >= 0) draft.plugins[target] = patched;
        // 基础层不变式：强制启用并回归固定顺序（忽略禁用请求）。
        draft.plugins = ensureBaseLayerPlugins(draft.plugins);
      });
      sendJson(res, 200, state);
      return;
    }
    methodNotAllowed(['PATCH', 'DELETE']);
  }

  const settingsPluginMatch = SETTINGS_PLUGIN_ROUTE.exec(pathname);
  if (settingsPluginMatch) {
    const id = requirePluginId(settingsPluginMatch[1] ?? '');
    if (method === 'PATCH') {
      const body = await readJsonBody(req);
      if (!isPlainObject(body) || typeof body.enabled !== 'boolean') {
        throw new HttpError(400, 'enabled 必须是布尔值');
      }
      const enabled = body.enabled;
      const state = await store.updateState((draft) => {
        const existing = draft.settings.pluginSettings[id];
        draft.settings.pluginSettings[id] = {
          enabled,
          data: existing ? existing.data : {},
        };
      });
      sendJson(res, 200, state);
      return;
    }
    if (method === 'DELETE') {
      const exists = store.getState().plugins.some((plugin) => plugin.id === id);
      if (exists) throw new HttpError(400, '插件仍存在，不能删除其设置项');
      const state = await store.updateState((draft) => {
        delete draft.settings.pluginSettings[id];
        draft.settings.pluginOrder = draft.settings.pluginOrder.filter(
          (pluginId) => pluginId !== id,
        );
      });
      sendJson(res, 200, state);
      return;
    }
    methodNotAllowed(['PATCH', 'DELETE']);
  }

  if (pathname === '/api/nav') {
    if (method !== 'PUT') methodNotAllowed(['PUT']);
    const body = await readJsonBody(req);
    if (!isPlainObject(body) || !('nav' in body)) {
      throw new HttpError(400, '缺少 nav 字段');
    }
    const check = validateNavData(body.nav);
    if (!check.ok) {
      throw new HttpError(400, '导航数据校验失败', { details: check.errors });
    }
    const nav = check.value;
    if (byteLength(nav) > LIMITS.navDataBytes) {
      throw new HttpError(
        413,
        `导航数据超过 ${Math.floor(LIMITS.navDataBytes / 1024)}KB 上限`,
      );
    }
    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 200)
        : undefined;
    const snapshot = await store.writeSnapshot(
      'nav',
      store.getState().nav,
      reason ? `导航写入前（${reason}）` : '导航写入前自动快照',
    );
    await store.updateState((draft) => {
      draft.nav = nav;
    });
    sendJson(res, 200, { ok: true, snapshotId: snapshot.id });
    return;
  }

  if (pathname === '/api/snapshots') {
    if (method !== 'GET') methodNotAllowed(['GET']);
    const kindRaw = url.searchParams.get('kind');
    let kind: SnapshotKind | undefined;
    if (kindRaw !== null && kindRaw !== '') {
      if (!isSnapshotKind(kindRaw)) {
        throw new HttpError(400, 'kind 必须是 nav、config 或 import');
      }
      kind = kindRaw;
    }
    const limitRaw = url.searchParams.get('limit');
    let limit: number | undefined;
    if (limitRaw !== null && limitRaw !== '') {
      const parsed = Number(limitRaw);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new HttpError(400, 'limit 必须是正整数');
      }
      limit = parsed;
    }
    const snapshots = await store.listSnapshots(kind, limit);
    sendJson(res, 200, { ok: true, snapshots });
    return;
  }

  const snapshotRestoreMatch = SNAPSHOT_RESTORE_ROUTE.exec(pathname);
  if (snapshotRestoreMatch) {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const id = requireSnapshotId(snapshotRestoreMatch[1] ?? '');
    const snapshot = await store.readSnapshot(id);
    if (!snapshot) throw new HttpError(404, '快照不存在');
    const current = store.getState();
    const preRestorePayload =
      snapshot.meta.kind === 'nav' ? current.nav : current;
    await store.writeSnapshot(
      snapshot.meta.kind,
      preRestorePayload,
      `回滚前自动快照（${id}）`,
    );
    let state: ServerState;
    if (snapshot.meta.kind === 'nav') {
      const check = validateNavData(snapshot.payload);
      if (!check.ok) {
        throw new HttpError(409, '快照中的导航数据无效', { details: check.errors });
      }
      state = await store.updateState((draft) => {
        draft.nav = check.value;
      });
    } else {
      if (!isPlainObject(snapshot.payload)) {
        throw new HttpError(409, '快照内容不可用');
      }
      const normalized = normalizeServerState(snapshot.payload, options.version);
      state = await store.updateState((draft) => {
        draft.plugins = normalized.plugins;
        draft.settings = normalized.settings;
        draft.nav = normalized.nav;
      });
    }
    sendJson(res, 200, { ok: true, state });
    return;
  }

  const snapshotItemMatch = SNAPSHOT_ITEM_ROUTE.exec(pathname);
  if (snapshotItemMatch) {
    if (method !== 'GET') methodNotAllowed(['GET']);
    const id = requireSnapshotId(snapshotItemMatch[1] ?? '');
    const snapshot = await store.readSnapshot(id);
    if (!snapshot) throw new HttpError(404, '快照不存在');
    sendJson(res, 200, { ok: true, meta: snapshot.meta, payload: snapshot.payload });
    return;
  }

  if (pathname === '/api/settings/export') {
    if (method !== 'GET') methodNotAllowed(['GET']);
    sendJson(res, 200, buildSettingsPackage(store.getState(), new Date(nowOf(options))));
    return;
  }

  if (pathname === '/api/nav/export') {
    if (method !== 'GET') methodNotAllowed(['GET']);
    sendJson(res, 200, buildNavPackage(store.getState(), new Date(nowOf(options))));
    return;
  }

  if (pathname === '/api/settings/import') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const body = await readJsonBody(req);
    if (!isPlainObject(body) || !('package' in body)) {
      throw new HttpError(400, '缺少 package 字段');
    }
    const snapshot = await store.writeSnapshot('import', store.getState(), '导入设置前自动快照');
    const outcome = await applySettingsImport(deps, body.package);
    sendJson(res, 200, {
      ok: true,
      mode: 'settings',
      snapshotId: snapshot.id,
      missingPlugins: outcome.missingPlugins,
      warnings: outcome.warnings,
      state: outcome.state,
    });
    return;
  }

  if (pathname === '/api/nav/import') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const body = await readJsonBody(req);
    if (!isPlainObject(body) || !('package' in body)) {
      throw new HttpError(400, '缺少 package 字段');
    }
    const snapshot = await store.writeSnapshot('import', store.getState(), '导入导航前自动快照');
    const outcome = await applyNavImport(deps, body.package);
    sendJson(res, 200, {
      ok: true,
      mode: 'nav',
      snapshotId: snapshot.id,
      missingPlugins: outcome.missingPlugins,
      warnings: outcome.warnings,
      state: outcome.state,
    });
    return;
  }

  if (pathname === '/api/config/export') {
    if (method !== 'GET') methodNotAllowed(['GET']);
    sendJson(res, 200, buildConfigPackage(store.getState(), new Date(nowOf(options))));
    return;
  }

  if (pathname === '/api/config/import') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const outcome = await handleImport(deps, req);
    sendJson(res, 200, {
      ok: true,
      mode: outcome.mode,
      snapshotId: outcome.snapshotId,
      missingPlugins: outcome.missingPlugins,
      warnings: outcome.warnings,
      state: outcome.state,
    });
    return;
  }

  if (pathname === '/api/config/reset') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const before = store.getState();
    await store.writeSnapshot('config', before, '恢复默认配置前自动快照');
    const state = await store.updateState(() => createDefaultState(options.version));
    const retained = new Set(state.plugins.map((plugin) => plugin.id));
    await Promise.allSettled(
      before.plugins
        .map((plugin) => plugin.id)
        .filter((id) => !retained.has(id))
        .map((id) => store.deletePluginStorage(id)),
    );
    sendJson(res, 200, { ok: true, state });
    return;
  }

  throw new HttpError(404, '接口不存在');
}

function createRequestHandler(deps: AppDependencies): http.RequestListener {
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    applySecurityHeaders(req, res);
    try {
      await deps.ready;
      await routeRequest(deps, req, res);
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (error instanceof HttpError) {
        sendError(res, error.status, error.message, error.details, error.headers);
        return;
      }
      console.error('[server] 未处理错误：', error);
      sendError(res, 500, '服务器内部错误');
    }
  };
  return (req, res) => {
    void handle(req, res);
  };
}

/** 创建应用实例；`ready` 完成初始化后即可接收请求。 */
export function createApp(overrides: Partial<AppOptions> = {}): App {
  const options = resolveAppOptions(overrides);
  const store = new DataStore(options.dataDir, options.version, options.now);
  const auth = new AuthManager(store, options);
  const staticAssets = new StaticHandler(options.staticDir, options.embeddedAssets);
  const fetchImpl = options.fetchImpl ?? fetch;
  const repository = new RepositoryManager({
    dataDir: options.dataDir,
    ...(options.gitRunner ? { runner: options.gitRunner } : {}),
    ...(options.now ? { now: options.now } : {}),
  });
  const ready = store.init();
  // 避免未等待 ready 时出现 unhandled rejection；请求与 startServer 会各自报告。
  ready.catch(() => undefined);
  const deps: AppDependencies = {
    options,
    store,
    auth,
    staticAssets,
    repository,
    fetchImpl,
    ready,
  };
  const handler = createRequestHandler(deps);
  return {
    handler,
    ready,
    options,
    store,
    auth,
    close: async () => undefined,
  };
}

/** 读取环境变量配置并启动 HTTP 监听。 */
export async function startServer(overrides: Partial<AppOptions> = {}): Promise<ServerHandle> {
  const app = createApp(overrides);
  await app.ready;
  const server = http.createServer(app.handler);
  const { port, host } = app.options;
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = (): void => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
  const address = server.address();
  const actualPort =
    typeof address === 'object' && address !== null ? address.port : port;
  const displayHost = host === DEFAULT_HOST || host === '::' ? '127.0.0.1' : host;
  return {
    server,
    app,
    host,
    port: actualPort,
    url: `http://${displayHost}:${actualPort}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        // 浏览器/客户端可能保持长连接，兜底在 3s 后强制断开以完成优雅关闭。
        const timer = setTimeout(() => server.closeAllConnections(), 3_000);
        timer.unref();
        server.close((error) => {
          clearTimeout(timer);
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}

export { DEFAULT_HOST, DEFAULT_PORT };
export type { AppOptions, EmbeddedAssets };
