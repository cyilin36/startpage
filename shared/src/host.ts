/**
 * 宿主对外门面：系统层界面与插件管理所需能力的唯一入口。
 * 由核心运行时实现，系统层界面只依赖本接口。
 */
import type {
  AuthState,
  GlobalConfigPackage,
  HostState,
  ImportMode,
  ImportResult,
  InstallResult,
  NavData,
  NavPackage,
  OpenSettingsOptions,
  PluginActionInvocation,
  PluginActionResult,
  PluginActionSpec,
  PluginArchiveUpload,
  PluginConfig,
  PluginUpdateResult,
  RepositoryPreview,
  RepositoryInstallResult,
  SettingsPackage,
  SettingsPanelId,
  ThemeName,
} from './types';

export interface StartpageHost {
  /** 当前宿主状态快照。 */
  getState(): HostState;
  /** 订阅宿主状态变更，返回取消订阅函数。 */
  subscribe(listener: (state: HostState) => void): () => void;

  /** 按给定 ID 顺序重排插件列表。 */
  setOrder(ids: string[]): Promise<void>;
  /** 上移 / 下移一位。delta 为 +1 表示更靠后（层级更高）。 */
  move(pluginId: string, delta: -1 | 1): Promise<void>;
  setEnabled(pluginId: string, enabled: boolean): Promise<void>;
  /** 重启单个插件实例；仓库代码更新需使用 updatePlugin。 */
  reload(pluginId: string): Promise<void>;
  /**
   * 安装插件。source 为 `builtin:<id>` 表示添加内置插件库中的插件，
   * 为同源相对路径或远程 URL 时由服务端镜像后装载。
   */
  install(source: string, options?: { enabled?: boolean }): Promise<InstallResult>;
  /**
   * 拉取 git 仓库并返回可安装插件清单。source 支持 `#引用` 指定分支、标签或提交。
   * 预览结果包含 token，供 `installRepository` 使用。
   */
  previewRepository(source: string): Promise<RepositoryPreview>;
  /** 安装预览结果中选中的插件（entryPaths 为仓库内入口相对路径）。 */
  installRepository(
    preview: RepositoryPreview,
    entryPaths: string[],
  ): Promise<RepositoryInstallResult>;
  /** 上传插件压缩包并由服务端解析候选插件。 */
  uploadPluginArchive?(file: File): Promise<PluginArchiveUpload>;
  /** 安装已上传压缩包中选中的插件。 */
  installUploadedPlugins?(
    upload: PluginArchiveUpload,
    entryPaths: string[],
  ): Promise<RepositoryInstallResult>;
  /** 按安装来源记录重新拉取并更新单个插件。 */
  updatePlugin(pluginId: string): Promise<PluginUpdateResult>;
  uninstall(pluginId: string): Promise<void>;

  getPluginConfig(pluginId: string): PluginConfig;
  setPluginConfig(pluginId: string, patch: PluginConfig): Promise<void>;
  /** 读取插件在服务端隔离保存的敏感设置字段。 */
  getPluginSecrets(pluginId: string): Promise<PluginConfig>;
  /** 设置某项插件设置是否生效。 */
  setPluginSettingsEnabled(pluginId: string, enabled: boolean): Promise<void>;
  /** 直接写入某插件的设置数据（整体替换）；提供 `secrets` 时同步更新敏感字段。 */
  setPluginSettingsData(pluginId: string, data: PluginConfig, secrets?: PluginConfig): Promise<void>;
  /** 删除孤立插件的设置项（关联插件必须不存在）。 */
  deletePluginSettings(pluginId: string): Promise<void>;

  /** 当前导航数据（只读快照）。 */
  getNav(): NavData;
  /** 系统层写入导航数据，不受插件写权限制。 */
  writeNav(nav: NavData): Promise<{ ok: boolean; error?: string }>;

  exportConfig(): Promise<GlobalConfigPackage>;
  importConfig(pkg: unknown, mode: ImportMode): Promise<ImportResult>;
  /** 导出设置数据（不含密码）。 */
  exportSettings(): Promise<SettingsPackage>;
  importSettings(pkg: unknown): Promise<ImportResult>;
  /** 导出导航数据。 */
  exportNav(): Promise<NavPackage>;
  importNav(pkg: unknown): Promise<ImportResult>;
  /** 一键恢复默认主界面配置（仅保留默认插件与默认导航数据）。 */
  resetToDefault(): Promise<void>;

  isSafeMode(): boolean;
  /** 安全模式：仅加载系统层与基础层插件，并持久化标记。 */
  setSafeMode(enabled: boolean): Promise<void>;

  openSettings(panel?: SettingsPanelId, options?: OpenSettingsOptions): void;
  closeSettings(): void;
  /** 触发插件自定义动作（供系统层设置页、插件列表、工具栏统一调度）。 */
  invokePluginAction(
    pluginId: string,
    invocation: PluginActionInvocation,
    specOverride?: PluginActionSpec,
  ): Promise<PluginActionResult>;

  login(password: string): Promise<{ ok: boolean; error?: string }>;
  logout(): Promise<void>;
  refreshAuth(): Promise<AuthState>;
  /** 设置或更换访问密码（未配置密码或已登录时可用）。 */
  setPassword(password: string): Promise<{ ok: boolean; error?: string }>;

  getTheme(): ThemeName;
  setTheme(theme: ThemeName): void;
}
