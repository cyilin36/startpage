/**
 * 插件压缩包解压与解析：纯 Node.js 零依赖支持 `.zip`、`.tar.gz`、`.tgz` 与 `.tar`。
 *
 * 兼容两种包结构：
 * 1. 仓库包：根目录（或唯一顶层包装目录内）含 `startpage-plugins.json`，按仓库索引解析多插件。
 * 2. 单插件包：根目录（或唯一顶层包装目录内）含 `client.js`/`index.js`、`server.mjs`（至少其一）或唯一 `.js`/`.mjs` 文件，以及可选 `plugin.json`。
 */
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { crc32, gunzipSync, inflateRawSync } from 'node:zlib';
import {
  PLUGIN_INFO_FILE,
  REPOSITORY_INDEX_FILE,
  isPlainObject,
  isRepositoryPluginId,
  normalizePluginInfo,
} from '@shared';
import type { PluginInfo } from '@shared';
import { HttpError } from './http';
import { isWithinDirectory, readRepositoryFiles, resolveRepoPath } from './repository';

/** 上传压缩包体积上限（字节）：50 MB。 */
export const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
/** 解压后总字节上限（字节）：100 MB，防止 zip bomb。 */
export const MAX_EXTRACTED_BYTES = 100 * 1024 * 1024;
/** 压缩包内文件条数上限。 */
export const MAX_ARCHIVE_ENTRIES = 4096;

const UPLOAD_TMP_DIR = '.upload-tmp';
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CD_SIG = 0x02014b50;
const ZIP_LOCAL_SIG = 0x04034b50;

export interface ExtractedArchivePlugin {
  id?: string;
  entryPath: string;
  backendPath?: string;
  file?: string;
  backendFile?: string;
  repositoryRoot: string;
  info: PluginInfo;
}

export interface ExtractedPluginArchive {
  archiveName: string;
  archiveHash: string;
  name?: string;
  description?: string;
  plugins: ExtractedArchivePlugin[];
}

/** 规范化上传文件名，剥离路径与控制字符。 */
export function sanitizeArchiveFilename(raw: string | undefined): string {
  const normalized = typeof raw === 'string' ? raw.replace(/\\/g, '/') : '';
  const base = path.posix.basename(normalized).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!base || base === '.' || base === '..') return 'plugin-archive.zip';
  return base.slice(0, 120);
}

function isIgnoredArchivePath(entryPath: string): boolean {
  const cleaned = entryPath.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  if (!cleaned) return false;
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) return false;
  if (segments[0] === '__MACOSX') return true;
  const base = segments[segments.length - 1]!;
  return base === '.DS_Store' || base.startsWith('._');
}

function sanitizeArchiveEntryPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/');
  if (normalized.includes('\0')) {
    throw new HttpError(400, '压缩包包含非法空字节路径');
  }
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    throw new HttpError(400, `压缩包包含不安全的绝对路径：${rawPath}`);
  }
  const trimmed = normalized.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  const segments = trimmed.split('/');
  if (!trimmed || segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    throw new HttpError(400, `压缩包包含不安全路径：${rawPath}`);
  }
  return segments.join('/');
}

async function writeExtractedFile(destDir: string, relPath: string, data: Buffer): Promise<void> {
  const target = path.resolve(destDir, relPath);
  if (!isWithinDirectory(destDir, target)) {
    throw new HttpError(400, `压缩包路径越界：${relPath}`);
  }
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, data);
}

function findZipEocd(buffer: Buffer): number {
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) !== ZIP_EOCD_SIG) continue;
    const commentLen = buffer.readUInt16LE(offset + 20);
    if (offset + 22 + commentLen === buffer.length) return offset;
  }
  return -1;
}

