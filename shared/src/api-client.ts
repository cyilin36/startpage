/**
 * 前端核心使用的服务端客户端接口。实现见 `web/src/core/http.ts`。
 * 定义在此处便于以假实现进行单元测试。
 */
import type { MirrorResponse, NavPutResponse } from './api';
import type {
  AuthState,
  GlobalConfigPackage,
  ImportMode,
  ImportResult,
  NavPackage,
  PluginConfig,
  PluginEntry,
  PluginManifest,
  ServerState,
  SettingsPackage,
  SnapshotKind,
  SnapshotMeta,
} from './types';

export class ApiError extends Error {
  readonly status: number;
  readonly details?: string[];

  constructor(message: string, status: number, details?: string[]) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export interface StartpageApi {
  authStatus(): Promise<AuthState>;
  login(password: string): Promise<AuthState>;
  logout(): Promise<void>;
  setPassword(password: string): Promise<void>;
  getState(): Promise<ServerState>;
  putPlugins(plugins: PluginEntry[]): Promise<ServerState>;
  patchPlugin(
    id: string,
    patch: { enabled?: boolean; entry?: string; manifest?: PluginManifest },
  ): Promise<ServerState>;
  deletePlugin(id: string): Promise<ServerState>;
  putPluginConfig(id: string, config: PluginConfig): Promise<ServerState>;
  patchPluginSettings(id: string, patch: { enabled: boolean }): Promise<ServerState>;
  deletePluginSettings(id: string): Promise<ServerState>;
  putNav(nav: unknown, reason?: string): Promise<NavPutResponse>;
  mirrorPlugin(source: string): Promise<MirrorResponse>;
  listSnapshots(kind?: SnapshotKind): Promise<SnapshotMeta[]>;
  restoreSnapshot(id: string): Promise<ServerState>;
  exportConfig(): Promise<GlobalConfigPackage>;
  importConfig(pkg: GlobalConfigPackage, mode: ImportMode): Promise<ImportResult>;
  resetConfig(): Promise<ServerState>;
  /** 导出设置数据（不含密码）。 */
  exportSettings(): Promise<SettingsPackage>;
  /** 导入设置数据。 */
  importSettings(pkg: unknown): Promise<ImportResult>;
  /** 导出导航数据。 */
  exportNav(): Promise<NavPackage>;
  /** 导入导航数据。 */
  importNav(pkg: unknown): Promise<ImportResult>;
}
