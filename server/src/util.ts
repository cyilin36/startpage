/**
 * 服务端通用工具：哈希、原子写入、MIME 映射、常量时间字符串比较。
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';

export function randomHex(bytes: number): string {
  return randomBytes(bytes).toString('hex');
}

export function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex');
}

/** 常量时间比较两个字符串（先取摘要，避免长度差异泄露）。 */
export function safeEqualString(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

/** JSON 序列化后的字节数；不可序列化时返回 Infinity。 */
export function byteLength(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value) ?? '');
  } catch {
    return Infinity;
  }
}

/** 深拷贝可序列化数据。 */
export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * 原子写入：同目录临时文件 + fsync + rename。
 * 避免进程中途退出导致 state.json / auth.json 半截损坏。
 */
export async function writeFileAtomic(
  filePath: string,
  data: string | Uint8Array | AsyncIterable<Uint8Array>,
  mode?: number,
): Promise<void> {
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${randomHex(4)}.tmp`);
  try {
    const handle = await open(tmp, 'w', mode);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, filePath);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** 扩展名 -> Content-Type。 */
export const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.bmp': 'image/bmp',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.xml': 'application/xml',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

/** Content-Type -> 图标缓存扩展名（不含点）。 */
const EXT_BY_MIME: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/svg+xml': 'svg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/bmp': 'bmp',
};

/** 图标缓存查找顺序；命中文件即返回。 */
export const ICON_CACHE_EXTENSIONS: readonly string[] = [
  'png',
  'jpg',
  'svg',
  'webp',
  'gif',
  'ico',
  'avif',
  'bmp',
];

export function mimeForExtension(ext: string): string | undefined {
  return MIME_BY_EXT[ext.toLowerCase()];
}

export function extensionForMime(mime: string): string | undefined {
  const base = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  return EXT_BY_MIME[base];
}

const IMAGE_PATH_EXTENSIONS: readonly string[] = [
  ...ICON_CACHE_EXTENSIONS,
  'jpeg',
];

/** URL 路径中的图片扩展名，用于 Content-Type 缺失时的补判。 */
export function imageExtensionFromPath(pathname: string): string | undefined {
  const match = /\.([a-z0-9]+)$/i.exec(pathname);
  const ext = match?.[1]?.toLowerCase();
  if (!ext || !IMAGE_PATH_EXTENSIONS.includes(ext)) return undefined;
  return ext === 'jpeg' ? 'jpg' : ext;
}

/** 向客户端安全的纯文本 404。 */
export function notFoundText(res: import('node:http').ServerResponse, message = 'Not Found'): void {
  res.writeHead(404, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(message)),
    'Cache-Control': 'no-store',
  });
  res.end(message);
}
