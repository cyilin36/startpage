/**
 * 图标字符串解析与降级规则。
 *
 * `icon` 在核心层仅作为普通字符串透传存储；展示插件按本模块规则解析。
 * 无法识别或加载失败时必须平滑降级为文字占位，不得报错或破图。
 */

/** 已知的第三方图标协议。 */
export const ICON_PROTOCOLS = ['selfhst', 'iconify', 'lucide', 'simpleicons', 'mdi'] as const;
export type IconProtocol = (typeof ICON_PROTOCOLS)[number];

export type IconDescriptor =
  | { kind: 'empty' }
  | { kind: 'image'; src: string; remote: boolean }
  | { kind: 'text'; text: string };

const PROTOCOL_PATTERN = /^([a-z0-9][a-z0-9+.-]*):(.+)$/i;

const ICONIFY_API_HOSTS = new Set(['api.iconify.design', 'api.simplesvg.com', 'api.unisvg.com']);
const ICONIFY_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED_SCHEMES = new Set(['about', 'blob', 'data', 'file', 'ftp', 'http', 'https', 'javascript', 'mailto', 'tel', 'urn', 'ws', 'wss']);

/** 仅在用户明确选择 MDI 名称时调用；普通文字输入不发起网络请求。 */
export function mdiNameId(raw: string): string | null {
  const value = raw.trim();
  return ICONIFY_NAME.test(value) ? `mdi:${value}` : null;
}

function fromIconifyPage(raw: string): string | undefined {
  let url: URL;
  try { url = new URL(raw); } catch { return; }
  if (url.hostname !== 'icon-sets.iconify.design') return;
  const path = /^\/([^/]+)\/([^/]+)\/?$/.exec(url.pathname);
  if (!path || !ICONIFY_NAME.test(path[1]) || !ICONIFY_NAME.test(path[2])) return;
  return `https://api.iconify.design/${path[1]}/${path[2]}.svg`;
}

/** 协议图标对应的远程地址；无法生成时返回 null。 */
export function protocolIconUrl(protocol: string, value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  switch (protocol) {
    case 'selfhst': {
      const slug = raw.replace(/^\/+/, '');
      if (!/^[a-z0-9._/-]+$/i.test(slug)) return null;
      return `https://cdn.jsdelivr.net/gh/selfhst/icons@main/png/${slug.toLowerCase()}.png`;
    }
    case 'iconify': {
      const parts = raw.split(':').filter(Boolean);
      if (parts.length < 2) return null;
      const [prefix, name, color] = parts;
      if (!/^[a-z0-9-]+$/i.test(prefix) || !/^[a-z0-9-]+$/i.test(name)) return null;
      const query = color && /^[a-z0-9#%]+$/i.test(color) ? `?color=${encodeURIComponent(color)}` : '';
      return `https://api.iconify.design/${prefix}/${name}.svg${query}`;
    }
    case 'mdi': {
      const name = raw.split(':').pop() ?? '';
      if (!/^[a-z0-9-]+$/i.test(name)) return null;
      return `https://api.iconify.design/mdi/${name}.svg`;
    }
    case 'lucide': {
      const name = raw.split(':').pop() ?? '';
      if (!/^[a-z0-9-]+$/i.test(name)) return null;
      return `https://cdn.jsdelivr.net/npm/lucide-static@latest/icons/${name}.svg`;
    }
    case 'simpleicons': {
      const name = raw.split(':').pop() ?? '';
      if (!/^[a-z0-9-]+$/i.test(name)) return null;
      return `https://cdn.simpleicons.org/${name}`;
    }
    default:
      return null;
  }
}

/** 解析图标字符串，不做网络请求。 */
export function parseIcon(icon: string | undefined | null): IconDescriptor {
  const value = (icon ?? '').trim();
  if (!value) return { kind: 'empty' };
  if (/^data:image\//i.test(value)) return { kind: 'image', src: value, remote: false };
  if (/^https?:\/\//i.test(value)) {
    return { kind: 'image', src: fromIconifyPage(value) ?? value, remote: true };
  }

  const match = PROTOCOL_PATTERN.exec(value);
  if (match) {
    const protocol = match[1].toLowerCase();
    const remoteSrc = protocolIconUrl(protocol, match[2]);
    if (remoteSrc) return { kind: 'image', src: remoteSrc, remote: true };
    // 未知集合无需预置在线索引。只有标准 prefix:name 语法才尝试图标请求。
    if (!ICON_PROTOCOLS.some(p => p === protocol) && !RESERVED_SCHEMES.has(protocol)
      && ICONIFY_NAME.test(match[1]) && ICONIFY_NAME.test(match[2])) {
      return { kind: 'image', src: `https://api.iconify.design/${protocol}/${match[2]}.svg`, remote: true };
    }
    return { kind: 'text', text: iconFallbackText(value) };
  }

  if (value.startsWith('mdi-') && ICONIFY_NAME.test(value.slice(4))) {
    return { kind: 'image', src: `https://api.iconify.design/mdi/${value.slice(4)}.svg`, remote: true };
  }
  return { kind: 'text', text: iconFallbackText(value) };
}

/** 文字降级：中文取首字，拉丁字母取首字母大写，其余取首个可见字符。 */
export function iconFallbackText(source: string): string {
  const value = (source ?? '').trim();
  if (!value) return '·';
  const first = Array.from(value)[0] ?? '·';
  if (/[a-z]/i.test(first)) return first.toUpperCase();
  return first;
}

/** 站点名称降级用的文字占位。 */
export function siteFallbackText(name: string): string {
  return iconFallbackText(name);
}

/** 同源图标代理地址；用于绕过跨域限制并缓存远程图标。 */
export function iconProxyUrl(remoteSrc: string): string {
  return `/api/icons/proxy?url=${encodeURIComponent(remoteSrc)}`;
}

export interface ResolvedIcon {
  kind: 'image' | 'text';
  /** 可直接作为 `img.src` 使用；文字降级时为空。 */
  src: string;
  /** 是否为远程图标（需要错误降级处理）。 */
  remote: boolean;
  /** 标识 Iconify 图标，供导航按透明轮廓着色。 */
  iconify?: true;
  text: string;
}

/**
 * 展示用图标解析：远程图标统一走同源代理，避免跨域与混合内容问题。
 * 代理不可用时展示插件仍须在 `img.onerror` 中降级为文字。
 */
export function resolveIcon(icon: string | undefined | null, name = ''): ResolvedIcon {
  const descriptor = parseIcon(icon);
  if (descriptor.kind === 'image') {
    // 先识别来源，再包装为同源代理地址；上传图片和普通外链保留原色。
    let iconify = false;
    if (descriptor.remote) {
      try { iconify = ICONIFY_API_HOSTS.has(new URL(descriptor.src).hostname); } catch { /* 非法图片地址仍由加载失败回退处理。 */ }
      // lucide:name 既是 Iconify 集合名，也是通过 Lucide CDN 加载的内置简写。
      if (/^lucide:[a-z0-9-]+$/i.test(icon?.trim() ?? '')) iconify = true;
    }
    const src = descriptor.remote ? iconProxyUrl(descriptor.src) : descriptor.src;
    return { kind: 'image', src, remote: descriptor.remote, ...(iconify ? { iconify: true } : {}), text: siteFallbackText(name) };
  }
  const text = descriptor.kind === 'text' ? descriptor.text : siteFallbackText(name);
  return { kind: 'text', src: '', remote: false, text };
}