async function extractZip(buffer: Buffer, destDir: string): Promise<void> {
  if (buffer.length < 22) {
    throw new HttpError(400, '无效的 ZIP 压缩包');
  }
  const eocdOffset = findZipEocd(buffer);
  if (eocdOffset < 0) {
    throw new HttpError(400, '无效的 ZIP 压缩包：未找到目录结束标记');
  }

  const diskNo = buffer.readUInt16LE(eocdOffset + 4);
  const cdDiskNo = buffer.readUInt16LE(eocdOffset + 6);
  const entryCount = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (diskNo !== 0 || cdDiskNo !== 0) {
    throw new HttpError(400, '不支持分卷 ZIP 压缩包');
  }
  if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new HttpError(400, '暂不支持 ZIP64 压缩包');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new HttpError(400, '无效的 ZIP 压缩包：中央目录越界');
  }

  let cursor = cdOffset;
  let filesWritten = 0;
  let totalBytes = 0;

  for (let index = 0; index < entryCount; index += 1) {
    if (cursor + 46 > cdOffset + cdSize || buffer.readUInt32LE(cursor) !== ZIP_CD_SIG) {
      throw new HttpError(400, '无效的 ZIP 压缩包：中央目录条目损坏');
    }

    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const crcExpected = buffer.readUInt32LE(cursor + 16);
    const compSize = buffer.readUInt32LE(cursor + 20);
    const uncompSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const externalAttr = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);

    const nameEnd = cursor + 46 + nameLen;
    const entryEnd = nameEnd + extraLen + commentLen;
    if (entryEnd > cdOffset + cdSize) {
      throw new HttpError(400, '无效的 ZIP 压缩包：文件名越界');
    }

    const rawName = buffer.subarray(cursor + 46, nameEnd).toString('utf8');
    cursor = entryEnd;

    if ((flags & 0x1) !== 0) {
      throw new HttpError(400, '不支持加密的压缩包');
    }
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new HttpError(400, '暂不支持 ZIP64 压缩包');
    }

    const unixType = (externalAttr >>> 16) & 0o170000;
    if (unixType === 0o120000) {
      throw new HttpError(400, '压缩包不允许包含符号链接');
    }
    if (isIgnoredArchivePath(rawName)) {
      continue;
    }

    const isDir = rawName.endsWith('/') || rawName.endsWith('\\') || unixType === 0o040000;
    const relPath = sanitizeArchiveEntryPath(rawName);
    if (isDir) continue;

    filesWritten += 1;
    if (filesWritten > MAX_ARCHIVE_ENTRIES) {
      throw new HttpError(413, `压缩包文件数量超过 ${MAX_ARCHIVE_ENTRIES} 个上限`);
    }
    if (totalBytes + uncompSize > MAX_EXTRACTED_BYTES) {
      throw new HttpError(413, '压缩包解压后体积超过上限');
    }
    if (method !== 0 && method !== 8) {
      throw new HttpError(400, `压缩包使用了不支持的压缩算法（${method}）`);
    }

    if (localOffset + 30 > cdOffset || buffer.readUInt32LE(localOffset) !== ZIP_LOCAL_SIG) {
      throw new HttpError(400, '无效的 ZIP 压缩包：本地文件头损坏');
    }
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > cdOffset) {
      throw new HttpError(400, '无效的 ZIP 压缩包：文件数据越界');
    }

    const compressed = buffer.subarray(dataStart, dataEnd);
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else {
      try {
        data = inflateRawSync(compressed, { maxOutputLength: Math.max(1, MAX_EXTRACTED_BYTES - totalBytes) });
      } catch (error) {
        const code = (error as { code?: string } | null)?.code;
        if (code === 'ERR_BUFFER_TOO_LARGE') {
          throw new HttpError(413, '压缩包解压后体积超过上限');
        }
        throw new HttpError(400, `ZIP 文件解压失败：${relPath}`);
      }
    }

    if (data.length !== uncompSize) {
      throw new HttpError(400, `ZIP 文件大小校验失败：${relPath}`);
    }
    if ((crc32(data) >>> 0) !== crcExpected) {
      throw new HttpError(400, `压缩包文件校验失败：${relPath}`);
    }

    totalBytes += data.length;
    if (totalBytes > MAX_EXTRACTED_BYTES) {
      throw new HttpError(413, '压缩包解压后体积超过上限');
    }

    await writeExtractedFile(destDir, relPath, data);
  }
}

function readTarString(block: Buffer, start: number, end: number): string {
  const slice = block.subarray(start, end);
  const nul = slice.indexOf(0);
  return (nul >= 0 ? slice.subarray(0, nul) : slice).toString('utf8');
}

function readTarNumber(block: Buffer, start: number, end: number): number {
  const slice = block.subarray(start, end);
  if ((slice[0]! & 0x80) !== 0) {
    let value = 0;
    for (let i = 1; i < slice.length; i += 1) {
      value = value * 256 + slice[i]!;
    }
    return value;
  }
  const raw = readTarString(block, start, end).trim();
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 8);
  return Number.isFinite(parsed) ? parsed : -1;
}

function verifyTarChecksum(block: Buffer): boolean {
  const expected = readTarNumber(block, 148, 156);
  if (expected < 0) return false;
  let sum = 0;
  for (let i = 0; i < 512; i += 1) {
    sum += i >= 148 && i < 156 ? 0x20 : block[i]!;
  }
  return sum === expected;
}

function isTarBuffer(buffer: Buffer): boolean {
  if (buffer.length < 512) return false;
  const first = buffer.subarray(0, 512);
  if (first.every((byte) => byte === 0)) return false;
  return verifyTarChecksum(first);
}

