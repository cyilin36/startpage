/**
 * 插件协议：受控上下文与生命周期接口。
 *
 * 插件只能通过本文件声明的接口与核心交互，不得直接操作其他插件的
 * DOM、状态或数据；跨插件数据流转只能走 `bus` 与 `data` 契约。
 */
import type {
  NavData,
  NavWriteResult,
  OpenSettingsOptions,
  PluginActionInvocation,
  PluginActionReturn,
  PluginActionSpec,
  PluginConfig,
  PluginManifest,
  PluginStorageReadResult,
  PluginStorageWriteResult,
  Rect,
  SettingsPanelId,
  ThemeName,
} from './types';
import type { SettingsStyleResult } from './settings-style';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PluginStorageDocument } from './types';

/** 由核心仅为当前登录插件处理，不向普通总线订阅者分发。 */
export const LOGIN_SUBMIT_EVENT = 'auth:login';
export interface LoginSubmission {
  password: string;
  respond(result: { ok: boolean; error?: string }): void;
}

/** 跨插件事件总线。核心在插件卸载时自动清理其订阅。 */
export interface EventBus {
  on<T = unknown>(event: string, listener: (payload: T) => void): () => void;
  emit(event: string, payload?: unknown): void;
}

/** `data.nav` 受控读写接口。 */
export interface NavDataAccess {
  /** 读取当前导航数据。始终可读，不依赖写权限。 */
  read(): NavData;
  /** 整体写入导航数据。任意已启用且声明 `data.nav` 权限的插件均可写入。 */
  write(next: NavData): Promise<NavWriteResult>;
  /** 基于最新导航数据执行原子更新；遇并发冲突自动重试，返回 null/undefined 时跳过写入。 */
  update(updater: (current: NavData) => NavData | null | undefined): Promise<NavWriteResult>;
  /** 当前插件是否拥有导航写入权限（已启用且声明 `data.nav`）。 */
  canWrite(): boolean;
  /** @deprecated 已取消独占写权锁；保留用于兼容，返回排序最靠后的已挂载插件 ID。 */
  getWriteLockHolder(): string | null;
  /** 导航数据变更订阅。 */
  onChange(listener: () => void): () => void;
}

/** `data.settings` 受控读写接口。 */
export interface PluginSettingsView {
  /** 该设置项是否生效（由用户控制）。 */
  enabled: boolean;
  /** 插件自定义设置数据（只读快照）。 */
  data: Readonly<PluginConfig>;
}

/** 设置数据读视图。 */
export interface SettingsDataSnapshot {
  pluginOrder: readonly string[];
  pluginSettings: Readonly<Record<string, PluginSettingsView>>;
}

export type SettingsWriteResult =
  | { ok: true }
  | { ok: false; reason: 'no-permission' | 'network'; message?: string };

/**
 * `data.settings` 受控访问：读开放（不含密码）；写入仅限自身命名空间
 * `pluginSettings[自身 id].data`，无法修改排序、密码或其他插件设置。
 */
export interface SettingsDataAccess {
  /** 读取设置数据（只读快照）。始终可读，不依赖权限。 */
  read(): SettingsDataSnapshot;
  /** 读取自身设置项。 */
  getOwn(): PluginSettingsView;
  /** 合并写入自身设置数据。需挂载 `data.settings` 权限。 */
  writeOwn(patch: PluginConfig): Promise<SettingsWriteResult>;
  /** 自身设置当前是否生效（用户启用 && 插件存在 && 插件启用）。 */
  isEffective(): boolean;
  /** 设置数据变更订阅。 */
  onChange(listener: () => void): () => void;
}

export interface ThemeAccess {
  get(): ThemeName;
  onChange(listener: (theme: ThemeName) => void): () => void;
}

/**
 * 设置页样式令牌访问接口。仅挂载 `style.settings` 权限且持有写权的插件可用。
 * 令牌为受控白名单（见 `SETTINGS_TOKENS`），只能覆盖设置页外观，不能触碰其 DOM 结构。
 */
