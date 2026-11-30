/**
 * 服务端插件仓库：从 git 仓库拉取插件、解析仓库索引与展示信息，
 * 并缓存预览结果供安装接口按 token 取用。
 *
 * 仓库约定见 shared/src/repository.ts：根目录 `startpage-plugins.json` 声明插件，
 * 插件展示信息可写在索引项或入口同目录的 `plugin.json` 中，索引项优先。
 * 服务端不执行插件脚本，只原样返回入口文件内容，由前端装载时校验清单。
 */
import { execFile } from 'node:child_process';
import type { ExecFileOptions } from 'node:child_process';
import { copyFile, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  REPOSITORY_INDEX_FILE,
  defaultInfoPath,
  isSafeRepositoryPath,
  mergePluginInfo,
  normalizePluginInfo,
  validateRepositoryIndex,
} from '@shared';
import type { PluginInfo, RepositoryIndex, RepositoryIndexItem, RepositoryMeta } from '@shared';
import { HttpError } from './http';
import { randomHex } from './util';

/** 单条 git 命令超时（毫秒）。 */
const REPOSITORY_TIMEOUT_MS = 60_000;
/** git 命令输出缓冲上限（字节），避免异常输出占满内存。 */
const GIT_MAX_BUFFER_BYTES = 1024 * 1024;
/** 数据目录下的仓库临时目录名。 */
const REPOSITORY_TMP_DIR = '.repo-tmp';

/** git 引用格式：分支、标签或提交。 */
const REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;

/** 预览中的单个插件元信息（不含文件内容）。 */
export interface RepositoryPluginSummary {
  id: string;
  entryPath: string;
  info: PluginInfo;
}

/** 仅供服务端安装使用的磁盘快照，文件名由服务端生成。 */
export interface RepositoryPluginFile extends RepositoryPluginSummary {
  file: string;
}

/** 预览结果：缓存已就绪，安装时凭 `token` 取用。 */
export interface RepositoryCatalog {
  token: string;
  repository: RepositoryMeta;
  /** 预览列表不含文件内容，避免把整个仓库内容回传前端。 */
  plugins: RepositoryPluginSummary[];
}

/** 已按 token 取出的插件文件。 */
export interface ResolvedRepositoryPlugin extends RepositoryPluginFile {}

/** 安装时按入口路径取出的插件集合，顺序与请求一致。 */
export interface RepositoryResolution {
  repository: RepositoryMeta;
  plugins: RepositoryPluginFile[];
}

/** git 命令注入点，便于测试替换；默认实现见 `GitCliRunner`。 */
export interface GitRunner {
  clone(repoUrl: string, ref: string | undefined, destDir: string): Promise<{ commit: string }>;
}

interface ExecFileResult {
  stdout: string;
  stderr: string;
}

type ExecFileAsync = (
  file: string,
  args: readonly string[],
  options: ExecFileOptions,
) => Promise<ExecFileResult>;

const execFileAsync = promisify(execFile) as unknown as ExecFileAsync;

function isMissingGitError(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'ENOENT';
}

/**
 * 生成面向用户的简短失败原因：优先取 stderr 最后一行，隐藏临时目录与
 * URL 中的凭据，并截断过长内容。
 */
