/**
 * 服务端 REST 接口契约。
 *
 * 约定：
 * - 全部接口以 `/api` 为前缀，请求与响应均为 JSON（图标代理除外）。
 * - `bootstrap` 只向已通过鉴权的会话返回业务状态；普通受保护接口未通过鉴权时返回 401。
 * - 失败响应统一为 `{ ok: false, error: string, details?: string[] }`。
 */
import type {
  AuthState,
  GlobalConfigPackage,
  ImportMode,
  ImportResult,
  PluginConfig,
  PluginEntry,
  PluginInfo,
  PluginManifest,
  RepositoryCandidate,
  RepositoryMeta,
  ServerState,
  UploadedPluginCandidate,
} from './types';

export const API_ROUTES = {
  bootstrap: '/api/bootstrap',
  health: '/api/health',
  authStatus: '/api/auth/status',
  authLogin: '/api/auth/login',
  authLogout: '/api/auth/logout',
  authPassword: '/api/auth/password',
  state: '/api/state',
  plugins: '/api/plugins',
  plugin: (id: string) => `/api/plugins/${encodeURIComponent(id)}`,
  pluginConfig: (id: string) => `/api/plugins/${encodeURIComponent(id)}/config`,
  pluginSecrets: (id: string) => `/api/plugins/${encodeURIComponent(id)}/secrets`,
  pluginAction: (id: string) => `/api/plugins/${encodeURIComponent(id)}/action`,
  backendReload: (id: string) => `/api/plugins/${encodeURIComponent(id)}/backend-reload`,
  backendRoute: (id: string, route: string) => `/api/plugins/${encodeURIComponent(id)}/backend/${route.replace(/^\/+/, '')}`,
  pluginStorage: (id: string) => `/api/plugins/${encodeURIComponent(id)}/storage`,
  pluginMirror: '/api/plugins/mirror',
  pluginUpload: '/api/plugins/upload',
  pluginRepositoryPreview: '/api/plugins/repository/preview',
  pluginRepositoryInstall: '/api/plugins/repository/install',
  pluginAsset: (file: string) => `/api/plugins/assets/${encodeURIComponent(file)}`,
  nav: '/api/nav',
  configExport: '/api/config/export',
  configImport: '/api/config/import',
  configReset: '/api/config/reset',
  settingsPlugin: (id: string) => `/api/settings/plugins/${encodeURIComponent(id)}`,
  settingsExport: '/api/settings/export',
  settingsImport: '/api/settings/import',
  navExport: '/api/nav/export',
  navImport: '/api/nav/import',
  iconProxy: (url: string) => `/api/icons/proxy?url=${encodeURIComponent(url)}`,
} as const;

export interface BootstrapResponse {
  auth: AuthState;
  /** 仅在服务端确认当前会话可访问时返回。 */
  state?: ServerState;
}

export interface HealthResponse {
  ok: true;
  name: string;
  version: string;
  auth: AuthState;
}

export interface LoginRequest {
  password: string;
}

/** 登录成功返回的只是鉴权状态，业务状态由 `/api/state` 单独获取。 */
export interface LoginResponse {
  ok: true;
  auth: AuthState;
}

export interface SetPasswordRequest {
  password: string;
}

export interface PluginsPutRequest {
  plugins: PluginEntry[];
}

export interface PluginPatchRequest {
  enabled?: boolean;
  entry?: string;
  manifest?: PluginManifest;
}

export interface PluginConfigPutRequest {
  config: PluginConfig;
  /** 仅包含 `secret: true` 字段的服务端私有配置；省略时保留现有敏感字段。 */
  secrets?: PluginConfig;
}

/** 插件私有数据读取响应；未保存过时 `data` 为空映射。 */
export interface PluginStorageGetResponse {
  ok: true;
  data: PluginConfig;
  updatedAt?: string;
}

export interface PluginStoragePutRequest {
  data: PluginConfig;
}

export interface PluginStoragePutResponse {
  ok: true;
  updatedAt: string;
}

export interface NavPutRequest {
  nav: unknown;
  /** 写入所依据的快照；与当前导航不一致时拒绝覆盖。 */
  baseNav?: unknown;
}

export interface NavPutResponse {
  ok: boolean;
  error?: string;
  details?: string[];
}

export interface MirrorRequest {
  source: string;
}

export interface MirrorResponse {
  ok: boolean;
  entry?: string;
  hash?: string;
  bytes?: number;
  error?: string;
}

/** 仓库预览请求：source 为仓库地址，可用 `#引用` 指定分支、标签或提交。 */
export interface RepositoryPreviewRequest {
  source: string;
}

export interface RepositoryPreviewResponse {
  ok: true;
  token: string;
  repository: RepositoryMeta;
  plugins: RepositoryCandidate[];
}

/** 仓库安装请求：token 来自预览响应，plugins 为选中的入口相对路径。 */
export interface RepositoryInstallRequest {
  token: string;
  plugins: string[];
}

export interface RepositoryInstallPlugin {
  id: string;
  entryPath: string;
  entry?: string;
  backend?: string;
  manifest?: PluginManifest;
  info?: PluginInfo;
}

export interface RepositoryInstallResponse {
  ok: true;
  /** 已保存为本地插件资源的插件；核心据此装载校验清单。 */
  plugins: RepositoryInstallPlugin[];
}

export interface PluginUploadResponse {
  ok: true;
  archiveName: string;
  archiveHash: string;
  name?: string;
  description?: string;
  plugins: UploadedPluginCandidate[];
}

export interface ImportRequest {
  mode: ImportMode;
  package: unknown;
}

export interface ImportResponse extends ImportResult {
  state?: ServerState;
}

export interface ResetResponse {
  ok: true;
  state: ServerState;
}

export type StateResponse = ServerState;

export interface ErrorResponse {
  ok: false;
  error: string;
  details?: string[];
}
