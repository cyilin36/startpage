/**
 * 核心共享类型定义。
 *
 * 本文件是插件协议、宿主运行时、系统层界面与服务端之间的唯一契约来源。
 * 所有实现（前端核心、系统层、插件、服务端）只能依赖此处定义的类型，不得自行扩展语义。
 */

/** 核心固定定义的区域基础标识。不可修改、不可重定义。 */
export const BASE_IDENTIFIERS = ['background', 'search', 'nav', 'login'] as const;
export type BaseIdentifier = (typeof BASE_IDENTIFIERS)[number];

/**
 * 导航数据权限挂载点。它不是区域标识，而是数据权限：
 * 挂载该权限的启用插件均可读写导航数据（多插件协作读写，服务端通过乐观锁防并发覆盖）。
 */
export const DATA_NAV_PERMISSION = 'data.nav';
export type NavPermission = typeof DATA_NAV_PERMISSION;

/**
 * 设置页样式令牌权限挂载点。它不是区域标识，而是样式权限：
 * 挂载该权限的插件可以通过 `ctx.style.setSettingsTokens` 覆盖设置页样式令牌，
 * 写权由启用且挂载该权限的插件中最后加载者独占。
 */
export const SETTINGS_STYLE_PERMISSION = 'style.settings';
export type SettingsStylePermission = typeof SETTINGS_STYLE_PERMISSION;

/**
 * 设置数据权限挂载点。它不是区域标识，而是数据权限：
 * 挂载该权限的插件可以读取设置数据，并写入属于自身命名空间的设置项。
 */
export const DATA_SETTINGS_PERMISSION = 'data.settings';
export type SettingsPermission = typeof DATA_SETTINGS_PERMISSION;

/**
 * 插件存储权限挂载点。它不是区域标识，而是数据权限：
 * 挂载该权限的插件可以读写自身在服务端的私有持久数据。
 * 该数据独立于 `data.settings`，不进入核心设置数据与导出包。
 */
export const PLUGIN_STORAGE_PERMISSION = 'data.storage';
export type PluginStoragePermission = typeof PLUGIN_STORAGE_PERMISSION;

export type ThemeName = 'light' | 'dark';

/** 系统层设置面板标识。 */
export type SettingsPanelId =
  | 'plugins'
  | 'plugin-settings'
  | 'conflicts'
  | 'data'
  | 'recovery'
  | 'about';

/** 工作区域锚点。 */
export type WorkAreaAnchor =
  | 'fullscreen'
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'left-center'
  | 'center'
  | 'right-center'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

/**
 * 默认工作区域建议。核心据此设置插件容器的初始位置与尺寸；
 * 插件仍可自行调整内部布局，该字段仅作建议，不参与冲突检测。
 */
export interface WorkAreaSpec {
  anchor?: WorkAreaAnchor;
  /** CSS 长度，如 `420px`、`60%`。 */
  width?: string;
  /** CSS 长度，如 `320px`、`40vh`。 */
  height?: string;
  /** 相对锚点的偏移，CSS 长度。 */
  offsetX?: string;
  offsetY?: string;
}

/** 设置字段类型。 */
export type SettingsFieldType =
  | 'text'
  | 'password'
  | 'textarea'
  | 'number'
  | 'boolean'
  | 'select'
  | 'color'
  | 'range'
  | 'file'
  | 'list'
  | 'action'
  | 'info';

/** 动作按钮视觉语义。 */
export type PluginActionTone = 'default' | 'primary' | 'danger' | 'ghost';

/** 动作按钮可出现的位置。 */
export type PluginActionPlacement =
  | 'settings-header'
  | 'settings-footer'
  | 'plugins-row'
  | 'toolbar';