export interface StyleAccess {
  /** 覆盖设置页样式令牌。非写权持有者返回 `no-write-lock`。 */
  setSettingsTokens(tokens: Record<string, string>): SettingsStyleResult;
  /** 清除本插件已写入的令牌，恢复主题默认外观。 */
  clearSettingsTokens(): void;
  /** 当前插件是否持有设置页样式写权。 */
  canWrite(): boolean;
  /** 当前写权持有者插件 ID。 */
  getWriteLockHolder(): string | null;
}

/** `data.storage` 受控访问：插件自身的服务端私有持久数据（跨浏览器），独立于核心设置数据。 */
export interface PluginStorageAccess {
  /** 读取服务端保存的私有数据；未保存过时返回空映射。需挂载 `data.storage` 权限。 */
  read(): Promise<PluginStorageReadResult>;
  /** 整体写入私有数据；并发写入以最后一次为准。需挂载 `data.storage` 权限。 */
  write(data: PluginConfig): Promise<PluginStorageWriteResult>;
}

/** 运行时动态注册的自定义动作（可附带就地点击回调）。 */
export interface RuntimePluginAction extends PluginActionSpec {
  onClick?: (invocation: PluginActionInvocation) => PluginActionReturn | Promise<PluginActionReturn>;
}

/** 运行时动作管理接口：插件可随时注册、更新或移除设置页/插件行/工具栏动作按钮。 */
export interface PluginActionsAccess {
  /** 注册或按 id 覆盖一个动作，返回注销函数。 */
  register(action: RuntimePluginAction): () => void;
  /** 整体替换本插件当前动态注册的动作列表。 */
  set(actions: readonly RuntimePluginAction[]): void;
  /** 移除指定 id 的动态动作。 */
  remove(actionId: string): void;
  /** 清空本插件全部动态动作。 */
  clear(): void;
}

/** 核心提供给插件的受控上下文。每次生命周期调用都会传入。 */
export interface PluginContext {
  readonly pluginId: string;
  readonly manifest: PluginManifest;
  /** 当前列表序号，越小越靠前。 */
  readonly order: number;
  /** 插件私有配置的只读快照。 */
  readonly config: Readonly<PluginConfig>;
  /** 合并写入插件私有配置；变更后触发 `update`。 */
  setConfig(patch: PluginConfig): Promise<void>;
  /** 调用本插件服务端注册的鉴权 API。 */
  readonly backend: {
    request(route: string, init?: RequestInit): Promise<Response>;
  };
  readonly data: {
    readonly nav: NavDataAccess;
    readonly settings: SettingsDataAccess;
    readonly storage: PluginStorageAccess;
  };
  readonly bus: EventBus;
  /** 动态注册与管理自定义动作按钮。 */
  readonly actions: PluginActionsAccess;
  /** 设置页样式令牌访问（需 `style.settings` 权限）。 */
  readonly style: StyleAccess;
  /**
   * 上报动态工作区域。核心做基础视口校验与节流，仅用于展示与调试，
   * 不参与静态冲突检测。传 null 表示清除。
   */
  reportWorkArea(rect: Rect | null): void;
  readonly theme: ThemeAccess;
  /** 请求打开系统层设置面板（支持直达指定插件分栏）。 */
  openSettings(panel?: SettingsPanelId, options?: OpenSettingsOptions): void;
  /** 请求关闭系统层设置面板。 */
  closeSettings(): void;
  /** 轻量提示。 */
  toast(message: string, tone?: 'info' | 'success' | 'warn' | 'error'): void;
  /** 注册清理函数，插件卸载时由核心统一执行。 */
  onCleanup(fn: () => void): void;
  /** 主动报告致命错误，核心将插件降级为错误占位卡片。 */
  fail(error: unknown): void;
  log(...args: unknown[]): void;
}

/** 插件服务端生命周期钩子。由构建流程自动拆分到服务端产物，绝不下发至浏览器。 */
export interface PluginServerHooks {
  mount?(ctx: BackendPluginContext): void | Promise<void>;
  /** 可选配置热更新钩子：声明后配置变更时原地调用，不再卸载重启后端实例。 */
  update?(ctx: BackendPluginContext): void | Promise<void>;
  /** 响应设置页/插件行/工具栏触发的自定义动作。 */
  onAction?(
    invocation: PluginActionInvocation,
    ctx: BackendPluginContext,
  ): PluginActionReturn | Promise<PluginActionReturn>;
  unmount?(): void | Promise<void>;
}

