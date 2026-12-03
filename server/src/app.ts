/**
 * HTTP 应用：路由、鉴权门禁与全部 REST 接口实现。
 *
 * 对外入口：`createApp(options)` 返回可挂到任意 `node:http` 服务器的处理器；
 * `startServer(options)` 读取环境变量并直接监听。
 */
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { isDeepStrictEqual } from 'node:util';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  APP_NAME,
  applyPluginOrder,
  buildConfigPackage,
  buildNavPackage,
  buildSettingsPackage,
  createDefaultState,
  derivePluginOrder,
  ensureBaseLayerPlugins,
  isBaseLayerPlugin,
  isPlainObject,
  mergePluginInfo,
  normalizeNavData,
  normalizePlugins,
  normalizeServerState,
  normalizeSettingsData,
  pluginInfoFromManifest,
  validateConfigPackage,
  validateManifest,
  validateNavData,
  validateNavPackage,
  validateSettingsPackage,
} from '@shared';
import type {
  AuthState,
  GlobalConfigPackage,
  ImportMode,
  NavData,
  PluginActionInvocation,
  PluginActionPlacement,
  PluginConfig,
  PluginEntry,
  PluginInfo,
  PluginManifest,
  ServerState,
  UploadedPluginCandidate,
} from '@shared';
import { MAX_ARCHIVE_BYTES, inspectPluginArchive } from './archive';
import { AuthManager, buildClearSessionCookie, buildSessionCookie } from './auth';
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
  extractMultipartFile,
  extractSessionToken,
  readBinaryBody,
  readJsonBody,
  sendBytes,
  sendError,
  sendJson,
} from './http';
import { proxyIcon } from './icons';
import { isRemoteHttpSource, isSafeSameOriginEntry, mirrorPlugin } from './mirror';
import { RepositoryManager } from './repository';
import { DataStore } from './store';
import { BackendPlugins } from './backend-plugins';
import { StaticHandler } from './static';
import type { EmbeddedAssets } from './types';
import { randomHex, sha256Hex } from './util';

const PLUGIN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const PLUGIN_ASSET_ROUTE = /^\/api\/plugins\/assets\/([^/]+)$/;
const PLUGIN_CONFIG_ROUTE = /^\/api\/plugins\/([^/]+)\/config$/;
const PLUGIN_STORAGE_ROUTE = /^\/api\/plugins\/([^/]+)\/storage$/;
const PLUGIN_ITEM_ROUTE = /^\/api\/plugins\/([^/]+)$/;
const SETTINGS_PLUGIN_ROUTE = /^\/api\/settings\/plugins\/([^/]+)$/;
const PLUGIN_SECRETS_ROUTE = /^\/api\/plugins\/([^/]+)\/secrets$/;
const PLUGIN_ACTION_ROUTE = /^\/api\/plugins\/([^/]+)\/action$/;
const BACKEND_RELOAD_ROUTE = /^\/api\/plugins\/([^/]+)\/backend-reload$/;
const BACKEND_ROUTE = /^\/api\/plugins\/([^/]+)\/backend\/(.*)$/;

