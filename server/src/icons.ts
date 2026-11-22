/**
 * 图标代理：抓取远程图标并按 URL 散列缓存到数据目录。
 *
 * 安全约束：仅允许 http/https；拒绝云元数据地址（含重定向目标）；上游超时 8s；
 * 单图上限 512KB；失败统一返回 JSON 错误由路由层输出。
 */
import { LIMITS } from '@shared';
import type { DataStore } from './store';
import { ICON_PROXY_TIMEOUT_MS } from './config';
import {
  HttpError,
  PayloadTooLargeError,
  fetchWithTimeout,
  readResponseBytes,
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

const MAX_REDIRECTS = 3;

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
  data: Buffer;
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
): Promise<IconProxyResult> {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new HttpError(400, '缺少 url 参数');
  }
  if (rawUrl.length > LIMITS.urlLength) {
    throw new HttpError(400, '图标地址过长');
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
      data: cached.data,
      contentType: mimeForExtension(`.${cached.ext}`) ?? 'application/octet-stream',
      ext: cached.ext,
      cached: true,
    };
  }

  let current = target;
  let response: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    assertAllowedIconUrl(current);
    const res = await fetchWithTimeout(fetchImpl, current.href, timeoutMs, {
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
      response = null;
      continue;
    }
    response = res;
    break;
  }
  if (!response) {
    throw new HttpError(502, '图标地址重定向次数过多');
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

  let data: Buffer;
  try {
    data = await readResponseBytes(response, LIMITS.iconBytes);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      throw new HttpError(502, `图标超过 ${Math.floor(LIMITS.iconBytes / 1024)}KB 上限`);
    }
    throw error;
  }
  if (data.length === 0) {
    throw new HttpError(502, '图标内容为空');
  }

  const ext = extensionForMime(mime) ?? urlExtension ?? 'bin';
  const contentType = looksImage
    ? mime === 'image/jpg'
      ? 'image/jpeg'
      : mime
    : (mimeForExtension(`.${ext}`) ?? 'application/octet-stream');
  if (ext !== 'bin') {
    await store.writeIconCache(cacheKey, ext, data);
  }
  return { data, contentType, ext, cached: false };
}