/** 统一插件模块默认导出结构：可包含浏览器钩子、服务端钩子或两者兼有。 */
export interface PluginModule {
  manifest: PluginManifest;
  mount?(container: HTMLElement, ctx: PluginContext): void | Promise<void>;
  update?(ctx: PluginContext): void | Promise<void>;
  unmount?(): void | Promise<void>;
  /** 响应设置页/插件行/工具栏触发的自定义动作。 */
  onAction?(
    invocation: PluginActionInvocation,
    ctx: PluginContext,
  ): PluginActionReturn | Promise<PluginActionReturn>;
  server?: PluginServerHooks;
}

/** `definePlugin` 接受的清单入参：允许省略 `identifiers`（自动归一化为空数组）。 */
export type PluginManifestInput = Omit<PluginManifest, 'identifiers'> & {
  identifiers?: string[];
};

export type PluginModuleInput = Omit<PluginModule, 'manifest'> & {
  manifest: PluginManifestInput;
};

/** 定义插件的类型辅助函数：自动补全省略的 `identifiers` 字段。 */
export function definePlugin(plugin: PluginModuleInput): PluginModule {
  return {
    ...plugin,
    manifest: {
      ...plugin.manifest,
      identifiers: plugin.manifest.identifiers ?? [],
    },
  };
}

/** 插件卸载原因，便于插件区分重载与移除。 */
export type PluginUnmountReason = 'disable' | 'uninstall' | 'reload' | 'shutdown' | 'error';

/** 后端路由动态参数映射（`:param` 与通配符 `*`）。 */
export type BackendRouteParams = Record<string, string>;

/** Trusted server-side plugin API. Node built-ins and installed packages are available normally. */
export type BackendHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  params: BackendRouteParams,
) => void | Promise<void>;

export interface BackendNavAccess {
  /** 读取当前导航数据副本。 */
  read(): NavData;
  /** 整体写入导航数据（需声明 `data.nav` 权限）。 */
  write(next: NavData): Promise<NavWriteResult>;
  /** 在服务端状态事务内基于最新导航数据执行原子更新（需声明 `data.nav` 权限）。 */
  update(updater: (current: NavData) => NavData | null | undefined): Promise<NavWriteResult>;
  /** 当前后端插件是否拥有导航写入权限。 */
  canWrite(): boolean;
}

/** 后端自定义动作处理器。 */
export type BackendActionHandler = (
  invocation: PluginActionInvocation,
) => PluginActionReturn | Promise<PluginActionReturn>;

export interface BackendPluginContext {
  readonly pluginId: string;
  readonly manifest: PluginManifest;
  /** Unified plugin configuration (public settings merged with server-only secret fields). */
  readonly config: Readonly<PluginConfig>;
  setConfig(patch: PluginConfig): Promise<void>;
  /** 导航数据读写接口（写入需声明 `data.nav` 权限）。 */
  readonly nav: BackendNavAccess;
  readonly storage: {
    read(): Promise<PluginStorageDocument | null>;
    write(data: PluginConfig): Promise<PluginStorageDocument>;
  };
  /**
   * Register a route beneath /api/plugins/<id>/backend/, after normal authentication.
   * Supports `method = '*'` (any HTTP method), `:param` segments, and trailing `*` wildcards.
   */
  route(method: string, route: string, handler: BackendHandler): () => void;
  /** 注册服务端自定义动作处理器（由 `POST /api/plugins/<id>/action` 调度）。 */
  action(actionId: string, handler: BackendActionHandler): () => void;
  onCleanup(fn: () => void | Promise<void>): void;
  log(...args: unknown[]): void;
}

export interface BackendPluginModule {
  manifest: PluginManifest;
  mount?(ctx: BackendPluginContext): void | Promise<void>;
  update?(ctx: BackendPluginContext): void | Promise<void>;
  onAction?(
    invocation: PluginActionInvocation,
    ctx: BackendPluginContext,
  ): PluginActionReturn | Promise<PluginActionReturn>;
  unmount?(): void | Promise<void>;
  server?: PluginServerHooks;
}