function parsePaxPath(data: Buffer): string | undefined {
  const text = data.toString('utf8');
  let cursor = 0;
  while (cursor < text.length) {
    const space = text.indexOf(' ', cursor);
    const newline = text.indexOf('\n', cursor);
    if (space < 0 || newline < 0 || newline <= space) break;
    const line = text.slice(space + 1, newline);
    if (line.startsWith('path=')) {
      return line.slice('path='.length);
    }
    cursor = newline + 1;
  }
  return undefined;
}

async function extractTar(buffer: Buffer, destDir: string): Promise<void> {
  if (buffer.length < 512 || buffer.length % 512 !== 0) {
    throw new HttpError(400, '无效的 TAR 压缩包');
  }

  let offset = 0;
  let filesWritten = 0;
  let totalBytes = 0;
  let nextPaxPath: string | undefined;
  let nextLongName: string | undefined;

  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    offset += 512;

    if (header.every((byte) => byte === 0)) {
      break;
    }
    if (!verifyTarChecksum(header)) {
      throw new HttpError(400, '无效的 TAR 压缩包：头部校验失败');
    }

    const size = readTarNumber(header, 124, 136);
    if (size < 0) {
      throw new HttpError(400, '无效的 TAR 压缩包：文件长度非法');
    }
    const typeflag = String.fromCharCode(header[156]!);
    const paddedSize = Math.ceil(size / 512) * 512;
    if (offset + paddedSize > buffer.length) {
      throw new HttpError(400, '无效的 TAR 压缩包：文件数据不完整');
    }

    const payload = buffer.subarray(offset, offset + size);
    offset += paddedSize;

    if (typeflag === 'L') {
      const nul = payload.indexOf(0);
      nextLongName = (nul >= 0 ? payload.subarray(0, nul) : payload).toString('utf8');
      continue;
    }
    if (typeflag === 'x') {
      nextPaxPath = parsePaxPath(payload) ?? nextPaxPath;
      continue;
    }
    if (typeflag === 'g') {
      continue;
    }

    const name = readTarString(header, 0, 100);
    const magic = readTarString(header, 257, 263);
    const prefix = magic.startsWith('ustar') ? readTarString(header, 345, 500) : '';
    const ustarPath = prefix ? `${prefix}/${name}` : name;
    const rawName = nextPaxPath ?? nextLongName ?? ustarPath;
    nextPaxPath = undefined;
    nextLongName = undefined;

    if (typeflag === '1' || typeflag === '2') {
      throw new HttpError(400, '压缩包不允许包含符号链接或硬链接');
    }
    if (isIgnoredArchivePath(rawName)) {
      continue;
    }

    const isDir = typeflag === '5' || rawName.endsWith('/');
    const relPath = sanitizeArchiveEntryPath(rawName);
    if (isDir) continue;

    if (typeflag !== '0' && typeflag !== '\0' && typeflag !== '') {
      continue;
    }

    filesWritten += 1;
    if (filesWritten > MAX_ARCHIVE_ENTRIES) {
      throw new HttpError(413, `压缩包文件数量超过 ${MAX_ARCHIVE_ENTRIES} 个上限`);
    }
    if (totalBytes + size > MAX_EXTRACTED_BYTES) {
      throw new HttpError(413, '压缩包解压后体积超过上限');
    }
    totalBytes += size;

    await writeExtractedFile(destDir, relPath, Buffer.from(payload));
  }
}

async function extractArchiveBuffer(buffer: Buffer, destDir: string): Promise<void> {
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && (buffer[2] === 0x03 || buffer[2] === 0x05)) {
    await extractZip(buffer, destDir);
    return;
  }
  if (buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b) {
    let tarBuffer: Buffer;
    try {
      tarBuffer = gunzipSync(buffer, { maxOutputLength: MAX_EXTRACTED_BYTES + 4 * 1024 * 1024 });
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'ERR_BUFFER_TOO_LARGE') {
        throw new HttpError(413, '压缩包解压后体积超过上限');
      }
      throw new HttpError(400, '无效的 GZIP 压缩包');
    }
    await extractTar(tarBuffer, destDir);
    return;
  }
  if (isTarBuffer(buffer)) {
    await extractTar(buffer, destDir);
    return;
  }
  throw new HttpError(400, '不支持的压缩包格式，仅支持 .zip、.tar.gz、.tgz 或 .tar');
}

