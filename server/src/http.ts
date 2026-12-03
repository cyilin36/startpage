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
      "style-src 'self' 'unsafe-inline' https: http:",
      "img-src 'self' data: blob: https: http:",
      "font-src 'self' data: https: http:",
      "media-src 'self' data: blob: https: http:",
      "connect-src 'self' blob: https: http: ws: wss:",
      "frame-src 'self' https: http:",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
    ].join('; '),
  );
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

/**
 * 读取 JSON 请求体：默认不设体积上限，解析失败返回 400。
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

/** 读取二进制请求体（带体积上限，用于压缩包上传等场景）。 */
export async function readBinaryBody(
  req: IncomingMessage,
  maxBytes: number,
): Promise<Buffer> {
  const declared = Number(req.headers['content-length'] ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    throw new HttpError(413, `上传文件超过 ${Math.floor(maxBytes / 1024 / 1024)}MB 上限`);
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
    throw new HttpError(413, `上传文件超过 ${Math.floor(maxBytes / 1024 / 1024)}MB 上限`);
  }
  if (total === 0) throw new HttpError(400, '上传文件不能为空');
  return Buffer.concat(chunks, total);
}

/** 从 `multipart/form-data` 请求体提取上传的文件（优先匹配 `file` 或 `archive` 字段）。 */
export function extractMultipartFile(
  rawBody: Buffer,
  contentType: string,
): { buffer: Buffer; filename?: string } {
  const boundaryMatch = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2];
  if (!boundary) {
    throw new HttpError(400, '无效的表单上传数据');
  }

  const delimiter = Buffer.from(`--${boundary}`, 'utf8');
  const headerSep = Buffer.from('\r\n\r\n', 'utf8');
  let cursor = rawBody.indexOf(delimiter);
  if (cursor < 0) {
    throw new HttpError(400, '无效的表单上传数据');
  }

  let fallback: { buffer: Buffer; filename?: string } | undefined;
  while (cursor >= 0) {
    const afterDelimiter = cursor + delimiter.length;
    if (rawBody.subarray(afterDelimiter, afterDelimiter + 2).equals(Buffer.from('--', 'utf8'))) {
      break;
    }
    const headerStart = rawBody[afterDelimiter] === 0x0d && rawBody[afterDelimiter + 1] === 0x0a
      ? afterDelimiter + 2
      : afterDelimiter;
    const headerEnd = rawBody.indexOf(headerSep, headerStart);
    if (headerEnd < 0) break;

    const nextDelimiter = rawBody.indexOf(delimiter, headerEnd + headerSep.length);
    if (nextDelimiter < 0) break;

    let bodyEnd = nextDelimiter;
    if (bodyEnd >= 2 && rawBody[bodyEnd - 2] === 0x0d && rawBody[bodyEnd - 1] === 0x0a) {
      bodyEnd -= 2;
    }

    const headerText = rawBody.subarray(headerStart, headerEnd).toString('utf8');
    const disposition = /^content-disposition:\s*(.+)$/im.exec(headerText)?.[1] ?? '';
    const fieldName = /(?:^|;)\s*name="([^"]*)"/i.exec(disposition)?.[1];
    const filenameStar = /(?:^|;)\s*filename\*=(?:UTF-8''|utf-8'')([^;\r\n]+)/i.exec(disposition)?.[1];
    const filenamePlain = /(?:^|;)\s*filename="([^"]*)"/i.exec(disposition)?.[1];
    let filename = filenamePlain;
    if (filenameStar) {
      try {
        filename = decodeURIComponent(filenameStar.trim());
      } catch {
        filename = filenameStar.trim();
      }
    }

    if (filename !== undefined || fieldName === 'file' || fieldName === 'archive') {
      const partBuffer = rawBody.subarray(headerEnd + headerSep.length, bodyEnd);
      if (partBuffer.length > 0) {
        const candidate = { buffer: partBuffer, ...(filename ? { filename } : {}) };
        if (fieldName === 'file' || fieldName === 'archive') return candidate;
        fallback ??= candidate;
      }
    }

    cursor = nextDelimiter;
  }

  if (!fallback) {
    throw new HttpError(400, '未找到上传的插件压缩包文件');
  }
  return fallback;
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
    const signal = init.signal ? AbortSignal.any([controller.signal, init.signal]) : controller.signal;
    return await fetchImpl(url, { ...init, signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new HttpError(504, `请求上游超时（${Math.floor(timeoutMs / 1000)}s）`);
    }
    throw new HttpError(502, `请求上游失败：${(error as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}