interface AppDependencies {
  options: AppOptions;
  store: DataStore;
  backend: BackendPlugins;
  auth: AuthManager;
  staticAssets: StaticHandler;
  repository: RepositoryManager;
  fetchImpl: typeof fetch;
  navPreviewSalt: string;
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

async function readPassword(req: IncomingMessage): Promise<string> {
  const body = await readJsonBody(req);
  if (!isPlainObject(body) || typeof body.password !== 'string' || !body.password.length) {
    throw new HttpError(400, 'password 必须是非空字符串');
  }
  return body.password;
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
    if (item.backend !== undefined && (typeof item.backend !== 'string' || !item.backend.trim())) errors.push(`plugins[${index}].backend 必须是非空文件路径`);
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
  if ('backend' in body) {
    if (typeof body.backend !== 'string' || !body.backend.trim()) throw new HttpError(400, 'backend 必须是非空文件路径');
    next.backend = body.backend;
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
  entry?: string;
  backend?: string;
  manifest?: PluginManifest;
  info?: PluginInfo;
}

function parsePluginConfig(raw: unknown): PluginConfig {
  if (!isPlainObject(raw)) throw new HttpError(400, 'config 必须是对象');
  return raw as PluginConfig;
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
  // 重新镜像的内容发生变化时，导入包里的旧清单不能授予新脚本预登录执行权。
  function importedEntry(entry: PluginEntry, resolved?: string): PluginEntry {
    if (!entry.enabled || !entry.manifest?.identifiers.includes('login') || (resolved && entry.entry === resolved)) return entry;
    warnings.push(`登录插件 ${entry.id} 的镜像未能验证与导出时一致，已禁用，请核实后再启用`);
    return { ...entry, enabled: false };
  }
  for (const entry of pkg.plugins) {
    const source = entry.source;
    // git 来源按记录的仓库与路径重新拉取，不能当作单文件脚本镜像。
    if (entry.origin?.kind === 'git' && entry.origin.repo) {
      try {
        const ref = entry.origin.ref;
        const repoSource = ref ? `${entry.origin.repo}#${ref}` : entry.origin.repo;
        const origin = entry.origin;
        const restored = await deps.repository.withRepository(repoSource, async (repository, plugins) => {
          const target = plugins.find(item => item.id === entry.id && (!origin.path || item.entryPath === origin.path));
          if (!target) throw new Error('仓库中未找到该插件');
          const asset = target.file ? await deps.store.savePluginAssetStream(createReadStream(target.file)) : undefined;
          const backend = target.backendPath ? await deps.store.saveBackendPluginTree(target.repositoryRoot, target.backendPath, `${origin.repo}:${repository.commit}:${target.backendPath}`) : undefined;
          return {
            ...importedEntry(entry, asset?.entry),
            ...(asset ? { entry: asset.entry } : {}),
            ...(backend ? { backend } : {}),
            ...(Object.keys(target.info).length ? { info: target.info } : {}),
            origin: { ...origin, commit: repository.commit },
          };
        });
        nextPlugins.push(restored);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        missingPlugins.push(entry.id);
        warnings.push(`插件 ${entry.id} 从仓库重新拉取失败：${message}，已保留占位`);
        nextPlugins.push(importedEntry(entry));
      }
      continue;
    }
    if (entry.origin?.kind === 'upload') {
      const assetName = entry.entry?.startsWith('/api/plugins/assets/')
        ? entry.entry.slice('/api/plugins/assets/'.length)
        : undefined;
      const clientOk = !entry.entry || (assetName ? Boolean(await deps.store.locatePluginAsset(assetName)) : isSafeSameOriginEntry(entry.entry));
      const backendOk = !entry.backend || Boolean((await stat(entry.backend).catch(() => undefined))?.isFile());
      if (clientOk && backendOk) {
        nextPlugins.push(entry);
      } else {
        missingPlugins.push(entry.id);
        warnings.push(`插件 ${entry.id} 为本地上传插件且本地文件缺失，请重新上传压缩包恢复`);
        nextPlugins.push(importedEntry(entry));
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
        nextPlugins.push({ ...importedEntry(entry, mirrored.entry), entry: mirrored.entry });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        missingPlugins.push(entry.id);
        warnings.push(`插件 ${entry.id} 重新镜像失败：${message}，已保留占位`);
        nextPlugins.push({
          id: entry.id,
          enabled: importedEntry(entry).enabled,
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

  const normalizedPlugins = ensureBaseLayerPlugins(normalizePlugins(nextPlugins));
  const disabledSettings = new Set(pkg.disabledPluginSettings);
  const settings = normalizeSettingsData(
    {
      version: 1,
      pluginOrder: derivePluginOrder(normalizedPlugins),
      pluginSettings: Object.fromEntries(
        Object.entries(pkg.pluginConfigs).map(([id, data]) => [id, { enabled: !disabledSettings.has(id), data }]),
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
  const state = await deps.store.updateState((draft) => {
    draft.nav = nav;
  });
  return { state, missingPlugins: [], warnings };
}

async function handleImport(deps: AppDependencies, req: IncomingMessage): Promise<ImportOutcome & { mode: ImportMode }> {
  const body = await readJsonBody(req);
  if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是对象');
  const mode = body.mode;
  if (mode !== 'full' && mode !== 'nav') {
    throw new HttpError(400, "mode 必须是 'full' 或 'nav'");
  }
  if (!('package' in body)) throw new HttpError(400, '缺少 package 字段');
  const outcome = await applyImport(deps, mode, body.package);
  return { ...outcome, mode };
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
  const withPreviewScope = (state: AuthState, session: string | null) =>
    state.authenticated && url.searchParams.get('navPreview') === '1'
      ? { ...state, navPreviewScope: sha256Hex(`${deps.navPreviewSalt}:${state.required ? session : 'public'}`) }
      : state;

  if (!pathname.startsWith('/api')) {
    if (method !== 'GET' && method !== 'HEAD') methodNotAllowed(['GET', 'HEAD']);
    await deps.staticAssets.serve(req, res, pathname, async () => {
      const session = await auth.authState(token);
      return { protectedPage: session.required, ...(session.authenticated ? store.getIndexAppearance() : {}) };
    });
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

  if (pathname === '/api/auth/status' || pathname === '/api/bootstrap') {
    if (method !== 'GET') methodNotAllowed(['GET']);
    const current = await auth.authState(token);
    const status = current.authenticated
      ? withPreviewScope(current, token)
      : { ...current, loginPlugins: store.getLoginPlugins() };
    if (pathname === '/api/bootstrap') {
      sendJson(res, 200, current.authenticated ? { auth: status, state: store.getState() } : { auth: status });
    } else {
      sendJson(res, 200, status);
    }
    return;
  }

  if (pathname === '/api/auth/login') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const password = await readPassword(req);
    const current = await auth.authState(token);
    if (!current.required) {
      sendJson(res, 200, { ok: true, auth: withPreviewScope(current, null) });
      return;
    }
    const result = await auth.login(password);
    if (!result.ok) throw new HttpError(401, result.error);
    sendJson(
      res,
      200,
      { ok: true, auth: withPreviewScope(result.auth, result.token) },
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
    const controller = new AbortController();
    const abort = () => controller.abort();
    res.once('close', abort);
    try {
      const result = await proxyIcon(store, url.searchParams.get('url'), deps.fetchImpl, undefined, controller.signal);
      res.writeHead(200, {
        'Content-Type': result.contentType,
        'Cache-Control': 'public, max-age=86400',
        'X-Icon-Cache': result.cached ? 'HIT' : 'MISS',
      });
      await pipeline(result.data, res, { signal: controller.signal });
    } finally {
      res.off('close', abort);
    }
    return;
  }

  // 只有已启用登录候选的精确镜像入口允许匿名 GET；其余请求沿用同一鉴权门禁。
  const pluginAssetMatch = PLUGIN_ASSET_ROUTE.exec(pathname);
  const authState = await auth.authState(token);
  if (!authState.authenticated && !(pluginAssetMatch && method === 'GET' && rawUrl === pathname &&
      store.getLoginPlugins().some(plugin => plugin.entry === pathname))) {
    throw new HttpError(401, '未通过鉴权');
  }

  const settingsAsset = /^\/api\/settings\/assets\/([a-f0-9]{64})$/.exec(pathname);
  if (settingsAsset) {
    if (method !== 'GET' && method !== 'HEAD') methodNotAllowed(['GET', 'HEAD']);
    const hash = settingsAsset[1];
    const etag = `"${hash}"`;
    const unchanged = req.headers['if-none-match']?.split(',').some((entry) =>
      ['*', etag, `W/${etag}`].includes(entry.trim()),
    );
    const asset = await store.readSettingsAsset(hash, method === 'GET' && !unchanged);
    if (!asset) throw new HttpError(404, '设置图片不存在');
    const headers = {
      'Cache-Control': 'private, no-cache',
      'Content-Security-Policy': "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'Content-Disposition': 'attachment',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      ETag: etag,
    };
    if (unchanged) {
      res.writeHead(304, headers);
      res.end();
    } else {
      res.writeHead(200, { ...headers, 'Content-Type': asset.type, 'Content-Length': asset.size });
      res.end(asset.bytes);
    }
    return;
  }

  if (pathname === '/api/auth/password') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const password = await readPassword(req);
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

  const pluginSecretsMatch = PLUGIN_SECRETS_ROUTE.exec(pathname);
  if (pluginSecretsMatch) {
    const id = requirePluginId(pluginSecretsMatch[1] ?? '');
    const entry = store.getState().plugins.find(plugin => plugin.id === id);
    if (!entry) throw new HttpError(404, `插件不存在：${id}`);
    if (method === 'GET') {
      sendJson(res, 200, { ok: true, secrets: await store.readPluginSecrets(id) });
      return;
    }
    if (method === 'PUT') {
      const body = await readJsonBody(req);
      if (!isPlainObject(body) || !isPlainObject(body.secrets)) throw new HttpError(400, 'secrets 必须是对象');
      await store.writePluginSecrets(id, body.secrets as PluginConfig);
      await deps.backend.sync();
      sendJson(res, 200, { ok: true });
      return;
    }
    methodNotAllowed(['GET', 'PUT']);
  }
  const backendReloadMatch = BACKEND_RELOAD_ROUTE.exec(pathname);
  if (backendReloadMatch) {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const id = requirePluginId(backendReloadMatch[1] ?? '');
    if (!store.getState().plugins.some(plugin => plugin.id === id && plugin.backend)) throw new HttpError(404, '后端插件不存在');
    await deps.backend.reload(id);
    sendJson(res, 200, { ok: true, runtime: deps.backend.status(id) });
    return;
  }
  const pluginActionMatch = PLUGIN_ACTION_ROUTE.exec(pathname);
  if (pluginActionMatch) {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const id = requirePluginId(pluginActionMatch[1] ?? '');
    const entry = store.getState().plugins.find(plugin => plugin.id === id);
    if (!entry) throw new HttpError(404, `插件不存在：${id}`);
    if (!entry.backend) throw new HttpError(404, '插件未提供服务端动作处理能力');
    const body = await readJsonBody(req);
    if (!isPlainObject(body) || typeof body.actionId !== 'string' || !body.actionId.trim()) {
      throw new HttpError(400, 'actionId 必须是非空字符串');
    }
    const placement = (
      typeof body.placement === 'string' && body.placement.trim()
        ? body.placement.trim()
        : 'settings-footer'
    ) as PluginActionPlacement | 'settings-field';
    const invocation: PluginActionInvocation = {
      actionId: body.actionId.trim(),
      placement,
      ...(isPlainObject(body.draft) ? { draft: body.draft as PluginConfig } : {}),
      ...(typeof body.fieldKey === 'string' && body.fieldKey.trim() ? { fieldKey: body.fieldKey.trim() } : {}),
    };
    await deps.backend.sync();
    const result = await deps.backend.invokeAction(id, invocation);
    if (!result) throw new HttpError(404, '插件未注册该服务端动作');
    sendJson(res, 200, result);
    return;
  }
  const backendMatch = BACKEND_ROUTE.exec(pathname);
  if (backendMatch) {
    await deps.backend.sync();
    const id = requirePluginId(backendMatch[1] ?? '');
    if (!await deps.backend.handle(id, req, res, url, backendMatch[2] ?? '')) throw new HttpError(404, '插件接口不存在');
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

  if (pathname === '/api/plugins/upload') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const rawBody = await readBinaryBody(req, MAX_ARCHIVE_BYTES);
    const contentType = String(req.headers['content-type'] ?? '');
    let archiveBuffer = rawBody;
    let filename: string | undefined;

    if (contentType.toLowerCase().startsWith('multipart/form-data')) {
      const extracted = extractMultipartFile(rawBody, contentType);
      archiveBuffer = extracted.buffer;
      filename = extracted.filename;
    } else {
      const headerName = req.headers['x-filename'];
      const rawName = Array.isArray(headerName)
        ? headerName[0]
        : headerName ?? url.searchParams.get('filename') ?? undefined;
      if (rawName) {
        try {
          filename = decodeURIComponent(rawName);
        } catch {
          filename = rawName;
        }
      }
    }

    const result = await inspectPluginArchive(
      { dataDir: options.dataDir, buffer: archiveBuffer, filename },
      async (archive) => {
        const state = store.getState();
        const plugins: UploadedPluginCandidate[] = [];
        for (const plugin of archive.plugins) {
          const asset = plugin.file
            ? await store.savePluginAssetStream(createReadStream(plugin.file), { rejectEmpty: true })
            : undefined;
          const backend = plugin.backendPath
            ? await store.saveBackendPluginTree(
                plugin.repositoryRoot,
                plugin.backendPath,
                `upload:${archive.archiveHash}:${plugin.backendPath}`,
              )
            : undefined;
          let backendManifest: PluginManifest | undefined;
          if (backend) {
            try {
              backendManifest = await deps.backend.readManifest(backend);
            } catch (error) {
              throw new HttpError(
                400,
                `后端插件解析失败：${error instanceof Error ? error.message : String(error)}`,
              );
            }
            if (plugin.id && backendManifest.id !== plugin.id) {
              throw new HttpError(
                400,
                `后端插件清单 ID 为 ${backendManifest.id}，与声明的 ${plugin.id} 不一致`,
              );
            }
          }
          const resolvedId = plugin.id ?? backendManifest?.id;
          const mergedInfo = mergePluginInfo(pluginInfoFromManifest(backendManifest), plugin.info) ?? {};
          const installed = resolvedId
            ? state.plugins.find((entry) => entry.id === resolvedId)
            : undefined;
          const installedVersion = installed
            ? installed.manifest?.version ?? installed.info?.version
            : undefined;
          plugins.push({
            ...(resolvedId ? { id: resolvedId } : {}),
            entryPath: plugin.entryPath,
            ...(asset ? { entry: asset.entry } : {}),
            ...(backend ? { backend } : {}),
            ...(backendManifest ? { manifest: backendManifest } : {}),
            info: mergedInfo,
            installed: Boolean(installed),
            ...(installedVersion ? { installedVersion } : {}),
            updateAvailable:
              installedVersion !== undefined
                ? compareVersions(mergedInfo.version, installedVersion) > 0
                : false,
          });
        }
        return {
          archiveName: archive.archiveName,
          archiveHash: archive.archiveHash,
          ...(archive.name ? { name: archive.name } : {}),
          ...(archive.description ? { description: archive.description } : {}),
          plugins,
        };
      },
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
    const plugins = await deps.repository.resolve(body.token, body.plugins, async resolution => {
      const installed: RepositoryInstallPluginItem[] = [];
      for (const plugin of resolution.plugins) {
        const asset = plugin.file ? await store.savePluginAssetStream(createReadStream(plugin.file)) : undefined;
        const backend = plugin.backendPath ? await store.saveBackendPluginTree(plugin.repositoryRoot, plugin.backendPath, `${resolution.repository.url}:${resolution.repository.commit}:${plugin.backendPath}`) : undefined;
        const manifest = !asset && backend ? await deps.backend.readManifest(backend) : undefined;
        installed.push({
          id: plugin.id,
          entryPath: plugin.entryPath,
          ...(asset ? { entry: asset.entry } : {}),
          ...(backend ? { backend } : {}),
          ...(manifest ? { manifest } : {}),
          ...(Object.keys(plugin.info).length > 0 ? { info: plugin.info } : {}),
        });
      }
      return installed;
    });
    sendJson(res, 200, { ok: true, plugins });
    return;
  }

  if (pathname === '/api/plugins') {
    if (method !== 'PUT') methodNotAllowed(['PUT']);
    const body = await readJsonBody(req);
    if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是对象');
    // 基础层插件始终存在并固定在最底层（保留启用/禁用状态）；扩展插件按传入顺序写入 pluginOrder。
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
    await deps.backend.sync();
    sendJson(res, 200, state);
    return;
  }

  if (pluginAssetMatch) {
    if (method !== 'GET') methodNotAllowed(['GET']);
    const fileName = decodeRouteParam(pluginAssetMatch[1] ?? '');
    const asset = await store.locatePluginAsset(fileName);
    if (!asset) throw new HttpError(404, '插件资源不存在');
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Content-Length': String(asset.size),
      'Cache-Control': 'private, no-store',
    });
    await pipeline(createReadStream(asset.file), res);
    return;
  }

  const pluginConfigMatch = PLUGIN_CONFIG_ROUTE.exec(pathname);
  if (pluginConfigMatch) {
    if (method !== 'PUT') methodNotAllowed(['PUT']);
    const id = requirePluginId(pluginConfigMatch[1] ?? '');
    const body = await readJsonBody(req);
    if (!isPlainObject(body)) throw new HttpError(400, '请求体必须是对象');
    const config = parsePluginConfig(body.config);
    if ('secrets' in body) {
      if (!isPlainObject(body.secrets)) throw new HttpError(400, 'secrets 必须是对象');
      await store.writePluginSecrets(id, body.secrets as PluginConfig);
    }
    const state = await store.updateState((draft) => {
      const existing = draft.settings.pluginSettings[id];
      draft.settings.pluginSettings[id] = {
        enabled: existing ? existing.enabled : true,
        data: config,
      };
    });
    await deps.backend.sync();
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
      await store.deletePluginSecrets(id);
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
        // 基础层不变式：保持固定底层存在，保留用户的启用/禁用状态。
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
      await store.deletePluginSecrets(id);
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
    await store.updateState((draft) => {
      if ('baseNav' in body && !isDeepStrictEqual(body.baseNav, draft.nav)) {
        throw new HttpError(409, '导航数据已被其他操作修改，请重新保存');
      }
      draft.nav = nav;
    });
    sendJson(res, 200, { ok: true });
    return;
  }

  if (pathname === '/api/settings/export') {
    if (method !== 'GET') methodNotAllowed(['GET']);
    sendJson(res, 200, buildSettingsPackage(await store.getPortableState(), new Date(nowOf(options))));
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
    const outcome = await applySettingsImport(deps, body.package);
    sendJson(res, 200, {
      ok: true,
      mode: 'settings',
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
    const outcome = await applyNavImport(deps, body.package);
    sendJson(res, 200, {
      ok: true,
      mode: 'nav',
      missingPlugins: outcome.missingPlugins,
      warnings: outcome.warnings,
      state: outcome.state,
    });
    return;
  }

  if (pathname === '/api/config/export') {
    if (method !== 'GET') methodNotAllowed(['GET']);
    sendJson(res, 200, buildConfigPackage(await store.getPortableState(), new Date(nowOf(options))));
    return;
  }

  if (pathname === '/api/config/import') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const outcome = await handleImport(deps, req);
    sendJson(res, 200, {
      ok: true,
      mode: outcome.mode,
      missingPlugins: outcome.missingPlugins,
      warnings: outcome.warnings,
      state: outcome.state,
    });
    return;
  }

  if (pathname === '/api/config/reset') {
    if (method !== 'POST') methodNotAllowed(['POST']);
    const before = store.getState();
    const state = await store.updateState(() => createDefaultState(options.version));
    const retained = new Set(state.plugins.map((plugin) => plugin.id));
    const removedIds = before.plugins.map(plugin => plugin.id).filter(id => !retained.has(id));
    const results = await Promise.allSettled(removedIds.map(async id => {
      await Promise.all([store.deletePluginStorage(id), store.deletePluginSecrets(id)]);
    }));
    const failed = removedIds.filter((_, index) => results[index].status === 'rejected');
    if (failed.length) {
      throw new HttpError(500, `设置已恢复默认，但以下插件的私有数据未能清除：${failed.join('、')}。请刷新页面并检查数据目录。`);
    }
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
  const backend = new BackendPlugins(store);
  store.onStateChange = () => { void backend.sync(); };
  const auth = new AuthManager(store, options);
  const staticAssets = new StaticHandler(options.staticDir, options.embeddedAssets);
  const fetchImpl = options.fetchImpl ?? fetch;
  const repository = new RepositoryManager({
    dataDir: options.dataDir,
    ...(options.gitRunner ? { runner: options.gitRunner } : {}),
  });
  const ready = store.init().then(() => backend.sync());
  // 避免未等待 ready 时出现 unhandled rejection；请求与 startServer 会各自报告。
  ready.catch(() => undefined);
  const deps: AppDependencies = {
    options,
    store,
    backend,
    auth,
    navPreviewSalt: randomHex(16),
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
    close: () => backend.close(),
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
          else void app.close().then(resolve, reject);
        });
      }),
  };
}

export { DEFAULT_HOST, DEFAULT_PORT };
export type { AppOptions, EmbeddedAssets };