async function resolveArchiveRoot(extractDir: string): Promise<string> {
  let current = extractDir;
  let initial = true;
  while (true) {
    const entries = (await readdir(current, { withFileTypes: true })).filter(
      (entry) => !isIgnoredArchivePath(entry.name),
    );
    if (entries.length === 0) {
      if (initial) throw new HttpError(400, '压缩包内容为空');
      break;
    }
    initial = false;
    if (entries.length === 1 && entries[0]!.isDirectory()) {
      current = path.join(current, entries[0]!.name);
      continue;
    }
    break;
  }
  return realpath(current);
}

async function discoverArchivePlugins(rootReal: string): Promise<{
  name?: string;
  description?: string;
  plugins: ExtractedArchivePlugin[];
}> {
  const indexPath = await resolveRepoPath(rootReal, REPOSITORY_INDEX_FILE);
  if (indexPath && (await stat(indexPath).catch(() => undefined))?.isFile()) {
    const { index, plugins } = await readRepositoryFiles(rootReal);
    return {
      ...(index.name ? { name: index.name } : {}),
      ...(index.description ? { description: index.description } : {}),
      plugins,
    };
  }

  let browserName: string | undefined;
  let browserFile: string | undefined;
  for (const name of ['client.js', 'client.mjs', 'index.js', 'index.mjs']) {
    const candidate = await resolveRepoPath(rootReal, name);
    if (candidate && (await stat(candidate).catch(() => undefined))?.isFile()) {
      browserName = name;
      browserFile = candidate;
      break;
    }
  }

  let backendName: string | undefined;
  let backendFile: string | undefined;
  for (const name of ['server.mjs', 'server.js']) {
    const candidate = await resolveRepoPath(rootReal, name);
    if (candidate && (await stat(candidate).catch(() => undefined))?.isFile()) {
      backendName = name;
      backendFile = candidate;
      break;
    }
  }

  if (!browserFile && !backendFile) {
    const entries = await readdir(rootReal, { withFileTypes: true });
    const scriptFiles = entries
      .filter((entry) => entry.isFile() && /\.(?:m?js)$/i.test(entry.name))
      .map((entry) => entry.name);
    if (scriptFiles.length === 1) {
      const candidate = await resolveRepoPath(rootReal, scriptFiles[0]!);
      if (candidate) {
        browserName = scriptFiles[0]!;
        browserFile = candidate;
      }
    }
  }

  if (!browserFile && !backendFile) {
    throw new HttpError(
      400,
      '压缩包中未找到 startpage-plugins.json 或插件入口文件（client.js / index.js / server.mjs）',
    );
  }

  let declaredId: string | undefined;
  let info: PluginInfo = {};
  const infoPath = await resolveRepoPath(rootReal, PLUGIN_INFO_FILE);
  if (infoPath && (await stat(infoPath).catch(() => undefined))?.isFile()) {
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(infoPath, 'utf8'));
    } catch {
      throw new HttpError(400, `插件信息文件不是合法的 JSON：${PLUGIN_INFO_FILE}`);
    }
    if (isPlainObject(raw) && typeof raw.id === 'string' && isRepositoryPluginId(raw.id.trim())) {
      declaredId = raw.id.trim();
    }
    info = normalizePluginInfo(raw, declaredId) ?? {};
  }

  return {
    plugins: [
      {
        ...(declaredId ? { id: declaredId } : {}),
        entryPath: browserName ?? backendName!,
        ...(backendName ? { backendPath: backendName } : {}),
        ...(browserFile ? { file: browserFile } : {}),
        ...(backendFile ? { backendFile } : {}),
        repositoryRoot: rootReal,
        info,
      },
    ],
  };
}

/** 解压并解析上传的插件压缩包，在回调完成后清理临时目录。 */
export async function inspectPluginArchive<T>(
  options: { dataDir: string; buffer: Buffer; filename?: string },
  consume: (archive: ExtractedPluginArchive) => Promise<T>,
): Promise<T> {
  const archiveName = sanitizeArchiveFilename(options.filename);
  const archiveHash = createHash('sha256').update(options.buffer).digest('hex');
  const tmpRoot = path.join(options.dataDir, UPLOAD_TMP_DIR);
  await mkdir(tmpRoot, { recursive: true });
  const workDir = await mkdtemp(path.join(tmpRoot, 'archive-'));
  try {
    const extractDir = path.join(workDir, 'extracted');
    await mkdir(extractDir, { recursive: true });
    await extractArchiveBuffer(options.buffer, extractDir);
    const rootReal = await resolveArchiveRoot(extractDir);
    const discovered = await discoverArchivePlugins(rootReal);
    return await consume({
      archiveName,
      archiveHash,
      ...(discovered.name ? { name: discovered.name } : {}),
      ...(discovered.description ? { description: discovered.description } : {}),
      plugins: discovered.plugins,
    });
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