/** 动作触发前的确认弹窗配置。 */
export interface PluginActionConfirm {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

/** 打开系统层设置弹窗的可选参数。 */
export interface OpenSettingsOptions {
  /** 打开 `plugin-settings` 时默认定位到的插件 ID。 */
  pluginId?: string;
}

/** 插件自定义动作声明（用于清单、设置契约或运行时动态注册）。 */
export interface PluginActionSpec {
  /** 动作唯一标识。 */
  id: string;
  /** 按钮文案。 */
  label: string;
  /** 说明文字（tooltip 或辅助说明）。 */
  description?: string;
  /** 按钮语义风格。 */
  tone?: PluginActionTone;
  /** 可选图标（纯文本 / emoji / SVG / iconify / URL）。 */
  icon?: string;
  /** 展示位置列表；未声明时按声明处默认位置展示。 */
  placements?: PluginActionPlacement[];
  /** 点击前确认弹窗；传字符串时作为确认文案。 */
  confirm?: string | PluginActionConfirm;
  /** 异步执行中按钮显示的临时文案。 */
  busyLabel?: string;
  /** 声明式后端路由（相对于 `/api/plugins/<id>/backend/`），未注册前端回调时自动请求。 */
  backendRoute?: string;
  /** 声明式后端请求方法，默认 `POST`。 */
  method?: string;
  /** 声明式外部链接（`http(s):`），点击后在新标签页打开。 */
  openUrl?: string;
  /** 声明式打开系统设置（`true` 默认打开本插件设置页，或指定面板 ID）。 */
  openSettings?: boolean | SettingsPanelId;
  /** 动作执行后是否关闭系统层设置弹窗。 */
  closeSettingsAfter?: boolean;
  /** 是否禁用。 */
  disabled?: boolean;
  /** 是否处于激活高亮态（如工具栏开关类按钮）。 */
  active?: boolean;
  /** 可选徽标文本（如状态计数或简短提示）。 */
  badge?: string;
}

/** 动作触发上下文快照。 */
export interface PluginActionInvocation {
  actionId: string;
  placement: PluginActionPlacement | 'settings-field';
  /** 在设置表单内触发时附带当前未保存草稿，便于「测试连接」等即测即用。 */
  draft?: PluginConfig;
  /** 表单字段触发时的字段 key。 */
  fieldKey?: string;
}

/** 动作执行结果：可返回提示、回填设置草稿或关闭设置窗。 */
export interface PluginActionResult {
  ok?: boolean;
  message?: string;
  tone?: 'info' | 'success' | 'warn' | 'error';
  /** 在设置表单内触发时，按点路径或键浅合并回填到表单控件。 */
  patch?: PluginConfig;
  /** 执行后刷新宿主状态视图。 */
  refresh?: boolean;
  /** 执行后关闭设置弹窗。 */
  closeSettings?: boolean;
}

export type PluginActionReturn = void | string | PluginActionResult;

/** 设置字段/分组的显隐联动规则。 */
export interface SettingsVisibilityRule {
  /** 参照字段点路径。 */
  key: string;
  equals?: string | number | boolean;
  notEquals?: string | number | boolean;
  in?: ReadonlyArray<string | number | boolean>;
  truthy?: boolean;
}

/** 主页系统层工具栏上的插件快捷动作视图。 */
export interface PluginToolbarActionView extends PluginActionSpec {
  pluginId: string;
  pluginName: string;
}

/** 设置字段排布方向：`horizontal` 为左右排布，`vertical` 为上下排布。 */
export type SettingsLayout = 'horizontal' | 'vertical';

/** 下拉选项。 */
export interface SettingsSelectOption {
  value: string;
  label: string;
}

/** 从当前设置数据中的列表生成额外下拉选项。 */
export interface SettingsOptionsSource {
  key: string;
  valueKey: string;
  labelKey: string;
}

/**
 * 设置字段的文件值：内容以 base64 data URL 保存，作为普通设置数据持久化，
 * 随设置包导出与导入。核心只做结构校验，不解释、也不执行文件内容。
 */
export interface SettingsFileValue {
  /** 原始文件名，仅用于展示。 */
  name: string;
  /** MIME 类型，取自浏览器识别的类型。 */
  type: string;
  /** 原始字节数。 */
  size: number;
  /** `data:` URL，内容为 base64 编码。 */
  dataUrl: string;
}

/** 列表字段的单项；字段契约不解释未声明的附加属性。 */
export type SettingsListItem = Record<string, unknown>;

/**
 * 单个设置字段声明。`key` 支持点路径（如 `background.type`），
 * 对应插件设置数据中的嵌套位置。
 */
export interface SettingsField {
  key: string;
  type: SettingsFieldType;
  label: string;
  description?: string;
  placeholder?: string;
  /** 默认值，类型需与字段类型一致。 */
  default?: string | number | boolean;
  /** 字符串字段是否必填。 */
  required?: boolean;
  /** 字符串字段的正则校验表达式。 */
  pattern?: string;
  /** 搜索模板须包含 {q}，且替换后为有效 http(s) 地址。 */
  format?: 'search-url-template';
  min?: number;
  max?: number;
  step?: number;
  maxLength?: number;
  rows?: number;
  /** `select` 类型的静态选项。 */
  options?: SettingsSelectOption[];
  /** `select` 类型从设置数据列表生成的额外选项。 */
  optionsSource?: SettingsOptionsSource;
  /** `list` 类型的单项字段；缺省时仍保留带 id 的对象。 */
  fields?: SettingsField[];
  /** `list` 类型添加按钮使用的项目名称。 */
  itemLabel?: string;
  /** `file` 类型：是否允许选择多个文件；默认单选。 */
  multiple?: boolean;
  /** `file` 类型：文件选择器的 `accept` 提示，如 `image/*`。 */
  accept?: string;
  /** 敏感字段：留存服务端私有存储，不进入页面状态与配置导出；`text` 类型以密码框渲染。 */
  secret?: boolean;
  /** 字段排布方向；省略时继承所属分组/整体设置，未声明时 `list` 及其子字段默认上下排布，其余默认左右排布。 */
  layout?: SettingsLayout;
  /** 条件显隐规则（满足全部规则时显示）。 */
  visibleWhen?: SettingsVisibilityRule | SettingsVisibilityRule[];
  /** `action` 类型按钮文本（缺省回退 `label`）。 */
  buttonLabel?: string;
  /** `action` 类型触发的动作 ID（缺省回退字段 `key`）。 */
  actionId?: string;
  /** `action` 类型按钮风格。 */
  tone?: PluginActionTone;
  /** `action` 类型图标。 */
  icon?: string;
  /** `action` 类型确认提示。 */
  confirm?: string | PluginActionConfirm;
  /** `action` 类型执行中提示文案。 */
  busyLabel?: string;
  /** `action` 类型直连后端路由。 */
  backendRoute?: string;
  /** `action` 类型 HTTP 方法。 */
  method?: string;
  /** `action` 类型直接打开链接。 */
  openUrl?: string;
  /** `action` 类型打开系统设置。 */
  openSettings?: boolean | SettingsPanelId;
  /** `action` 类型执行后是否关闭设置弹窗。 */
  closeSettingsAfter?: boolean;
}

/** 设置分组：设置页内按分组呈现的分栏。 */
export interface SettingsSection {
  id: string;
  title: string;
  description?: string;
  /** 分组内字段的默认排布方向；可被单个字段的 `layout` 覆盖。 */
  layout?: SettingsLayout;
  /** 分组条件显隐规则。 */
  visibleWhen?: SettingsVisibilityRule | SettingsVisibilityRule[];
  fields: SettingsField[];
  /** 分组末尾附带的自定义动作按钮。 */
  actions?: PluginActionSpec[];
}

/** 插件设置契约：声明后核心在设置页渲染图形化表单。 */
export interface PluginSettingsSchema {
  version: number;
  /** 插件设置表单的默认排布方向；可被分组或单个字段的 `layout` 覆盖。 */
  layout?: SettingsLayout;
  sections: SettingsSection[];
  /** 挂载到该插件设置页头部/底部的自定义动作按钮。 */
  actions?: PluginActionSpec[];
}

/** 提示用户安装或启用的前置插件；不会自动安装。 */
export interface PluginPrerequisite {
  id: string;
  name?: string;
  url?: string;
}

/** 插件清单。每个插件必须提供。 */
export interface PluginManifest {
  /** 全局唯一 ID，小写 kebab-case。 */
  id: string;
  name: string;
  version: string;
  description?: string;
  author?: string;
  /** 声明的区域标识列表：区域基础标识与自由标识混合声明，核心不解释自由标识。 */
  identifiers: string[];
  /**
   * 声明的权限挂载列表，如 `data.nav`。
   * 权限不是区域标识，不参与区域冲突检测；`data.nav` 的写权由最后加载的挂载者独占。
   */
  permissions?: string[];
  /** 设置契约：声明后在系统层设置页渲染图形化表单。 */
  settings?: PluginSettingsSchema;
  /** 默认工作区域建议。 */
  workArea?: WorkAreaSpec;
  /** 是否为动态工作区域：为真时核心不做静态区域冲突检测，仅做视口校验与节流。 */
  dynamicWorkArea?: boolean;
  /** 展示用图标字符串，语义同导航图标。 */
  icon?: string;
  /** 插件主页或仓库地址。 */
  website?: string;
  prerequisites?: PluginPrerequisite[];
  /** 声明式自定义动作按钮（可出现在插件行、设置页或工具栏）。 */
  actions?: PluginActionSpec[];
}

/**
 * 插件来源。`builtin` 表示内置插件，其余为安装来源 URL。
 * 导出/导入时保留原始来源，便于跨实例重建插件列表。
 */
export type PluginSource = 'builtin' | string;

/** 插件安装方式。 */
export type PluginOriginKind = 'builtin' | 'url' | 'git' | 'upload';

/**
 * 插件展示信息。来源优先级：仓库索引 > 插件信息文件 `plugin.json` > 插件清单。
 * 核心只做展示与记录，不参与插件运行逻辑。
 */
export interface PluginInfo {
  name?: string;
  version?: string;
  description?: string;
  author?: string;
  homepage?: string;
  license?: string;
  repository?: string;
  tags?: string[];
  changelog?: string;
  prerequisites?: PluginPrerequisite[];
}

/**
 * 安装来源记录：用于展示安装方式，并在更新时按原地址重新拉取。
 *
 * - `builtin`：随核心分发的内置插件，无单独更新来源。
 * - `url`：直接安装的远程单文件插件，更新时重新镜像 `source`。
 * - `git`：从仓库安装，更新时按 `repo` + `ref` 重新拉取 `path` 对应入口。
 */
export interface PluginOrigin {
  kind: PluginOriginKind;
  /** 原始安装输入（仓库地址或插件脚本地址）。 */
  source: string;
  /** git 仓库地址（不含引用）。 */
  repo?: string;
  /** git 引用：分支、标签或提交。 */
  ref?: string;
  /** git 仓库内入口文件相对路径。 */
  path?: string;
  /** 安装时解析到的提交。 */
  commit?: string;
  /** 安装时间（ISO 8601）。 */
  installedAt?: string;
  /** 最近一次更新时间（ISO 8601）。 */
  updatedAt?: string;
}

/** 插件列表条目，由服务端持久化，导出包中同样使用该结构。 */
export interface PluginEntry {
  id: string;
  enabled: boolean;
  /** 原始来源：`builtin` 或安装时的 URL。 */
  source: PluginSource;
  /** 核心解析后的同源入口地址，如 `/plugins/builtin-home.js`。 */
  entry?: string;
  /** 服务端入口：本机文件路径或私有仓库资源。绝不作为静态资源提供。 */
  backend?: string;
  /** 清单快照：安装时缓存，保证插件缺失时仍可展示占位。 */
  manifest?: PluginManifest;
  /** 展示信息快照：来自仓库索引、插件信息文件或清单。 */
  info?: PluginInfo;
  /** 安装来源记录；旧数据可能缺失。 */
  origin?: PluginOrigin;
}

/** 插件运行时状态。 */
export type PluginRunState =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'degraded'
  | 'disabled'
  | 'missing';

/** 插件运行时视图，用于系统层管理界面。 */
export interface PluginRuntimeView {
  id: string;
  name: string;
  version: string;
  description?: string;
  enabled: boolean;
  /** 列表序号，越小越靠前（层级越低）。 */
  order: number;
  source: PluginSource;
  entry?: string;
  backend?: string;
  identifiers: string[];
  /** 已挂载的权限列表（如 `data.nav`）。 */
  permissions: string[];
  state: PluginRunState;
  error?: { message: string; at: number };
  /** 是否持有 `data.nav` 实际写入权。 */
  hasNavWriteLock: boolean;
  /** 是否持有 `style.settings` 实际写入权。 */
  hasSettingsStyleWriteLock: boolean;
  /** 是否为固定在列表最底层的基础插件。 */
  baseLayer: boolean;
  dynamicWorkArea: boolean;
  workArea?: WorkAreaSpec;
  /** 展示信息（清单与安装信息合并）。 */
  info?: PluginInfo;
  /** 安装来源记录。 */
  origin?: PluginOrigin;
  /** 插件声明及运行时注册的自定义动作列表。 */
  actions?: PluginActionSpec[];
  /** 是否存在可用的设置页分栏。 */
  hasSettings?: boolean;
}

/** 网络环境定义（内网 / 外网 / 自定义）。 */
export interface NavEnv {
  id: string;
  label: string;
}

/** 未分组的保留 ID；旧站点可通过省略 groupId 隐式归入此组。 */
export const UNGROUPED_ID = 'ungrouped';
export const UNGROUPED_NAME = '未分组';

/** 导航分组；在数组中的位置即展示顺序。 */
export interface NavGroup {
  id: string;
  name: string;
}

export type NavOpenMode = 'current' | 'new-tab';

/** 导航站点。`icon` 为自由字符串，核心仅透传。 */
export interface NavItem {
  id: string;
  groupId?: string;
  name: string;
  icon: string;
  /** 可选卡片颜色（#RRGGBB 或 #RRGGBBAA）；未设置时跟随主题。 */
  cardColor?: string;
  /** 省略时继承导航插件的默认打开方式。 */
  openMode?: NavOpenMode;
  /** 环境 ID -> 网址。 */
  urls: Record<string, string>;
}

/** `data.nav` 导航数据结构。 */
export interface NavData {
  version: number;
  activeEnv: string;
  envs: NavEnv[];
  groups?: NavGroup[];
  items: NavItem[];
}

export const NAV_SCHEMA_VERSION = 1;

/** 插件私有配置：按插件 ID 隔离的键值映射。 */
export type PluginConfig = Record<string, unknown>;

/**
 * 插件私有持久数据文档（服务端 `data/plugin-storage/<插件 ID>.json`）。
 * 内容由插件自行定义，核心不解释；独立于 `data.settings`。
 */
export interface PluginStorageDocument {
  version: number;
  updatedAt: string;
  data: PluginConfig;
}

/** 读取插件私有数据的结果。 */
export type PluginStorageReadResult =
  | { ok: true; data: PluginConfig; updatedAt?: string }
  | { ok: false; reason: 'no-permission' | 'network'; message?: string };

/** 写入插件私有数据的结果；整体写入，并发时以最后一次为准。 */
export type PluginStorageWriteResult =
  | { ok: true; updatedAt: string }
  | { ok: false; reason: 'no-permission' | 'network'; message?: string };

/**
 * 单个插件的设置项：`enabled` 表示该插件设置是否生效，`data` 为插件自定义内容。
 * 只有关联插件存在且启用、且 `enabled` 为真时，该设置才生效。
 */
export interface PluginSettingsEntry {
  enabled: boolean;
  data: PluginConfig;
}

/**
 * 设置数据文档（`data.settings` 的后端存储）。
 *
 * - `pluginOrder`：扩展插件的显示顺序，是排序的唯一来源（基础层不参与）。
 * - `pluginSettings`：各插件设置项（含生效开关与自定义数据）。
 *
 * 访问密码不存放于此：它保留在服务端专用鉴权文件 `auth.json`，永不下发给浏览器、
 * 不随「导出设置」导出。
 */
export interface SettingsData {
  version: number;
  pluginOrder: string[];
  pluginSettings: Record<string, PluginSettingsEntry>;
}

export const SETTINGS_SCHEMA_VERSION = 1;

/** 设置包（仅导出 / 导入 `data.settings`）。 */
export interface SettingsPackage {
  kind: 'settings';
  schemaVersion: number;
  exportedAt: string;
  data: {
    settings: {
      pluginOrder: string[];
      pluginSettings: Record<string, PluginSettingsEntry>;
    };
  };
}

/** 导航包（仅导出 / 导入 `data.nav`）。 */
export interface NavPackage {
  kind: 'nav';
  schemaVersion: number;
  exportedAt: string;
  data: {
    nav: NavData;
  };
}

/**
 * 全局配置包（旧版合并结构，保留用于向后兼容导入）。
 * 新导出拆分为 `SettingsPackage` 与 `NavPackage`。
 */
export interface GlobalConfigPackage {
  schemaVersion: number;
  exportedAt: string;
  plugins: PluginEntry[];
  pluginConfigs: Record<string, PluginConfig>;
  /** 旧备份缺少此字段时按原先行为启用设置。 */
  disabledPluginSettings?: string[];
  data: {
    nav: NavData;
  };
}

export const CONFIG_SCHEMA_VERSION = 1;

/** 导入模式：全量覆盖 / 仅导入导航数据。 */
export type ImportMode = 'full' | 'nav';
export type ImportResultMode = ImportMode | 'settings';

export interface ImportResult {
  ok: boolean;
  mode: ImportResultMode;
  /** 导入包中无法恢复的外部插件。 */
  missingPlugins: string[];
  warnings: string[];
  error?: string;
}

/** 标识冲突。 */
export interface IdentifierConflict {
  identifier: string;
  isBase: boolean;
  pluginIds: string[];
}

export interface ConflictReport {
  /** 区域标识冲突（不含权限挂载）。 */
  conflicts: IdentifierConflict[];
  /** 所有启用且挂载 `data.nav` 权限的插件 ID，按列表顺序。 */
  navMounters: string[];
  /** 最后一个启用挂载者，持有实际写入权；无挂载者为 null。 */
  navWriteLockHolder: string | null;
  /** 所有启用且挂载 `style.settings` 权限的插件 ID，按列表顺序。 */
  settingsStyleMounters: string[];
  /** 最后一个启用挂载者，持有设置页样式写权；无挂载者为 null。 */
  settingsStyleWriteLockHolder: string | null;
}

export interface AuthState {
  /** 已验证会话的展示缓存标识，不是登录凭据。 */
  navPreviewScope?: string;
  /** 需要登录时由状态接口提供的最小化同源登录插件列表，顺序与插件列表一致。 */
  loginPlugins?: PluginEntry[];
  /** 是否要求鉴权。未配置密码时为 false。 */
  required: boolean;
  authenticated: boolean;
  method: 'password' | 'none';
}

/** 宿主状态快照。 */
/** 单个插件设置项的展示视图。 */
export interface PluginSettingsEntryView {
  pluginId: string;
  /** 展示名称（插件缺失时回退为 ID）。 */
  name: string;
  /** 关联插件是否存在。 */
  exists: boolean;
  /** 关联插件是否启用。 */
  pluginEnabled: boolean;
  /** 设置项是否由用户启用。 */
  enabled: boolean;
  /** 插件自定义设置数据。 */
  data: PluginConfig;
  /** 插件声明的设置契约；未声明时为 undefined。 */
  schema?: PluginSettingsSchema;
  /** 插件的自定义设置动作按钮。 */
  actions?: PluginActionSpec[];
  /** 插件是否声明了 `data.settings` 权限。 */
  hasSettingsPermission?: boolean;
  /** 插件是否具备服务端后端。 */
  hasBackend?: boolean;
}

/** 设置数据的展示视图。 */
export interface PluginSettingsStateView {
  pluginOrder: string[];
  entries: PluginSettingsEntryView[];
}

export interface HostState {
  phase: 'booting' | 'auth-required' | 'ready' | 'fatal';
  auth: AuthState;
  plugins: PluginRuntimeView[];
  conflicts: ConflictReport;
  safeMode: boolean;
  theme: ThemeName;
  version: string;
  /** 设置数据视图（含孤立项），供系统层管理。 */
  settings: PluginSettingsStateView;
  /** 系统层角落工具栏中展示的插件快捷动作。 */
  toolbarActions?: PluginToolbarActionView[];
  error?: string;
}

/** 矩形区域（视口坐标系，单位 px）。 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type NavWriteResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'no-permission' | 'no-write-lock' | 'invalid-data' | 'conflict' | 'network';
      message?: string;
    };

/** 服务端返回的完整状态。 */
export interface ServerState {
  meta: {
    schemaVersion: number;
    updatedAt: string;
    version: string;
  };
  plugins: PluginEntry[];
  /** 设置数据：插件排序与各插件设置项。 */
  settings: SettingsData;
  nav: NavData;
}

export interface InstallResult {
  ok: boolean;
  id?: string;
  entry?: string;
  error?: string;
}

/** 仓库索引项：仓库根目录 `startpage-plugins.json` 中的单个插件声明。 */
export interface RepositoryIndexItem {
  /** 插件 ID，必须与插件清单一致。 */
  id: string;
  /** 统一插件目录相对路径；自动识别目录内 `client.js`/`index.js`、`server.mjs` 与 `plugin.json`。 */
  dir?: string;
  /** 入口文件相对路径（`.js`/`.mjs`）。 */
  entry?: string;
  /** 服务端 Node ESM 入口。可单独使用或与浏览器入口并存。 */
  backend?: string;
  /** 展示信息，优先于插件信息文件。 */
  name?: string;
  description?: string;
  version?: string;
  author?: string;
  homepage?: string;
  license?: string;
  tags?: string[];
  prerequisites?: PluginPrerequisite[];
  /** 自定义信息文件相对路径；缺省为入口同目录的 `plugin.json`。 */
  info?: string;
}

/** 仓库索引文件 `startpage-plugins.json`。 */
export interface RepositoryIndex {
  schemaVersion: number;
  name?: string;
  description?: string;
  homepage?: string;
  plugins: RepositoryIndexItem[];
}

/** 仓库元信息：预览与安装响应中返回。 */
export interface RepositoryMeta {
  /** 规范化后的仓库地址（不含引用）。 */
  url: string;
  /** 请求的引用：分支、标签或提交。 */
  ref?: string;
  /** 实际解析到的提交。 */
  commit: string;
  name?: string;
  description?: string;
  homepage?: string;
}

/** 仓库中可安装的单个插件。 */
export interface RepositoryCandidate {
  /** 插件 ID，必须与插件清单一致。 */
  id: string;
  /** 仓库内入口文件相对路径。 */
  entryPath: string;
  backendPath?: string;
  /** 合并后的展示信息（仓库索引 > 信息文件）。 */
  info: PluginInfo;
  /** 是否已安装同 ID 插件。 */
  installed: boolean;
  /** 已安装版本，未安装时为空。 */
  installedVersion?: string;
  /** 仓库版本是否高于已安装版本。 */
  updateAvailable: boolean;
}

/** 临时选择列表；安装请求用 token 指定预览时的仓库提交。 */
export interface RepositoryPreview {
  token: string;
  repository: RepositoryMeta;
  plugins: RepositoryCandidate[];
}

/** 压缩包上传解析出的候选插件。 */
export interface UploadedPluginCandidate {
  id?: string;
  entryPath: string;
  entry?: string;
  backend?: string;
  manifest?: PluginManifest;
  info: PluginInfo;
  installed: boolean;
  installedVersion?: string;
  updateAvailable: boolean;
}

/** 压缩包上传预览结果。 */
export interface PluginArchiveUpload {
  archiveName: string;
  archiveHash: string;
  name?: string;
  description?: string;
  plugins: UploadedPluginCandidate[];
}

/** 从仓库安装的结果：成功与失败逐项报告。 */
export interface RepositoryInstallResult {
  ok: boolean;
  installed: string[];
  errors: string[];
}

/** 插件更新结果。 */
export interface PluginUpdateResult {
  ok: boolean;
  id?: string;
  fromVersion?: string;
  toVersion?: string;
  error?: string;
}
