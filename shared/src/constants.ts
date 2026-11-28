/**
 * 全局常量与内置插件注册表。
 */

import type { BaseIdentifier } from './types';

export const APP_NAME = '起始页';
export const APP_VERSION = '1.0.5';

/** 服务端 API 前缀。 */
export const API_PREFIX = '/api';

/** 会话 Cookie 名称。 */
export const SESSION_COOKIE = 'sp_session';

/** 默认存储上限。 */
export const LIMITS = {
  /** 导航数据序列化后上限（字节）。 */
  navDataBytes: 1024 * 1024,
  /** 单个内嵌站点图标文件上限（编码前字节数）。 */
  navIconFileBytes: 128 * 1024,
  /** 非上传图标的字符串长度上限。 */
  iconLength: 4096,
  /** 站点名称长度上限。 */
  nameLength: 128,
  /** 网址长度上限。 */
  urlLength: 2048,
  /** 单次镜像插件体积上限（字节）。 */
  pluginBytes: 2 * 1024 * 1024,
  /** 单个仓库索引文件体积上限（字节）。 */
  repositoryIndexBytes: 256 * 1024,
  /** 单个插件信息文件体积上限（字节）。 */
  pluginInfoBytes: 64 * 1024,
  /** 仓库预览缓存的插件总量上限（字节）。 */
  repositoryBytes: 32 * 1024 * 1024,
  /** 单个图标代理响应上限（字节）。 */
  iconBytes: 512 * 1024,
} as const;

/** 内置插件描述：核心据此生成默认列表并按同源入口装载。 */
export interface BuiltinPluginDescriptor {
  /** 插件 ID，约定与目录名一致。 */
  id: string;
  identifier: BaseIdentifier;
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
    id: 'builtin-background',
    identifier: 'background',
    name: '背景',
    description: '绘制基础背景：跟随主题、渐变、纯色或图片',
    dir: 'builtin-background',
    entry: '/plugins/builtin-background.js',
    file: 'builtin-background.js',
  },
  {
    id: 'builtin-search',
    identifier: 'search',
    name: '搜索',
    description: '基础搜索框与搜索引擎配置',
    dir: 'builtin-search',
    entry: '/plugins/builtin-search.js',
    file: 'builtin-search.js',
  },
  {
    id: 'builtin-nav',
    identifier: 'nav',
    name: '导航',
    description: '导航展示、多环境切换与基础导航编辑',
    dir: 'builtin-nav',
    entry: '/plugins/builtin-nav.js',
    file: 'builtin-nav.js',
  },
  {
    id: 'builtin-login',
    identifier: 'login',
    name: '登录页',
    description: '需要访问验证时显示登录表单',
    dir: 'builtin-login',
    entry: '/plugins/builtin-login.js',
    file: 'builtin-login.js',
  },
] as const;

/**
 * 固定在有序列表最底层的基础插件。它们始终位于扩展插件之下且顺序固定，
 * 不可排序；扩展插件只能叠放在基础层之上。
 */
export const BASE_LAYER_PLUGIN_IDS = [
  'builtin-background',
  'builtin-search',
  'builtin-nav',
  'builtin-login',
] as const;

export function isBaseLayerPlugin(id: string): boolean {
  return (BASE_LAYER_PLUGIN_IDS as readonly string[]).includes(id);
}

/** 默认启用的内置插件：全部基础层插件默认启用。 */
export const DEFAULT_ENABLED_PLUGIN_IDS: readonly string[] = [...BASE_LAYER_PLUGIN_IDS];

export function findBuiltin(id: string): BuiltinPluginDescriptor | undefined {
  return BUILTIN_PLUGINS.find((p) => p.id === id);
}

/** 仓库索引文件名：放在仓库根目录，声明仓库内可安装的插件。 */
export const REPOSITORY_INDEX_FILE = 'startpage-plugins.json';
/** 插件信息文件名：与入口文件同目录，声明展示信息。 */
export const PLUGIN_INFO_FILE = 'plugin.json';
/** 仓库索引结构版本。 */
export const REPOSITORY_SCHEMA_VERSION = 1;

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
