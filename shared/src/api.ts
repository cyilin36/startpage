/**
 * 服务端 REST 接口契约。
 *
 * 约定：
 * - 全部接口以 `/api` 为前缀，请求与响应均为 JSON（图标代理除外）。
 * - 除 `health`、`auth/*`、`icons/*` 外，均要求已通过鉴权；未通过返回 401。
 * - 失败响应统一为 `{ ok: false, error: string, details?: string[] }`。
 */
import type {
  AuthState,
  GlobalConfigPackage,
  ImportMode,
  ImportResult,
  PluginConfig,
  PluginEntry,
  PluginManifest,
  ServerState,
  SnapshotKind,
  SnapshotMeta,
} from './types';

export const API_ROUTES = {
  health: '/api/health',
  authStatus: '/api/auth/status',
  authLogin: '/api/auth/login',
  authLogout: '/api/auth/logout',
  authPassword: '/api/auth/password',
  state: '/api/state',
  plugins: '/api/plugins',
  plugin: (id: string) => `/api/plugins/${encodeURIComponent(id)}`,
  pluginConfig: (id: string) => `/api/plugins/${encodeURIComponent(id)}/config`,
  pluginMirror: '/api/plugins/mirror',
  pluginAsset: (file: string) => `/api/plugins/assets/${encodeURIComponent(file)}`,
  nav: '/api/nav',
  snapshots: '/api/snapshots',
  snapshot: (id: string) => `/api/snapshots/${encodeURIComponent(id)}`,
  snapshotRestore: (id: string) => `/api/snapshots/${encodeURIComponent(id)}/restore`,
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
}

export interface NavPutRequest {
  nav: unknown;
  reason?: string;
}

export interface NavPutResponse {
  ok: boolean;
  snapshotId?: string;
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

export interface SnapshotsResponse {
  ok: true;
  snapshots: SnapshotMeta[];
}

export interface SnapshotRestoreResponse {
  ok: boolean;
  state?: ServerState;
  error?: string;
}

export interface SnapshotDetailResponse {
  ok: true;
  meta: SnapshotMeta;
  payload: unknown;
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

export type SnapshotQuery = {
  kind?: SnapshotKind;
  limit?: number;
};

/** 服务端写入快照时使用的最大保留量，与 LIMITS 保持一致。 */
export const SNAPSHOT_KIND_LABEL: Record<SnapshotKind, string> = {
  nav: '导航数据',
  config: '全局配置',
  import: '导入前配置',
};
