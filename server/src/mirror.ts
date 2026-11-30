/**
 * 插件安装来源处理：
 * - 同源相对路径（如 `/plugins/foo.js`）直接作为入口，由静态托管分发；
 * - 远程 http(s) 地址抓取后镜像到数据目录，返回同源资产入口。
 */
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { DataStore } from './store';
import { MIRROR_TIMEOUT_MS } from './config';
import { HttpError, fetchWithTimeout } from './http';

const SAFE_RELATIVE_ENTRY = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]+$/;

/** 同源入口路径是否安全：以单个 `/` 开头、无穿越、无查询与反斜杠。 */
export function isSafeSameOriginEntry(entry: unknown): entry is string {
  if (typeof entry !== 'string') return false;
  const trimmed = entry.trim();
  if (!trimmed) return false;
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return false;
  if (trimmed.includes('\\') || trimmed.includes('?') || trimmed.includes('#')) return false;
  if (!SAFE_RELATIVE_ENTRY.test(trimmed)) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    return false;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return false;
  return !decoded.split('/').some((segment) => segment === '.' || segment === '..');
}

export function isRemoteHttpSource(source: string): boolean {
  return /^https?:\/\//i.test(source.trim());
}

export interface MirrorResult {
  entry: string;
  hash?: string;
  bytes?: number;
}

/** 解析并镜像插件来源；远程入口流式写入数据目录。 */
export async function mirrorPlugin(
  store: DataStore,
  source: string,
  fetchImpl: typeof fetch,
  timeoutMs: number = MIRROR_TIMEOUT_MS,
): Promise<MirrorResult> {
  if (typeof source !== 'string' || !source.trim()) {
    throw new HttpError(400, 'source 必须是非空字符串');
  }
  const trimmed = source.trim();

  // 同源相对路径：直接交给静态托管，无需抓取。
  if (trimmed.startsWith('/')) {
    if (!isSafeSameOriginEntry(trimmed)) {
      throw new HttpError(400, '同源插件入口路径非法');
    }
    if (!/\.m?js$/i.test(trimmed)) {
      throw new HttpError(400, '同源插件入口必须是 .js 或 .mjs 文件');
    }
    return { entry: trimmed };
  }

  if (!isRemoteHttpSource(trimmed)) {
    throw new HttpError(400, '插件来源仅支持 http(s) 链接或同源相对路径');
  }
  let target: URL;
  try {
    target = new URL(trimmed);
  } catch {
    throw new HttpError(400, '插件来源不是合法 URL');
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw new HttpError(400, '插件来源仅支持 http(s) 链接');
  }

  const response = await fetchWithTimeout(fetchImpl, target.href, timeoutMs, {
    redirect: 'follow',
    headers: { accept: 'text/javascript, application/javascript, */*' },
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new HttpError(502, `抓取插件失败：HTTP ${response.status}`);
  }

  if (!response.body) throw new HttpError(502, '插件内容为空');
  const stream = Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>);
  const record = await store.savePluginAssetStream(stream, { rejectEmpty: true });
  return { entry: record.entry, hash: record.hash, bytes: record.bytes };
}