function describeGitFailure(error: unknown, destDir: string): string {
  const record = (error ?? {}) as {
    stderr?: unknown;
    message?: unknown;
    killed?: unknown;
    signal?: unknown;
  };
  if (record.killed === true || (typeof record.signal === 'string' && record.signal !== '')) {
    return 'git 命令超时';
  }
  const raw =
    typeof record.stderr === 'string' && record.stderr.trim()
      ? record.stderr
      : typeof record.message === 'string'
        ? record.message
        : '';
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const detail = lines.length > 0 ? lines[lines.length - 1] : '';
  const text = detail
    .replaceAll(destDir, '<仓库目录>')
    .replace(/(https?:\/\/)[^@\s/]+@/gi, '$1***@');
  if (!text) return '未知错误';
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

/** 通过 `execFile` 执行 git，参数按数组传递，不经过 shell。 */
export class GitCliRunner implements GitRunner {
  private readonly gitBin: string;

  constructor(gitBin = 'git') {
    this.gitBin = gitBin;
  }

  async clone(
    repoUrl: string,
    ref: string | undefined,
    destDir: string,
  ): Promise<{ commit: string }> {
    try {
      await this.cloneRepository(repoUrl, ref, destDir);
      const { stdout } = await this.exec(['-C', destDir, 'rev-parse', 'HEAD']);
      const commit = stdout.trim();
      if (!commit) throw new HttpError(502, '拉取仓库失败：无法解析提交');
      return { commit };
    } catch (error) {
      throw toRepositoryCloneError(error, destDir);
    }
  }

  private async cloneRepository(
    repoUrl: string,
    ref: string | undefined,
    destDir: string,
  ): Promise<void> {
    const cloneArgs = ['clone', '--depth', '1', '--single-branch', '--no-tags', '--quiet'];
    if (!ref) {
      await this.exec([...cloneArgs, '--', repoUrl, destDir]);
      return;
    }
    try {
      await this.exec([...cloneArgs, '--branch', ref, '--', repoUrl, destDir]);
    } catch (error) {
      // --branch 只能接受分支/标签，引用为提交 SHA 时回退到 fetch + checkout。
      if (isMissingGitError(error)) throw error;
      await rm(destDir, { recursive: true, force: true });
      await this.exec([...cloneArgs, '--', repoUrl, destDir]);
      await this.exec(['-C', destDir, 'fetch', '--depth', '1', 'origin', ref]);
      await this.exec(['-C', destDir, 'checkout', '--detach', 'FETCH_HEAD']);
    }
  }

  private async exec(args: string[]): Promise<ExecFileResult> {
    return execFileAsync(this.gitBin, args, {
      timeout: REPOSITORY_TIMEOUT_MS,
      maxBuffer: GIT_MAX_BUFFER_BYTES,
      encoding: 'utf8',
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      windowsHide: true,
    });
  }
}

function toRepositoryCloneError(error: unknown, destDir: string): HttpError {
  if (error instanceof HttpError) return error;
  if (isMissingGitError(error)) {
    return new HttpError(503, '服务器未安装 git，无法从仓库拉取插件');
  }
  return new HttpError(502, `拉取仓库失败：${describeGitFailure(error, destDir)}`);
}

/** 解析 git 地址：仅支持 http(s)，可选 `#引用`，返回规范化地址。 */
export function parseGitSource(source: string): { repoUrl: string; ref?: string } {
  const trimmed = typeof source === 'string' ? source.trim() : '';
  if (!trimmed) throw new HttpError(400, '仓库地址不能为空');
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new HttpError(400, '仓库地址必须是 http(s) 地址');
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new HttpError(400, '仓库地址格式不正确');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, '仓库地址必须是 http(s) 地址');
  }
  if (url.username || url.password) {
    throw new HttpError(400, '仓库地址不能包含用户名或密码');
  }
  if (url.search) {
    throw new HttpError(400, '仓库地址不能包含查询参数');
  }

  let pathname = url.pathname;
  if (!pathname || pathname === '/') {
    throw new HttpError(400, '仓库地址必须包含仓库路径');
  }
  pathname = pathname.replace(/\/+$/, '');
  pathname = pathname.replace(/\.git$/i, '');
  pathname = pathname.replace(/\/+$/, '');
  if (!pathname || pathname === '/') {
    throw new HttpError(400, '仓库地址必须包含仓库路径');
  }

  const ref = parseGitRef(url.hash);
  const repoUrl = `${url.protocol}//${url.host}${pathname}`;
  return ref ? { repoUrl, ref } : { repoUrl };
}

function parseGitRef(hash: string): string | undefined {
  if (!hash) return undefined;
  const encoded = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!encoded) return undefined;

  let decoded: string;
  try {
    decoded = decodeURIComponent(encoded);
  } catch {
    throw new HttpError(400, '仓库引用格式不正确');
  }
  if (!decoded) throw new HttpError(400, '仓库引用不能为空');
  if (!REF_PATTERN.test(decoded) || decoded.split('/').includes('..')) {
    throw new HttpError(400, '仓库引用不合法，仅支持分支、标签或提交');
  }
  return decoded;
}

/** 目标路径是否位于根目录内（含根目录本身），按路径分隔符判断边界。 */
function isWithinDirectory(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  if (!relative) return true;
  if (path.isAbsolute(relative)) return false;
  return relative !== '..' && !relative.startsWith(`..${path.sep}`);
}

/** 仓库索引项中可展示的字段，构成索引侧展示信息。 */
function indexItemInfo(item: RepositoryIndexItem): PluginInfo {
  const info: PluginInfo = {};
  if (item.name) info.name = item.name;
  if (item.version) info.version = item.version;
  if (item.description) info.description = item.description;
  if (item.author) info.author = item.author;
  if (item.homepage) info.homepage = item.homepage;
  if (item.license) info.license = item.license;
  if (item.tags && item.tags.length > 0) info.tags = [...item.tags];
  if (item.prerequisites !== undefined) info.prerequisites = item.prerequisites;
  return info;
}

