/**
 * `StartpageApi` 的浏览器实现。
 *
 * 统一约定：
 * - 所有请求 `credentials: 'same-origin'`，会话依赖同源 HttpOnly Cookie；
 * - 请求与响应均为 JSON（除图标代理，核心不直接调用）；
 * - 非登录请求返回 401 时通知宿主切换到登录流程；
 * - 失败响应 `{ ok: false, error, details? }` 转换为携带详情的 `ApiError`。
 */
import { API_ROUTES, ApiError } from '@shared';
import type {
  AuthState,
  BootstrapResponse,
  GlobalConfigPackage,
  ImportMode,
  ImportResult,
  MirrorResponse,
  NavPackage,
  NavPutResponse,
  PluginActionInvocation,
  PluginActionResult,
  PluginConfig,
  PluginEntry,
  PluginManifest,
  PluginStorageGetResponse,
  PluginStoragePutResponse,
  PluginUploadResponse,
  RepositoryInstallResponse,
  RepositoryPreviewResponse,
  ServerState,
  SettingsPackage,
  StartpageApi,
} from '@shared';

const JSON_HEADERS = { Accept: 'application/json' };
const JSON_BODY_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

export interface HttpStartpageApiOptions {
  /** 覆盖 fetch，便于测试与非浏览器环境。 */
  fetchImpl?: typeof fetch;
  /** API 前缀覆盖，默认同源。 */
  baseUrl?: string;
  /** 401 回调，宿主据此进入登录流程。 */
  onUnauthorized?: () => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

function readStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter((item): item is string => typeof item === 'string');
  return items.length > 0 ? items : undefined;
}

/** 服务端状态可能是裸 `ServerState`，也可能包在 `{ ok, state }` 中。 */
function unwrapServerState(payload: unknown): ServerState {
  if (isRecord(payload)) {
    if ('plugins' in payload && 'meta' in payload) return payload as unknown as ServerState;
    if ('state' in payload) return unwrapServerState(payload.state);
  }
  throw new ApiError('服务端返回的状态格式异常', 200);
}

function unwrapAuth(payload: unknown): AuthState {
  if (isRecord(payload)) {
    if (typeof payload.required === 'boolean' && typeof payload.authenticated === 'boolean') {
      return payload as unknown as AuthState;
    }
    if ('auth' in payload) return unwrapAuth(payload.auth);
  }
  throw new ApiError('服务端返回的鉴权状态格式异常', 200);
}

function unwrapConfigPackage(payload: unknown): GlobalConfigPackage {
  if (isRecord(payload)) {
    if ('plugins' in payload && 'data' in payload) return payload as unknown as GlobalConfigPackage;
    if ('package' in payload) return unwrapConfigPackage(payload.package);
  }
  throw new ApiError('服务端返回的配置包格式异常', 200);
}

function unwrapSettingsPackage(payload: unknown): SettingsPackage {
  if (isRecord(payload) && isRecord(payload.data) && isRecord(payload.data.settings)) {
    return payload as unknown as SettingsPackage;
  }
  if (isRecord(payload) && 'package' in payload) return unwrapSettingsPackage(payload.package);
  throw new ApiError('服务端返回的设置包格式异常', 200);
}

function unwrapNavPackage(payload: unknown): NavPackage {
  if (isRecord(payload) && isRecord(payload.data) && isRecord(payload.data.nav)) {
    return payload as unknown as NavPackage;
  }
  if (isRecord(payload) && 'package' in payload) return unwrapNavPackage(payload.package);
  throw new ApiError('服务端返回的导航包格式异常', 200);
}

function normalizeImportResult(payload: unknown, mode: ImportMode): ImportResult {
  if (isRecord(payload)) {
    const warnings = readStringArray(payload.warnings) ?? [];
    const missingPlugins = readStringArray(payload.missingPlugins) ?? [];
    const result: ImportResult = {
      ok: payload.ok === true,
      mode: payload.mode === 'nav' || payload.mode === 'full' ? payload.mode : mode,
      missingPlugins,
      warnings,
    };
    if (typeof payload.error === 'string') result.error = payload.error;
    return result;
  }
  return {
    ok: false,
    mode,
    missingPlugins: [],
    warnings: [],
    error: '服务端返回的导入结果格式异常',
  };
}

export class HttpStartpageApi implements StartpageApi {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private sessionGeneration = 0;
  private unauthorizedHandler: (() => void) | undefined;

