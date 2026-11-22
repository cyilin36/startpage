/**
 * 服务端内部类型：不属于对外契约，只描述持久化文件结构与运行时适配接口。
 */
import type { SnapshotKind, SnapshotMeta } from '@shared';

/** scrypt 密码散列及其参数，参数随散列一起保存，便于未来调整强度。 */
export interface StoredPassword {
  /** base64 编码的随机盐。 */
  salt: string;
  /** base64 编码的派生密钥。 */
  hash: string;
  /** scrypt 代价参数 N。 */
  n: number;
  /** scrypt 块大小参数 r。 */
  r: number;
  /** scrypt 并行度参数 p。 */
  p: number;
  /** 派生密钥长度（字节）。 */
  keylen: number;
  updatedAt: string;
}

/** `auth.json` 结构。会话密钥独立于密码保存，保证重启后 Cookie 仍有效。 */
export interface AuthFile {
  version: 1;
  /** HMAC-SHA256 会话签名密钥（base64url）。 */
  sessionSecret: string;
  password?: StoredPassword;
  updatedAt: string;
}

/** 单个快照文件的完整内容。 */
export interface SnapshotFile {
  meta: SnapshotMeta;
  payload: unknown;
}

/**
 * 单二进制（Node SEA）内嵌资源读取器。
 * 普通 Node 下 `isSea()` 返回 false，此时全部回退到文件系统。
 */
export interface EmbeddedAssets {
  isSea(): boolean;
  /** 读取内嵌资源；资源不存在时抛异常。 */
  getAsset(key: string): ArrayBuffer;
}

export type { SnapshotKind, SnapshotMeta };