export interface RepositoryManagerOptions {
  /** 数据目录下独立存放克隆临时文件和已发布的预览快照。 */
  dataDir: string;
  /** git 执行器，测试可注入。 */
  runner?: GitRunner;
}

/**
 * 仓库预览与解析：克隆后缓存入口文件内容，安装时凭 token 分批取用。
 * token 不因安装而消耗，可重复取不同子集；移除磁盘快照后失效。
 */
export class RepositoryManager {
  private readonly tmpRoot: string;
  private readonly runner: GitRunner;
  private readonly previewRoot: string;

  constructor(options: RepositoryManagerOptions) {
    this.tmpRoot = path.join(options.dataDir, REPOSITORY_TMP_DIR);
    this.runner = options.runner ?? new GitCliRunner();
    this.previewRoot = path.join(options.dataDir, 'repository-previews');
  }

  /** 克隆仓库、解析索引、缓存文件，返回预览目录。失败抛 HttpError。 */
  async preview(source: string): Promise<RepositoryCatalog> {
    const { repoUrl, ref } = parseGitSource(source);

    const token = randomHex(16);
    const workDir = path.join(this.tmpRoot, token);
    const repoDir = path.join(workDir, 'repo');
    const snapshot = path.join(workDir, 'snapshot');
    await mkdir(this.tmpRoot, { recursive: true });
    await mkdir(workDir, { mode: 0o700 });

    try {
      await mkdir(snapshot);
      const commit = await this.cloneRepository(repoUrl, ref, repoDir);
      const { index, plugins } = await this.readRepositoryFiles(repoDir, snapshot);

      const repository: RepositoryMeta = { url: repoUrl, ...(ref ? { ref } : {}), commit };
      if (index.name) repository.name = index.name;
      if (index.description) repository.description = index.description;
      if (index.homepage) repository.homepage = index.homepage;

      await writeFile(path.join(snapshot, 'catalog.json'), JSON.stringify({ repository, plugins }));
      await mkdir(this.previewRoot, { recursive: true, mode: 0o700 });
      // 完整快照一次性发布；失败的预览不会留下可用的 token。
      await rename(snapshot, path.join(this.previewRoot, token));
      return { token, repository, plugins };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * 凭预览 token 取选中插件文件（不删除缓存，允许分批安装）。
   * token 不存在抛 404，入口路径不合法抛 400。
   */
  async resolve(token: string, entryPaths: readonly string[]): Promise<RepositoryResolution> {
    const missing = () => new HttpError(404, '仓库预览不存在，请重新拉取');
    if (!/^[0-9a-f]{32}$/.test(token)) throw missing();
    const snapshot = path.join(this.previewRoot, token);
    let catalog: Omit<RepositoryCatalog, 'token'>;
    try {
      catalog = JSON.parse(await readFile(path.join(snapshot, 'catalog.json'), 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw missing();
      throw error;
    }
    const plugins = new Map(catalog.plugins.map((plugin, i) => [plugin.entryPath, { ...plugin, file: path.join(snapshot, String(i)) }]));
    if (!Array.isArray(entryPaths) || entryPaths.length === 0) {
      throw new HttpError(400, '请选择要安装的插件');
    }

    const seen = new Set<string>();
    const selected: RepositoryPluginFile[] = [];
    for (const entryPath of entryPaths) {
      if (typeof entryPath !== 'string' || !entryPath) {
        throw new HttpError(400, '插件入口路径不合法');
      }
      if (seen.has(entryPath)) {
        throw new HttpError(400, `插件列表存在重复项：${entryPath}`);
      }
      seen.add(entryPath);
      const plugin = plugins.get(entryPath);
      if (!plugin) throw new HttpError(400, `插件不在仓库预览中：${entryPath}`);
      selected.push(plugin);
    }
    return { repository: catalog.repository, plugins: selected };
  }

  private async cloneRepository(
    repoUrl: string,
    ref: string | undefined,
    destDir: string,
  ): Promise<string> {
    let result: { commit: string };
    try {
      result = await this.runner.clone(repoUrl, ref, destDir);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(502, `拉取仓库失败：${describeGitFailure(error, destDir)}`);
    }
    const commit = typeof result?.commit === 'string' ? result.commit.trim() : '';
    if (!commit) throw new HttpError(502, '拉取仓库失败：无法解析提交');
    return commit;
  }

  private async readRepositoryFiles(
    repoDir: string,
    snapshot: string,
  ): Promise<{ index: RepositoryIndex; plugins: RepositoryPluginSummary[] }> {
    let rootReal: string;
    try {
      rootReal = await realpath(repoDir);
    } catch {
      throw new HttpError(502, '拉取仓库失败：仓库目录不可用');
    }

    const indexPath = await this.resolveRepoPath(rootReal, REPOSITORY_INDEX_FILE);
    if (!indexPath) throw new HttpError(400, '仓库根目录缺少 startpage-plugins.json');
    const indexStat = await stat(indexPath).catch(() => undefined);
    if (!indexStat?.isFile()) {
      throw new HttpError(400, '仓库根目录缺少 startpage-plugins.json');
    }

    let indexText: string;
    try {
      indexText = await readFile(indexPath, 'utf8');
    } catch {
      throw new HttpError(400, '无法读取仓库索引文件');
    }
    let rawIndex: unknown;
    try {
      rawIndex = JSON.parse(indexText);
    } catch {
      throw new HttpError(400, '仓库索引不是合法的 JSON');
    }
    const validation = validateRepositoryIndex(rawIndex);
    if (!validation.ok) {
      throw new HttpError(400, '仓库索引校验失败', { details: validation.errors });
    }
    const index = validation.value;

    const plugins: RepositoryPluginSummary[] = [];
    for (const item of index.plugins) {
      if (!isSafeRepositoryPath(item.entry, ['.js', '.mjs'])) {
        throw new HttpError(400, `仓库索引中的入口路径不合法：${item.entry}`);
      }
      const entryFile = await this.resolveRepoPath(rootReal, item.entry);
      if (!entryFile) {
        throw new HttpError(400, `仓库索引中的入口文件不存在：${item.entry}`);
      }
      const entryStat = await stat(entryFile).catch(() => undefined);
      if (!entryStat?.isFile()) {
        throw new HttpError(400, `仓库索引中的入口文件不存在：${item.entry}`);
      }
      // 快照路径不含仓库提供的路径片段，也不保留克隆中的符号链接。
      await copyFile(entryFile, path.join(snapshot, String(plugins.length)));
      plugins.push({
        id: item.id,
        entryPath: item.entry,
        info: await this.readPluginInfo(rootReal, item),
      });
    }

    return { index, plugins };
  }

  /**
   * 解析仓库内相对路径并校验其真实路径未逃逸出仓库。
   * 文件不存在（含悬空符号链接）返回 undefined；指向仓库外抛 400。
   */
  private async resolveRepoPath(
    rootReal: string,
    relativePath: string,
  ): Promise<string | undefined> {
    const candidate = path.resolve(rootReal, relativePath);
    if (!isWithinDirectory(rootReal, candidate)) {
      throw new HttpError(400, `仓库中的路径不安全：${relativePath}`);
    }

    let resolved: string;
    try {
      resolved = await realpath(candidate);
    } catch {
      return undefined;
    }
    if (!isWithinDirectory(rootReal, resolved)) {
      throw new HttpError(400, `仓库中的路径不安全：${relativePath} 指向仓库之外的符号链接`);
    }
    return resolved;
  }

  /** 合并展示信息：索引项优先于入口同目录的 `plugin.json`，空值不覆盖。 */
  private async readPluginInfo(
    rootReal: string,
    item: RepositoryIndexItem,
  ): Promise<PluginInfo> {
    const infoPath = item.info ?? defaultInfoPath(item.entry);
    const sidecar = await this.readInfoFile(rootReal, infoPath, item.id);
    return mergePluginInfo(sidecar, indexItemInfo(item)) ?? {};
  }

  private async readInfoFile(
    rootReal: string,
    relativePath: string,
    pluginId: string,
  ): Promise<PluginInfo | undefined> {
    const infoFile = await this.resolveRepoPath(rootReal, relativePath);
    if (!infoFile) return undefined;
    const infoStat = await stat(infoFile).catch(() => undefined);
    if (!infoStat?.isFile()) return undefined;

    let text: string;
    try {
      text = await readFile(infoFile, 'utf8');
    } catch {
      return undefined;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new HttpError(400, `插件信息文件不是合法的 JSON：${relativePath}`);
    }
    return normalizePluginInfo(parsed, pluginId);
  }
}
