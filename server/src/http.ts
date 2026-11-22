/**
 * HTTP 基础能力：统一错误、响应输出、安全响应头、请求体解析、Cookie 与客户端 IP。
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { SESSION_COOKIE } from '@shared';
import { MAX_JSON_BODY_BYTES } from './config';

export interface HttpErrorOptions {
  details?: string[];
  headers?: Record<string, string>;
}

/** 可被统一错误处理捕获的业务错误，携带 HTTP 状态码。 */
export class HttpError extends Error {
  readonly status: number;
  readonly details?: string[];
  readonly headers?: Record<string, string>;

  constructor(status: number, message: string, options: HttpErrorOptions = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    if (options.details) this.details = options.details;
    if (options.headers) this.headers = options.headers;
  }
}

/** 上游响应体超过上限。 */
export class PayloadTooLargeError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number) {
    super(`响应体超过 ${maxBytes} 字节上限`);
    this.name = 'PayloadTooLargeError';
    this.maxBytes = maxBytes;
  }
}

/**
 * 安全响应头。CSP 兼顾动态 import 的 Blob URL 与插件 Shadow DOM 内联样式。
 * 通过 HTTPS 直连时追加 HSTS。
 */
export function applySecurityHeaders(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https: http:",
      "font-src 'self' data:",
      "connect-src 'self' blob: https: http:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
    ].join('; '),
  );
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
  if ((req.socket as { encrypted?: boolean } | undefined)?.encrypted) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(json)),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(json);
}

export interface BinaryResponseOptions {
  headers?: Record<string, string>;
  /** HEAD 请求只发送响应头。 */
  head?: boolean;
}

export function sendBytes(
  res: ServerResponse,
  status: number,
  data: Uint8Array,
  contentType: string,
  options: BinaryResponseOptions = {},
): void {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': String(buffer.length),
    ...options.headers,
  });
  if (options.head) {
    res.end();
    return;
  }
  res.end(buffer);
}

export function sendText(
  res: ServerResponse,
  status: number,
  text: string,
  contentType = 'text/plain; charset=utf-8',
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': String(Buffer.byteLength(text)),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(text);
}

/** 统一失败响应：`{ ok:false, error, details? }`。 */
export function sendError(
  res: ServerResponse,
  status: number,
  error: string,
  details?: string[],
  headers: Record<string, string> = {},
): void {
  sendJson(res, status, details && details.length > 0 ? { ok: false, error, details } : { ok: false, error }, headers);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    if (!name) continue;
    let value = part.slice(index + 1).trim();
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
      value = value.slice(1, -1);
    }
    try {
      result[name] = decodeURIComponent(value);
    } catch {
      result[name] = value;
    }
  }
  return result;
}

/** 会话令牌来源：Cookie `sp_session` 优先，其次 `Authorization: Bearer`。 */
export function extractSessionToken(req: IncomingMessage): string | null {
  const cookie = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (cookie) return cookie;
  const authorization = req.headers.authorization;
  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match?.[1]?.trim()) return match[1].trim();
  }
  return null;
}

/** 客户端 IP；仅在 trustProxy 时读取 X-Forwarded-For。 */
export function getRequestIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const raw = req.headers['x-forwarded-for'];
    const value = Array.isArray(raw) ? raw[0] : raw;
    const first = value?.split(',')[0]?.trim();
    if (first) return first;
  }
  return req.socket?.remoteAddress ?? 'unknown';
}

/**
 * 读取 JSON 请求体：上限 8MB、解析失败 400、超限 413。
 * 超限时不再消费数据（由调用方的响应关闭连接），保证错误响应能发出。
 */
export async function readJsonBody(
  req: IncomingMessage,
  maxBytes: number = MAX_JSON_BODY_BYTES,
): Promise<unknown> {
  const declared = Number(req.headers['content-length'] ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    throw new HttpError(413, `请求体超过 ${Math.floor(maxBytes / 1024 / 1024)}MB 上限`);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  let exceeded = false;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += buffer.length;
    if (total > maxBytes) {
      exceeded = true;
      continue;
    }
    chunks.push(buffer);
  }
  if (exceeded) {
    throw new HttpError(413, `请求体超过 ${Math.floor(maxBytes / 1024 / 1024)}MB 上限`);
  }
  if (total === 0) throw new HttpError(400, '请求体不能为空');
  const text = Buffer.concat(chunks, total).toString('utf8');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, '请求体不是合法的 JSON');
  }
}

/** 读取上游响应体并限制体积，超限抛 PayloadTooLargeError。 */
export async function readResponseBytes(
  response: Response,
  maxBytes: number,
): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new PayloadTooLargeError(maxBytes);
  }
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const buffer = Buffer.from(value);
    total += buffer.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new PayloadTooLargeError(maxBytes);
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, total);
}

/** 带超时的 fetch；超时统一转为可读错误。 */
export async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  timeoutMs: number,
  init: RequestInit = {},
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new HttpError(504, `请求上游超时（${Math.floor(timeoutMs / 1000)}s）`);
    }
    throw new HttpError(502, `请求上游失败：${(error as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}
