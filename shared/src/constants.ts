/**
 * 全局常量与内置插件注册表。
 */

export const APP_NAME = '起始页';
export const APP_VERSION = '0.1.0';

/** 服务端 API 前缀。 */
export const API_PREFIX = '/api';

/** 会话 Cookie 名称。 */
export const SESSION_COOKIE = 'sp_session';

/** 默认存储上限。 */
export const LIMITS = {
  /** 插件私有配置序列化后上限（字节）。 */
  pluginConfigBytes: 256 * 1024,
  /** 导航数据序列化后上限（字节）。 */
  navDataBytes: 1024 * 1024,
  /** 图标字符串长度上限。 */
  iconLength: 4096,
  /** 站点名称长度上限。 */
  nameLength: 128,
  /** 网址长度上限。 */
  urlLength: 2048,
  /** 单次镜像插件体积上限（字节）。 */
  pluginBytes: 2 * 1024 * 1024,
  /** 单个图标代理响应上限（字节）。 */
  iconBytes: 512 * 1024,
  /** 导航快照保留数量。 */
  navSnapshots: 50,
  /** 配置快照保留数量。 */
  configSnapshots: 20,
} as const;

/** 内置插件描述：核心据此生成默认列表并按同源入口装载。 */
export interface BuiltinPluginDescriptor {
  /** 插件 ID，约定与目录名一致。 */
  id: string;
  /** 展示名称，插件未加载时用于占位展示。 */
  name: string;
  /** 一句话说明。 */
  description: string;
  /** 插件目录名，构建产物为 `/plugins/<dir>.js`。 */
  dir: string;
  /** 同源入口地址。 */
  entry: string;
  /** 文件名，用于服务端静态解析。 */
  file: string;
}

export const BUILTIN_PLUGINS: readonly BuiltinPluginDescriptor[] = [
  {
    id: 'builtin-home',
    name: '内置主界面',
    description: '基础背景、搜索框、导航展示与导航编辑',
    dir: 'builtin-home',
    entry: '/plugins/builtin-home.js',
    file: 'builtin-home.js',
  },
  {
    id: 'builtin-weather',
    name: '天气组件',
    description: '演示用外部插件：右上角天气小组件，可覆盖在主界面上',
    dir: 'builtin-weather',
    entry: '/plugins/builtin-weather.js',
    file: 'builtin-weather.js',
  },
  {
    id: 'builtin-nav-editor',
    name: '导航编辑器（演示）',
    description: '演示用第二导航编辑器：声明 data.nav，用于验证写权独占与标识冲突提示',
    dir: 'builtin-nav-editor',
    entry: '/plugins/builtin-nav-editor.js',
    file: 'builtin-nav-editor.js',
  },
] as const;

/** 默认启用的内置插件。仅内置主界面插件默认启用，其余作为可选演示插件。 */
export const DEFAULT_ENABLED_PLUGIN_IDS: readonly string[] = ['builtin-home'];

export function findBuiltin(id: string): BuiltinPluginDescriptor | undefined {
  return BUILTIN_PLUGINS.find((p) => p.id === id);
}

/** 主题持久化键。 */
export const THEME_STORAGE_KEY = 'startpage.theme';
/** 安全模式标记持久化键。 */
export const SAFE_MODE_STORAGE_KEY = 'startpage.safe-mode';
/** 本地会话环境覆盖键。 */
export const ENV_OVERRIDE_STORAGE_KEY = 'startpage.env-override';

/** 系统层层级：始终位于插件之上，任何插件不得覆盖。 */
export const SYSTEM_LAYER_Z_INDEX = 2147483000;
/** 插件层基础层级，实际值为 BASE + 序号。 */
export const PLUGIN_LAYER_Z_BASE = 100;
