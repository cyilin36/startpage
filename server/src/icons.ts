/**
 * 图标代理：抓取远程图标并按 URL 散列缓存到数据目录。
 *
 * 每次重定向都校验地址，只缓存完整响应。
 */
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import type { DataStore } from './store';
import { ICON_PROXY_TIMEOUT_MS } from './config';
import {
  HttpError,
  fetchWithTimeout,
} from './http';
import {
  extensionForMime,
  imageExtensionFromPath,
  mimeForExtension,
  sha256Hex,
} from './util';

/** 云元数据服务地址，禁止经代理访问。 */
const BLOCKED_ICON_HOSTS: ReadonlySet<string> = new Set([
  '169.254.169.254',
  '100.100.100.200',
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.internal',
]);

export function isBlockedIconHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (BLOCKED_ICON_HOSTS.has(host)) return true;
  if (host.endsWith('.metadata.google.internal')) return true;
  // IPv4-mapped IPv6 形式。
  if (host === '::ffff:169.254.169.254' || host === '::ffff:100.100.100.200') return true;
  return false;
}

function assertAllowedIconUrl(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, '图标代理仅支持 http 与 https 地址');
  }
  if (isBlockedIconHost(url.hostname)) {
    throw new HttpError(403, '该地址为云元数据服务，禁止通过图标代理访问');
  }
}

export interface IconProxyResult {
  data: Readable;
  contentType: string;
  ext: string;
  /** 是否命中本地缓存。 */
  cached: boolean;
}

/** 抓取并缓存图标；失败抛 HttpError。 */
export async function proxyIcon(
  store: DataStore,
  rawUrl: unknown,
  fetchImpl: typeof fetch,
  timeoutMs: number = ICON_PROXY_TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<IconProxyResult> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new HttpError(400, '缺少 url 参数');
  }
  let target: URL;
  try {
    target = new URL(rawUrl.trim());
  } catch {
    throw new HttpError(400, '图标地址不是合法 URL');
  }
  assertAllowedIconUrl(target);

  const cacheKey = sha256Hex(target.href);
  const cached = await store.readIconCache(cacheKey);
  if (cached) {
    return {
      data: createReadStream(cached.file),
      contentType: mimeForExtension(`.${cached.ext}`) ?? 'application/octet-stream',
      ext: cached.ext,
      cached: true,
    };
  }

  let current = target;
  let response: Response;
  const visited = new Set<string>();
  for (;;) {
    current.hash = '';
    if (visited.has(current.href)) throw new HttpError(502, '图标地址重定向循环');
    visited.add(current.href);
    assertAllowedIconUrl(current);
    const res = await fetchWithTimeout(fetchImpl, current.href, timeoutMs, {
      signal,
      redirect: 'manual',
      headers: {
        accept: 'image/*,*/*;q=0.8',
        'user-agent': 'startpage-icon-proxy/0.1',
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      await res.body?.cancel().catch(() => undefined);
      if (!location) {
        throw new HttpError(502, `图标源返回重定向但缺少 Location（HTTP ${res.status}）`);
      }
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new HttpError(502, '图标源返回了非法重定向地址');
      }
      current = next;
      continue;
    }
    response = res;
    break;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new HttpError(502, `图标源返回 HTTP ${response.status}`);
  }

  const rawContentType = response.headers.get('content-type') ?? '';
  const mime = rawContentType.split(';')[0]?.trim().toLowerCase() ?? '';
  const urlExtension = imageExtensionFromPath(current.pathname);
  const looksImage = mime.startsWith('image/');
  const genericBinary = mime === 'application/octet-stream' && Boolean(urlExtension);
  if (!looksImage && !genericBinary) {
    await response.body?.cancel().catch(() => undefined);
    throw new HttpError(502, `图标源响应不是图片${mime ? `：${mime}` : ''}`);
  }

  if (!response.body) throw new HttpError(502, '图标内容为空');
  const reader = response.body.getReader();
  let first = await reader.read();
  while (!first.done && !first.value.length) first = await reader.read();
  if (first.done) throw new HttpError(502, '图标内容为空');
  async function* chunks(initial: Uint8Array) {
    try {
      yield initial;
      for (;;) {
        const next = await reader.read();
        if (next.done) return;
        yield next.value;
      }
    } finally { await reader.cancel().catch(() => undefined); }
  }

  const ext = extensionForMime(mime) ?? urlExtension ?? 'bin';
  const contentType = looksImage
    ? mime === 'image/jpg'
      ? 'image/jpeg'
      : mime
    : (mimeForExtension(`.${ext}`) ?? 'application/octet-stream');
  const bytes = chunks(first.value);
  const data = ext === 'bin'
    ? Readable.from(bytes)
    : createReadStream(await store.writeIconCache(cacheKey, ext, bytes));
  return { data, contentType, ext, cached: false };
}
