/**
 * 服务端运行配置：环境变量解析与默认值。
 */
import path from 'node:path';
import { APP_VERSION } from '@shared';
import type { EmbeddedAssets } from './types';
import type { GitRunner } from './repository';

export const DEFAULT_PORT = 8787;
export const DEFAULT_HOST = '0.0.0.0';
export const DEFAULT_DATA_DIR = './data';
export const DEFAULT_STATIC_DIR = './dist/web';

/**
 * JSON 请求体上限（字节）。默认不设上限：设置数据可包含上传文件（data URL），
 * 体积由部署方的反向代理与磁盘能力决定；需要限制时可在代理层配置。
 */
export const MAX_JSON_BODY_BYTES = Number.POSITIVE_INFINITY;
/** 图标代理上游超时。 */
export const ICON_PROXY_TIMEOUT_MS = 8_000;
/** 远程插件镜像上游超时。 */
export const MIRROR_TIMEOUT_MS = 15_000;
/** 会话有效期。 */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** 登录失败限速参数。 */
export interface LoginRateLimitOptions {
  /** 窗口期内允许的失败次数。 */
  maxFailures: number;
  /** 统计窗口。 */
  windowMs: number;
  /** 触发后封禁时长。 */
  blockMs: number;
}

export const DEFAULT_LOGIN_RATE_LIMIT: LoginRateLimitOptions = {
  maxFailures: 5,
  windowMs: 60_000,
  blockMs: 5 * 60_000,
};

/** 服务端全部可配置项。`createApp` / `startServer` 接受其部分字段覆盖环境变量。 */
export interface AppOptions {
  /** 数据目录：state.json、auth.json、plugins/、icons/、plugin-storage/。 */
  dataDir: string;
  /** 前端静态资源目录。 */
  staticDir: string;
  /** 版本号，写入 `/api/health` 与状态 meta。 */
  version: string;
  /** 监听地址，仅 `startServer` 使用。 */
  host: string;
  /** 监听端口，仅 `startServer` 使用；0 表示随机端口。 */
  port: number;
  /** STARTPAGE_PASSWORD：环境变量访问密码。 */
  envPassword?: string;
  /** STARTPAGE_AUTH=off：完全关闭鉴权。 */
  authDisabled: boolean;
  /** STARTPAGE_TRUST_PROXY=1：信任 X-Forwarded-For。 */
  trustProxy: boolean;
  /**
   * SEA 内嵌资源读取器；默认惰性加载 `node:sea`。
   * 显式传 `null` 表示禁用内嵌资源（仅文件系统）。
   */
  embeddedAssets?: EmbeddedAssets | null;
  /** 注入 fetch 实现，便于测试。 */
  fetchImpl?: typeof fetch;
  /** 登录失败限速参数。 */
  loginRateLimit?: LoginRateLimitOptions;
  /** 当前时间（毫秒），便于测试。 */
  now?: () => number;
  /** 注入 git 拉取实现，便于测试；默认使用系统 git 命令。 */
  gitRunner?: GitRunner;
}

function parsePort(raw: string | undefined): number {
  if (!raw || !raw.trim()) return DEFAULT_PORT;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0 || value > 65535) return DEFAULT_PORT;
  return value;
}

/** 从环境变量读取配置；所有相对路径基于 `cwd` 解析为绝对路径。 */
export function loadEnvOptions(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): AppOptions {
  const dataDir = path.resolve(cwd, env.DATA_DIR?.trim() || DEFAULT_DATA_DIR);
  const staticDir = path.resolve(cwd, env.STATIC_DIR?.trim() || DEFAULT_STATIC_DIR);
  const envPassword = env.STARTPAGE_PASSWORD ?? '';
  const authDisabled = (env.STARTPAGE_AUTH ?? '').trim().toLowerCase() === 'off';
  return {
    dataDir,
    staticDir,
    version: APP_VERSION,
    host: env.HOST?.trim() || DEFAULT_HOST,
    port: parsePort(env.PORT),
    ...(envPassword ? { envPassword } : {}),
    authDisabled,
    trustProxy: (env.STARTPAGE_TRUST_PROXY ?? '').trim() === '1',
    loginRateLimit: { ...DEFAULT_LOGIN_RATE_LIMIT },
    now: Date.now,
  };
}

/** 环境变量配置与调用方覆盖项合并。 */
export function resolveAppOptions(
  overrides: Partial<AppOptions> = {},
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): AppOptions {
  return { ...loadEnvOptions(env, cwd), ...overrides };
}
