/**
 * 鉴权：scrypt 密码散列、HMAC 签名会话 Cookie、Bearer 兼容、登录失败限速。
 *
 * 会话无服务端存储：Cookie 值为 `v1.<payload>.<hmac>`，payload 内含签发与过期时间，
 * 签名密钥保存在 `auth.json`，因此重启服务后已登录会话仍然有效。
 */
import { createHmac, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import type { ScryptOptions } from 'node:crypto';
import { SESSION_COOKIE } from '@shared';
import type { AuthState } from '@shared';
import type { AppOptions, LoginRateLimitOptions } from './config';
import { DEFAULT_LOGIN_RATE_LIMIT, SESSION_TTL_MS } from './config';
import { HttpError } from './http';
import type { DataStore } from './store';
import type { AuthFile, StoredPassword } from './types';
import { safeEqualString } from './util';

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 32;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

/** 访问密码长度约束。 */
export const PASSWORD_MIN_LENGTH = 1;
export const PASSWORD_MAX_LENGTH = 256;

const SESSION_VERSION = 'v1';
const SESSION_CLOCK_SKEW_MS = 5 * 60 * 1000;

function scryptAsync(
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keylen, options, (error, derived) => {
      if (error) reject(error);
      else resolve(derived);
    });
  });
}

/** 生成 scrypt 散列；参数随散列保存以便未来升级强度。 */
export async function hashPassword(password: string): Promise<StoredPassword> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM,
  });
  return {
    salt: salt.toString('base64'),
    hash: hash.toString('base64'),
    n: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    keylen: SCRYPT_KEYLEN,
    updatedAt: new Date().toISOString(),
  };
}