  constructor(options: HttpStartpageApiOptions = {}) {
    const fetchImpl = options.fetchImpl ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') {
      throw new Error('当前环境不支持 fetch，无法创建 StartpageApi');
    }
    this.fetchImpl = fetchImpl.bind(globalThis) as typeof fetch;
    this.baseUrl = options.baseUrl?.replace(/\/$/, '') ?? '';
    this.unauthorizedHandler = options.onUnauthorized;
  }

  /** 运行期替换 401 回调（宿主构造后回填自身处理函数）。 */
  setUnauthorizedHandler(handler: (() => void) | undefined): void {
    this.unauthorizedHandler = handler;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    const generation = this.sessionGeneration;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        credentials: 'same-origin',
        headers: init.headers ?? JSON_HEADERS,
      });
    } catch (error) {
      throw new ApiError(`网络请求失败：${errorMessage(error)}`, 0);
    }

    // 登录接口的 401 表示本次密码验证失败，由表单显示响应中的原因。
    if (response.status === 401 && path.split('?', 1)[0] !== API_ROUTES.authLogin) {
      if (generation === this.sessionGeneration) this.unauthorizedHandler?.();
      throw new ApiError('未通过鉴权，请先登录', 401);
    }

    const text = await response.text();
    let payload: unknown;
    if (text.trim()) {
      try {
        payload = JSON.parse(text) as unknown;
      } catch {
        throw new ApiError('服务端响应不是合法 JSON', response.status);
      }
    }

    if (!response.ok) {
      const record = isRecord(payload) ? payload : {};
      const message =
        typeof record.error === 'string' && record.error
          ? record.error
          : `请求失败（HTTP ${response.status}）`;
      throw new ApiError(message, response.status, readStringArray(record.details));
    }

    return payload as T;
  }

  private jsonRequest<T>(path: string, method: string, body?: unknown): Promise<T> {
    const init: RequestInit = { method };
    if (body !== undefined) {
      init.headers = JSON_BODY_HEADERS;
      init.body = JSON.stringify(body);
    }
    return this.request<T>(path, init);
  }

  async bootstrap(): Promise<BootstrapResponse> {
    let payload: unknown;
    try {
      payload = await this.request<unknown>(`${API_ROUTES.bootstrap}?navPreview=1`);
    } catch (error) {
      // 新前端配旧服务端时回退；鉴权和网络错误仍按原流程处理。
      if (error instanceof ApiError && error.status === 404) return { auth: await this.authStatus() };
      throw error;
    }
    const auth = unwrapAuth(payload);
    if (!auth.authenticated) return { auth };
    return { auth, state: unwrapServerState(payload) };
  }

  async authStatus(): Promise<AuthState> {
    return unwrapAuth(await this.request<unknown>(`${API_ROUTES.authStatus}?navPreview=1`));
  }

  async login(password: string): Promise<AuthState> {
    const auth = unwrapAuth(await this.jsonRequest<unknown>(`${API_ROUTES.authLogin}?navPreview=1`, 'POST', { password }));
    if (auth.authenticated) ++this.sessionGeneration;
    return auth;
  }

  async logout(): Promise<void> {
    await this.jsonRequest<unknown>(API_ROUTES.authLogout, 'POST', {});
    ++this.sessionGeneration;
  }

  async setPassword(password: string): Promise<void> {
    await this.jsonRequest<unknown>(API_ROUTES.authPassword, 'POST', { password });
    ++this.sessionGeneration;
  }

  async getState(): Promise<ServerState> {
    return unwrapServerState(await this.request<unknown>(API_ROUTES.state));
  }

  async putPlugins(plugins: PluginEntry[]): Promise<ServerState> {
    return unwrapServerState(
      await this.jsonRequest<unknown>(API_ROUTES.plugins, 'PUT', { plugins }),
    );
  }

  async patchPlugin(
    id: string,
    patch: { enabled?: boolean; entry?: string; manifest?: PluginManifest },
  ): Promise<ServerState> {
    return unwrapServerState(
      await this.jsonRequest<unknown>(API_ROUTES.plugin(id), 'PATCH', patch),
    );
  }

  async deletePlugin(id: string): Promise<ServerState> {
    return unwrapServerState(
      await this.jsonRequest<unknown>(API_ROUTES.plugin(id), 'DELETE'),
    );
  }

  async putPluginConfig(id: string, config: PluginConfig, secrets?: PluginConfig): Promise<ServerState> {
    const body = secrets !== undefined ? { config, secrets } : { config };
    return unwrapServerState(
      await this.jsonRequest<unknown>(API_ROUTES.pluginConfig(id), 'PUT', body),
    );
  }

  async getPluginSecrets(id: string): Promise<PluginConfig> {
    const result = await this.request<{ secrets: PluginConfig }>(API_ROUTES.pluginSecrets(id));
    return result.secrets;
  }

  async invokePluginAction(
    id: string,
    invocation: PluginActionInvocation,
  ): Promise<PluginActionResult> {
    const payload = await this.jsonRequest<unknown>(API_ROUTES.pluginAction(id), 'POST', invocation);
    if (isRecord(payload)) return payload as PluginActionResult;
    return { ok: true };
  }

  async reloadBackend(id: string): Promise<void> {
    await this.jsonRequest(API_ROUTES.backendReload(id), 'POST', {});
  }

  async patchPluginSettings(id: string, patch: { enabled: boolean }): Promise<ServerState> {
    return unwrapServerState(
      await this.jsonRequest<unknown>(API_ROUTES.settingsPlugin(id), 'PATCH', patch),
    );
  }

  async deletePluginSettings(id: string): Promise<ServerState> {
    return unwrapServerState(
      await this.jsonRequest<unknown>(API_ROUTES.settingsPlugin(id), 'DELETE'),
    );
  }

  async getPluginStorage(id: string): Promise<PluginStorageGetResponse> {
    const payload = await this.request<unknown>(API_ROUTES.pluginStorage(id));
    if (isRecord(payload) && payload.ok === true && isRecord(payload.data)) {
      return payload as unknown as PluginStorageGetResponse;
    }
    throw new ApiError('服务端返回的插件私有数据格式异常', 200);
  }

  async putPluginStorage(id: string, data: PluginConfig): Promise<PluginStoragePutResponse> {
    const payload = await this.jsonRequest<unknown>(API_ROUTES.pluginStorage(id), 'PUT', { data });
    if (isRecord(payload) && payload.ok === true && typeof payload.updatedAt === 'string') {
      return payload as unknown as PluginStoragePutResponse;
    }
    throw new ApiError('服务端返回的插件私有数据写入结果异常', 200);
  }

  async putNav(nav: unknown, baseNav?: unknown): Promise<NavPutResponse> {
    const payload = await this.jsonRequest<unknown>(API_ROUTES.nav, 'PUT', { nav, baseNav });
    if (isRecord(payload) && typeof payload.ok === 'boolean') {
      return payload as unknown as NavPutResponse;
    }
    throw new ApiError('服务端未确认导航数据已保存', 200);
  }

  async mirrorPlugin(source: string): Promise<MirrorResponse> {
    const payload = await this.jsonRequest<unknown>(API_ROUTES.pluginMirror, 'POST', { source });
    if (isRecord(payload) && typeof payload.ok === 'boolean') {
      return payload as unknown as MirrorResponse;
    }
    return { ok: false, error: '服务端返回的镜像结果格式异常' };
  }

  async previewRepository(source: string): Promise<RepositoryPreviewResponse> {
    const payload = await this.jsonRequest<unknown>(API_ROUTES.pluginRepositoryPreview, 'POST', {
      source,
    });
    if (isRecord(payload) && payload.ok === true && typeof payload.token === 'string') {
      return payload as unknown as RepositoryPreviewResponse;
    }
    throw new ApiError('服务端返回的仓库预览格式异常', 200);
  }

  async installRepositoryPlugins(
    token: string,
    plugins: string[],
  ): Promise<RepositoryInstallResponse> {
    const payload = await this.jsonRequest<unknown>(API_ROUTES.pluginRepositoryInstall, 'POST', {
      token,
      plugins,
    });
    if (isRecord(payload) && payload.ok === true && Array.isArray(payload.plugins)) {
      return payload as unknown as RepositoryInstallResponse;
    }
    throw new ApiError('服务端返回的仓库安装格式异常', 200);
  }

  async uploadPluginArchive(file: Blob | Uint8Array, filename: string): Promise<PluginUploadResponse> {
    const body: BodyInit = file instanceof Uint8Array ? new Blob([new Uint8Array(file)]) : file;
    const contentType = file instanceof Blob && file.type ? file.type : 'application/octet-stream';
    const payload = await this.request<unknown>(API_ROUTES.pluginUpload, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': contentType,
        'X-Filename': encodeURIComponent(filename || 'plugin-archive.zip'),
      },
      body,
    });
    if (isRecord(payload) && payload.ok === true && Array.isArray(payload.plugins)) {
      return payload as unknown as PluginUploadResponse;
    }
    throw new ApiError('服务端返回的压缩包解析结果格式异常', 200);
  }

  async exportConfig(): Promise<GlobalConfigPackage> {
    return unwrapConfigPackage(await this.request<unknown>(API_ROUTES.configExport));
  }

  async importConfig(pkg: GlobalConfigPackage, mode: ImportMode): Promise<ImportResult> {
    const payload = await this.jsonRequest<unknown>(API_ROUTES.configImport, 'POST', {
      mode,
      package: pkg,
    });
    return normalizeImportResult(payload, mode);
  }

  async resetConfig(): Promise<ServerState> {
    return unwrapServerState(
      await this.jsonRequest<unknown>(API_ROUTES.configReset, 'POST', {}),
    );
  }

  async exportSettings(): Promise<SettingsPackage> {
    return unwrapSettingsPackage(await this.request<unknown>(API_ROUTES.settingsExport));
  }

  async importSettings(pkg: unknown): Promise<ImportResult> {
    const payload = await this.jsonRequest<unknown>(API_ROUTES.settingsImport, 'POST', {
      package: pkg,
    });
    return normalizeImportResult(payload, 'full');
  }

  async exportNav(): Promise<NavPackage> {
    return unwrapNavPackage(await this.request<unknown>(API_ROUTES.navExport));
  }

  async importNav(pkg: unknown): Promise<ImportResult> {
    const payload = await this.jsonRequest<unknown>(API_ROUTES.navImport, 'POST', {
      package: pkg,
    });
    return normalizeImportResult(payload, 'nav');
  }
}

/** 创建默认（同源）HTTP 客户端。 */
export function createStartpageApi(options: HttpStartpageApiOptions = {}): HttpStartpageApi {
  return new HttpStartpageApi(options);
}
