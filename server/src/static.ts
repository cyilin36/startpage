/**
 * 静态资源托管：文件系统优先，其次 Node SEA 内嵌资源，最后回退「静态目录缺失」提示页。
 *
 * 优先级（docs/api.md 的部署形态）：
 * 1. `STATIC_DIR` 下存在对应文件 -> 读取文件系统（开发 / 容器部署）。
 * 2. 运行于单二进制（SEA）-> 读取内嵌资源，key 为 `web/<相对路径>`。
 * 3. 两者都没有 -> 提示页；API 仍正常工作。
 *
 * 前端路由（无扩展名的路径）回退 `index.html` 并返回 200；`/api/*` 不进入此模块。
 */
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { APP_NAME, BUILTIN_PLUGINS } from '@shared';
import { HttpError, sendBytes } from './http';
import type { EmbeddedAssets } from './types';
import { mimeForExtension, sha256Hex } from './util';

const EMBEDDED_PREFIX = 'web/';
const INDEX_FILE = 'index.html';

interface IndexAppearance {
  protectedPage: boolean;
  title?: string;
  icon?: { assetUrl: string; type: string };
  wallpaper?: { src: string; blur: number; overlay: number };
}

const titleSlot = '<title id="sp-tab-title">起始页</title>';
function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function renderIndex(html: string, { title, icon, wallpaper }: IndexAppearance): string {
  const previewSlot = '<template id="sp-wallpaper-slot"></template>';
  if (wallpaper && html.includes(previewSlot)) {
    const { src, blur, overlay } = wallpaper;
    // HTML 属性与 CSS 字符串分别转义。模糊与遮罩同正式图层，从首帧生效。
    const cssUrl = escapeHtml(src.replace(/[\\"\n\r\f]/g, ch => `\\${ch.charCodeAt(0).toString(16)} `));
    html = html.replace(previewSlot, () => `<div id="sp-initial-wallpaper" aria-hidden="true" inert>` +
      `<div class="bg-layer" style="background-image:url(&quot;${cssUrl}&quot;);` +
      `background-size:cover;background-position:center;background-repeat:no-repeat;` +
      (blur ? `filter:blur(${blur}px);transform:scale(1.08);` : '') + `"></div>` +
      `<div class="bg-overlay" style="background-color:rgba(0,0,0,${overlay})"></div></div>`);
  }

  // 只替换应用自带的静态占位，不解析或修改其他 HTML 文档。
  return html.replace(titleSlot, () => {
    const label = title ? `<title id="sp-tab-title" data-sp-default-title="起始页">${escapeHtml(title)}</title>` : titleSlot;
    return icon
      ? `${label}<link rel="icon" data-sp-initial-icon href="${escapeHtml(icon.assetUrl)}" type="${escapeHtml(icon.type)}">`
      : label;
  });
}

let embeddedModulePromise: Promise<EmbeddedAssets | null> | null = null;

/** 惰性加载 `node:sea`；普通 Node 下 `isSea()` 返回 false。 */
export function loadEmbeddedAssets(): Promise<EmbeddedAssets | null> {
  if (!embeddedModulePromise) {
    embeddedModulePromise = import('node:sea')
      .then((module) => ({
        isSea: () => module.isSea(),
        getAsset: (key: string) => module.getAsset(key) as ArrayBuffer,
      }))
      .catch(() => null);
  }
  return embeddedModulePromise;
}

interface FileAsset {
  source: 'file';
  filePath: string;
  size: number;
  rel: string;
}

interface EmbeddedAsset {
  source: 'embedded';
  data: Buffer;
  rel: string;
}

type ResolvedAsset = FileAsset | EmbeddedAsset;

function resolveInsideRoot(rootDir: string, relative: string): string | null {
  const root = path.resolve(rootDir);
  const full = path.resolve(root, relative);
  if (full !== root && !full.startsWith(root + path.sep)) return null;
  return full;
}

/**
 * 把 URL pathname 归一化为相对路径；含穿越或非法编码时抛 400。
 * 返回 `{ rel, isDir }`，`rel` 不以 `/` 开头且不含空段。
 */
export function normalizeStaticPath(pathname: string): { rel: string; isDir: boolean } {
  if (pathname.length > 4096) throw new HttpError(414, '请求路径过长');
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, '请求路径编码非法');
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    throw new HttpError(400, '请求路径非法');
  }
  const segments: string[] = [];
  for (const segment of decoded.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') throw new HttpError(400, '请求路径非法');
    segments.push(segment);
  }
  return { rel: segments.join('/'), isDir: decoded.endsWith('/') || segments.length === 0 };
}

function cacheControlFor(rel: string, isDir: boolean): string {
  if (isDir || rel.endsWith('.html')) return 'no-cache';
  if (rel.startsWith('assets/')) return 'public, max-age=31536000, immutable';
  if (rel.startsWith('plugins/')) return 'no-cache';
  return 'public, max-age=3600';
}

function hintPageHtml(staticDir: string): string {
  const safeDir = staticDir
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${APP_NAME} · 服务端</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
    font: 16px/1.7 system-ui, -apple-system, "Segoe UI", "PingFang SC", sans-serif;
    background: #0f1115; color: #e6e8ee; }
  main { max-width: 640px; padding: 40px 24px; }
  h1 { font-size: 22px; margin: 0 0 16px; }
  p, li { color: #b6bcc8; }
  code { padding: 2px 6px; border-radius: 4px; background: #1c2028; color: #d7e3ff; }
  a { color: #7aa7ff; }
</style>
</head>
<body>
<main>
  <h1>${APP_NAME}服务端已启动</h1>
  <p>未找到前端静态资源（<code>STATIC_DIR</code>：${safeDir}），当前仅提供 <code>/api</code> 接口。</p>
  <ul>
    <li>开发模式：前端由 Vite 开发服务器托管，默认地址 <code>http://127.0.0.1:5173</code>。</li>
    <li>生产模式：先执行 <code>pnpm build</code>，或将 <code>STATIC_DIR</code> 指向前端产物目录。</li>
  </ul>
  <p>服务端健康检查：<a href="/api/health">/api/health</a></p>
</main>
</body>
</html>`;
}

/** 静态资源处理器；每个服务端实例一个。 */
export class StaticHandler {
  private readonly rootDir: string;
  private readonly embeddedOverride: EmbeddedAssets | null | undefined;

  constructor(rootDir: string, embedded?: EmbeddedAssets | null) {
    this.rootDir = rootDir;
    this.embeddedOverride = embedded;
  }

  async serve(req: IncomingMessage, res: ServerResponse, pathname: string, indexAppearance?: () => Promise<IndexAppearance>): Promise<void> {
    const head = req.method === 'HEAD';
    const { rel, isDir } = normalizeStaticPath(pathname);

    const exact = await this.resolveExact(rel, isDir);
    if (exact) {
      // 仅固定内置入口做内容验证；其余资源保留原有缓存和流式传输策略。
      if (BUILTIN_PLUGINS.some(plugin => plugin.entry === `/${exact.rel}`)) {
        const data = exact.source === 'file' ? await readFile(exact.filePath) : exact.data;
        const etag = `"${sha256Hex(data)}"`;
        const headers = { 'Cache-Control': 'no-cache', ETag: etag };
        const validators = req.headers['if-none-match'];
        if (validators?.trim() === '*' || validators?.split(',').some(tag => tag.trim().replace(/^W\//, '') === etag)) {
          res.writeHead(304, headers);
          res.end();
        } else {
          sendBytes(res, 200, data, 'text/javascript; charset=utf-8', { headers, head });
        }
        return;
      }
      await this.sendResolved(res, exact, head, isDir, indexAppearance);
      return;
    }

    // 前端路由：无扩展名的路径回退 index.html（200），避免刷新 404。
    const index = await this.resolveExact('', true);
    if (index) {
      if (isDir || path.posix.extname(rel) === '') {
        await this.sendResolved(res, index, head, true, indexAppearance);
        return;
      }
      this.sendNotFound(res, head);
      return;
    }

    this.sendHintPage(res, head);
  }

  private async resolveExact(rel: string, isDir: boolean): Promise<ResolvedAsset | null> {
    const candidates = isDir ? [rel ? `${rel}/index.html` : INDEX_FILE] : [rel];

    for (const candidate of candidates) {
      const filePath = resolveInsideRoot(this.rootDir, candidate);
      if (!filePath) continue;
      try {
        const info = await stat(filePath);
        if (info.isFile()) {
          return { source: 'file', filePath, size: info.size, rel: candidate };
        }
      } catch {
        // 文件不存在，继续尝试内嵌资源。
      }
    }

    const embedded = await this.getEmbedded();
    if (!embedded) return null;
    for (const candidate of candidates) {
      const data = this.readEmbedded(embedded, candidate);
      if (data) return { source: 'embedded', data, rel: candidate };
    }
    return null;
  }

  private readEmbedded(assets: EmbeddedAssets, relative: string): Buffer | null {
    try {
      const buffer = assets.getAsset(`${EMBEDDED_PREFIX}${relative}`);
      return Buffer.from(buffer);
    } catch {
      return null;
    }
  }

  private async getEmbedded(): Promise<EmbeddedAssets | null> {
    if (this.embeddedOverride === null) return null;
    const assets = this.embeddedOverride ?? (await loadEmbeddedAssets());
    if (!assets) return null;
    try {
      return assets.isSea() ? assets : null;
    } catch {
      return null;
    }
  }

  private async sendResolved(
    res: ServerResponse,
    asset: ResolvedAsset,
    head: boolean,
    isDir: boolean,
    indexAppearance?: () => Promise<IndexAppearance>,
  ): Promise<void> {
    if (asset.rel === INDEX_FILE && indexAppearance) {
      const appearance = await indexAppearance();
      const data = asset.source === 'file' ? await readFile(asset.filePath) : asset.data;
      const html = renderIndex(data.toString('utf8'), appearance);
      sendBytes(res, 200, Buffer.from(html), 'text/html; charset=utf-8', { head, headers: {
        'Cache-Control': appearance.protectedPage ? 'private, no-store' : 'private, no-cache',
        Vary: 'Cookie, Authorization',
      } });
      return;
    }
    const cacheControl = cacheControlFor(asset.rel, isDir);
    if (asset.source === 'embedded') {
      const contentType =
        mimeForExtension(path.posix.extname(asset.rel)) ?? 'application/octet-stream';
      sendBytes(res, 200, asset.data, contentType, {
        headers: { 'Cache-Control': cacheControl },
        head,
      });
      return;
    }
    const contentType =
      mimeForExtension(path.extname(asset.filePath)) ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': String(asset.size),
      'Cache-Control': cacheControl,
    });
    if (head) {
      res.end();
      return;
    }
    await new Promise<void>((resolve) => {
      const stream = createReadStream(asset.filePath);
      stream.once('error', () => {
        res.destroy();
        resolve();
      });
      res.once('close', resolve);
      stream.pipe(res);
    });
  }

  private sendNotFound(res: ServerResponse, head: boolean): void {
    const message = 'Not Found';
    res.writeHead(404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(message)),
      'Cache-Control': 'no-store',
    });
    res.end(head ? undefined : message);
  }

  private sendHintPage(res: ServerResponse, head: boolean): void {
    const html = hintPageHtml(this.rootDir);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(html)),
      'Cache-Control': 'no-cache',
    });
    res.end(head ? undefined : html);
  }
}