/** 以恒定时长校验 scrypt 散列。 */
export async function verifyStoredPassword(
  stored: StoredPassword,
  password: string,
): Promise<boolean> {
  try {
    const expected = Buffer.from(stored.hash, 'base64');
    const keylen = expected.length > 0 ? expected.length : stored.keylen;
    const actual = await scryptAsync(password, Buffer.from(stored.salt, 'base64'), keylen, {
      N: stored.n,
      r: stored.r,
      p: stored.p,
      maxmem: SCRYPT_MAXMEM,
    });
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

const SESSION_COOKIE_MAX_AGE = Math.floor(SESSION_TTL_MS / 1000);

export function buildSessionCookie(token: string, secure: boolean): string {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_COOKIE_MAX_AGE}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSessionCookie(secure: boolean): string {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/** 登录失败限速：窗口内失败达到阈值后封禁一段时间。 */
export class LoginRateLimiter {
  private readonly attempts = new Map<string, { failures: number[]; blockedUntil: number }>();
  private readonly options: LoginRateLimitOptions;

  constructor(options: LoginRateLimitOptions = DEFAULT_LOGIN_RATE_LIMIT) {
    this.options = options;
  }

  /** 返回需要等待的秒数；null 表示允许尝试。 */
  retryAfter(ip: string, now: number = Date.now()): number | null {
    const entry = this.attempts.get(ip);
    if (!entry) return null;
    if (entry.blockedUntil > now) {
      return Math.max(1, Math.ceil((entry.blockedUntil - now) / 1000));
    }
    if (entry.blockedUntil > 0) {
      entry.blockedUntil = 0;
      entry.failures = [];
    }
    entry.failures = entry.failures.filter((at) => now - at < this.options.windowMs);
    return null;
  }

  recordFailure(ip: string, now: number = Date.now()): void {
    const entry = this.attempts.get(ip) ?? { failures: [], blockedUntil: 0 };
    entry.failures = entry.failures.filter((at) => now - at < this.options.windowMs);
    entry.failures.push(now);
    if (entry.failures.length >= this.options.maxFailures) {
      entry.blockedUntil = now + this.options.blockMs;
      entry.failures = [];
    }
    this.attempts.set(ip, entry);
    this.prune(now);
  }

  recordSuccess(ip: string): void {
    this.attempts.delete(ip);
  }

  private prune(now: number): void {
    if (this.attempts.size <= 512) return;
    for (const [ip, entry] of this.attempts) {
      if (entry.blockedUntil <= now && entry.failures.length === 0) {
        this.attempts.delete(ip);
      }
    }
  }
}

export type LoginResult =
  | { ok: true; token: string; auth: AuthState }
  | { ok: false; error: string };

export class AuthManager {
  private readonly store: DataStore;
  private readonly options: AppOptions;
  private readonly rateLimiter: LoginRateLimiter;
  private secretPromise: Promise<string> | null = null;

  constructor(store: DataStore, options: AppOptions) {
    this.store = store;
    this.options = options;
    this.rateLimiter = new LoginRateLimiter(
      options.loginRateLimit ?? DEFAULT_LOGIN_RATE_LIMIT,
    );
  }

  private now(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  /** 是否需要鉴权：`STARTPAGE_AUTH=off` 优先关闭；否则环境密码或已存散列任一存在即开启。 */
  isRequired(): boolean {
    if (this.options.authDisabled) return false;
    if (this.options.envPassword) return true;
    return Boolean(this.store.getAuthFile()?.password);
  }

  async authState(token: string | null): Promise<AuthState> {
    if (!this.isRequired()) {
      return { required: false, authenticated: true, method: 'none' };
    }
    const authenticated = token ? await this.verifySession(token) : false;
    return { required: true, authenticated, method: 'password' };
  }

  /** 登录失败限速查询；返回等待秒数或 null。 */
  loginRetryAfter(ip: string): number | null {
    return this.rateLimiter.retryAfter(ip, this.now());
  }

  recordLoginFailure(ip: string): void {
    this.rateLimiter.recordFailure(ip, this.now());
  }

  recordLoginSuccess(ip: string): void {
    this.rateLimiter.recordSuccess(ip);
  }

  /**
   * 校验密码并签发会话。
   * 未配置密码时返回已认证状态（不签发 Cookie）。
   */
  async login(password: string): Promise<LoginResult> {
    if (!this.isRequired()) {
      return { ok: true, token: '', auth: await this.authState(null) };
    }
    const valid = await this.verifyPassword(password);
    if (!valid) return { ok: false, error: '密码错误' };
    const token = await this.createSession();
    return {
      ok: true,
      token,
      auth: { required: true, authenticated: true, method: 'password' },
    };
  }

  /**
   * 设置或更换访问密码，并签发当前请求的会话。
   * 环境变量密码与关闭鉴权两种模式下拒绝写入。
   */
  async setPassword(password: string): Promise<{ token: string }> {
    if (this.options.authDisabled) {
      throw new HttpError(409, '鉴权已通过 STARTPAGE_AUTH=off 关闭，无法设置访问密码');
    }
    if (this.options.envPassword) {
      throw new HttpError(409, '访问密码由 STARTPAGE_PASSWORD 环境变量管理，无法通过接口修改');
    }
    // 更换密码时轮换会话密钥，使此前签发的所有会话立即失效。
    const secret = randomBytes(32).toString('base64url');
    this.secretPromise = Promise.resolve(secret);
    const passwordHash = await hashPassword(password);
    await this.store.saveAuthFile({
      version: 1,
      sessionSecret: secret,
      password: passwordHash,
      updatedAt: new Date(this.now()).toISOString(),
    });
    return { token: await this.createSession() };
  }

  private async verifyPassword(password: string): Promise<boolean> {
    const envPassword = this.options.envPassword;
    if (envPassword) return safeEqualString(password, envPassword);
    const stored = this.store.getAuthFile()?.password;
    if (!stored) return false;
    return verifyStoredPassword(stored, password);
  }

  /** 会话签名密钥：内存缓存 + auth.json 持久化，首次使用时生成。 */
  private ensureSecret(): Promise<string> {
    if (!this.secretPromise) {
      this.secretPromise = this.loadOrCreateSecret().catch((error: unknown) => {
        this.secretPromise = null;
        throw error;
      });
    }
    return this.secretPromise;
  }

  private async loadOrCreateSecret(): Promise<string> {
    const current = this.store.getAuthFile();
    if (current?.sessionSecret) return current.sessionSecret;
    const secret = randomBytes(32).toString('base64url');
    await this.store.saveAuthFile({
      version: 1,
      sessionSecret: secret,
      updatedAt: new Date(this.now()).toISOString(),
    });
    return secret;
  }

  private async createSession(): Promise<string> {
    const secret = await this.ensureSecret();
    const issuedAt = this.now();
    const payload = Buffer.from(
      JSON.stringify({ iat: issuedAt, exp: issuedAt + SESSION_TTL_MS }),
      'utf8',
    ).toString('base64url');
    const signature = createHmac('sha256', secret)
      .update(`${SESSION_VERSION}.${payload}`)
      .digest('base64url');
    return `${SESSION_VERSION}.${payload}.${signature}`;
  }

  private async verifySession(token: string): Promise<boolean> {
    try {
      const parts = token.split('.');
      if (parts.length !== 3 || parts[0] !== SESSION_VERSION) return false;
      const payloadPart = parts[1] ?? '';
      const signaturePart = parts[2] ?? '';
      const secret = await this.ensureSecret();
      const expected = createHmac('sha256', secret)
        .update(`${SESSION_VERSION}.${payloadPart}`)
        .digest('base64url');
      if (signaturePart.length !== expected.length) return false;
      if (!timingSafeEqual(Buffer.from(signaturePart), Buffer.from(expected))) return false;
      const decoded = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as unknown;
      if (typeof decoded !== 'object' || decoded === null) return false;
      const payload = decoded as { iat?: unknown; exp?: unknown };
      if (typeof payload.iat !== 'number' || typeof payload.exp !== 'number') return false;
      const now = this.now();
      if (payload.exp <= now) return false;
      if (payload.iat > now + SESSION_CLOCK_SKEW_MS) return false;
      return true;
    } catch {
      return false;
    }
  }
}
