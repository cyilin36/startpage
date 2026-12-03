/**
 * 前端核心使用的服务端客户端接口。实现见 `web/src/core/http.ts`。
 * 定义在此处便于以假实现进行单元测试。
 */
import type {
  BootstrapResponse,
  MirrorResponse,
  NavPutResponse,
  PluginStorageGetResponse,
  PluginStoragePutResponse,
  PluginUploadResponse,
  RepositoryInstallResponse,
  RepositoryPreviewResponse,
} from './api';
import type {
  AuthState,
  GlobalConfigPackage,
  ImportMode,
  ImportResult,
  NavPackage,
  PluginActionInvocation,
  PluginActionResult,
  PluginConfig,
  PluginEntry,
  PluginManifest,
  ServerState,
  SettingsPackage,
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
  bootstrap?(): Promise<BootstrapResponse>;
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
  putPluginConfig(id: string, config: PluginConfig, secrets?: PluginConfig): Promise<ServerState>;
  getPluginSecrets?(id: string): Promise<PluginConfig>;
  invokePluginAction?(id: string, invocation: PluginActionInvocation): Promise<PluginActionResult>;
  reloadBackend?(id: string): Promise<void>;
  patchPluginSettings(id: string, patch: { enabled: boolean }): Promise<ServerState>;
  deletePluginSettings(id: string): Promise<ServerState>;
  /** 读取插件私有数据（`data.storage`）；未保存过时返回空映射。 */
  getPluginStorage(id: string): Promise<PluginStorageGetResponse>;
  /** 整体写入插件私有数据（`data.storage`），独立于 settings。 */
  putPluginStorage(id: string, data: PluginConfig): Promise<PluginStoragePutResponse>;
  putNav(nav: unknown, baseNav?: unknown): Promise<NavPutResponse>;
  mirrorPlugin(source: string): Promise<MirrorResponse>;
  /** 预览 git 仓库中的可安装插件；服务端缓存内容，安装时凭 token 取用。 */
  previewRepository(source: string): Promise<RepositoryPreviewResponse>;
  /** 保存仓库中选中的插件为本地资源，返回入口地址。 */
  installRepositoryPlugins(
    token: string,
    plugins: string[],
  ): Promise<RepositoryInstallResponse>;
  /** 上传插件压缩包并解析可安装插件。 */
  uploadPluginArchive?(file: Blob | Uint8Array, filename: string): Promise<PluginUploadResponse>;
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
