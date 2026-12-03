/**
 * 服务端插件仓库：从 git 仓库拉取插件、解析仓库索引与展示信息，
 * 预览签发锁定提交的令牌，安装时按该提交重新拉取。
 *
 * 仓库约定见 shared/src/repository.ts：根目录 `startpage-plugins.json` 声明插件，
 * 插件展示信息可写在索引项或入口同目录的 `plugin.json` 中，索引项优先。
 * 服务端不执行插件脚本，只原样返回入口文件内容，由前端装载时校验清单。
 */
import { execFile } from 'node:child_process';
import type { ExecFileOptions } from 'node:child_process';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  REPOSITORY_INDEX_FILE,
  defaultInfoPath,
  isSafeRepositoryDir,
  isSafeRepositoryPath,
  mergePluginInfo,
  normalizePluginInfo,
  validateRepositoryIndex,
} from '@shared';
import type { PluginInfo, RepositoryIndex, RepositoryIndexItem, RepositoryMeta } from '@shared';
import { HttpError } from './http';

/** 单条 git 命令超时（毫秒）。 */
const REPOSITORY_TIMEOUT_MS = 60_000;
/** git 命令输出缓冲上限（字节），避免异常输出占满内存。 */
const GIT_MAX_BUFFER_BYTES = 1024 * 1024;
/** 数据目录下的仓库临时目录名。 */
const REPOSITORY_TMP_DIR = '.repo-tmp';

/** git 引用格式：分支、标签或提交。 */
const REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;

const COMMIT_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** 预览中的单个插件元信息（不含文件内容）。 */
export interface RepositoryPluginSummary {
  id: string;
  entryPath: string;
  backendPath?: string;
  info: PluginInfo;
}

/** 仅在 consume 回调内有效的仓库入口文件。 */
export interface RepositoryPluginFile extends RepositoryPluginSummary {
  file?: string;
  backendFile?: string;
  repositoryRoot: string;
}

/** 预览结果：安装时以签名令牌指定同一提交。 */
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
    if (ref && COMMIT_PATTERN.test(ref)) {
      await this.exec(['init', '--quiet', ...(ref.length === 64 ? ['--object-format=sha256'] : []), '--', destDir]);
      await this.exec(['-C', destDir, 'remote', 'add', 'origin', repoUrl]);
      await this.exec(['-C', destDir, 'fetch', '--quiet', '--depth', '1', '--no-tags', 'origin', ref]);
      await this.exec(['-C', destDir, 'checkout', '--quiet', '--detach', 'FETCH_HEAD']);
      return;
    }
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

/**
 * 从 GitHub / Gitee / GitLab / Gitea 等网页分支链接提取仓库路径与引用：
 * - GitLab: `/<group>/<repo>/-/tree/<ref>`（支持多级子组）
 * - GitHub / Gitee: `/<owner>/<repo>/tree/<ref>`
 * - Gitea / Forgejo / Codeberg: `/<owner>/<repo>/src/(branch|tag|commit)/<ref>`
 */
function extractWebBranchRef(pathname: string): { repoPath: string; pathRef?: string } {
  const segments = pathname.slice(1).split('/');

  const gitlabMarker = segments.findIndex(
    (segment, index) =>
      index >= 2 &&
      segment === '-' &&
      segments[index + 1] === 'tree' &&
      index + 2 < segments.length,
  );
  if (gitlabMarker >= 2 && segments.slice(0, gitlabMarker).every(Boolean)) {
    return {
      repoPath: `/${segments.slice(0, gitlabMarker).join('/')}`,
      pathRef: segments.slice(gitlabMarker + 2).join('/'),
    };
  }

  if (segments.length >= 4 && segments[0] && segments[1] && segments[2] === 'tree') {
    return {
      repoPath: `/${segments.slice(0, 2).join('/')}`,
      pathRef: segments.slice(3).join('/'),
    };
  }

  if (
    segments.length >= 5 &&
    segments[0] &&
    segments[1] &&
    segments[2] === 'src' &&
    (segments[3] === 'branch' || segments[3] === 'tag' || segments[3] === 'commit')
  ) {
    return {
      repoPath: `/${segments.slice(0, 2).join('/')}`,
      pathRef: segments.slice(4).join('/'),
    };
  }

  return { repoPath: pathname };
}

/**
 * 解析 git 地址：仅支持 http(s)，支持 `#引用` 与网页分支链接
 * （`/tree/<引用>`、`/-/tree/<引用>`、`/src/(branch|tag|commit)/<引用>`），返回规范化地址。
 */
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

  const pathname = url.pathname.replace(/\/+$/, '');
  if (!pathname || pathname === '/') {
    throw new HttpError(400, '仓库地址必须包含仓库路径');
  }

  const { repoPath: rawRepoPath, pathRef: rawPathRef } = extractWebBranchRef(pathname);
  let repoPath = rawRepoPath.replace(/\/+$/, '');
  repoPath = repoPath.replace(/\.git$/i, '');
  repoPath = repoPath.replace(/\/+$/, '');
  if (!repoPath || repoPath === '/') {
    throw new HttpError(400, '仓库地址必须包含仓库路径');
  }

  const hashRef = parseGitHashRef(url.hash);
  const pathRef = rawPathRef !== undefined ? parseGitRefValue(rawPathRef) : undefined;
  if (pathRef && hashRef) {
    throw new HttpError(400, '仓库地址同时包含分支路径与 #引用，请仅保留一种');
  }

  const ref = pathRef ?? hashRef;
  const repoUrl = `${url.protocol}//${url.host}${repoPath}`;
  return ref ? { repoUrl, ref } : { repoUrl };
}

function parseGitRefValue(encoded: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(encoded);
  } catch {
    throw new HttpError(400, '仓库引用格式不正确');
  }
  if (!decoded) throw new HttpError(400, '仓库引用不能为空');
  if (
    !REF_PATTERN.test(decoded) ||
    decoded.includes('..') ||
    decoded.split('/').some((seg) => !seg || seg === '.' || seg === '..')
  ) {
    throw new HttpError(400, '仓库引用不合法，仅支持分支、标签或提交');
  }
  return decoded;
}

function parseGitHashRef(hash: string): string | undefined {
  if (!hash) return undefined;
  const encoded = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!encoded) return undefined;
  return parseGitRefValue(encoded);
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
  /** 数据目录下仅临时存放进行中的仓库克隆。 */
  dataDir: string;
  /** git 执行器，测试可注入。 */
  runner?: GitRunner;
}

/** 预览签名密钥不落盘；服务重启需重新预览，无按时间或数量淘汰。 */
export class RepositoryManager {
  private readonly tmpRoot: string;
  private readonly runner: GitRunner;
  private readonly tokenKey = randomBytes(32);

  constructor(options: RepositoryManagerOptions) {
    this.tmpRoot = path.join(options.dataDir, REPOSITORY_TMP_DIR);
    this.runner = options.runner ?? new GitCliRunner();
  }

  async preview(source: string): Promise<RepositoryCatalog> {
    return this.withRepository(source, async (repository, files) => {
      const payload = Buffer.from(JSON.stringify({ source: source.trim(), commit: repository.commit })).toString('base64url');
      const token = `${payload}.${this.signature(payload)}`;
      return { token, repository, plugins: files.map(({ id, entryPath, backendPath, info }) => ({ id, entryPath, backendPath, info })) };
    });
  }

  private signature(payload: string): string {
    return createHmac('sha256', this.tokenKey).update(payload).digest('base64url');
  }

  private verifyToken(token: string): { source: string; commit: string } {
    const invalid = () => new HttpError(404, '仓库预览无效，请重新预览');
    const match = typeof token === 'string' && /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (!match || !timingSafeEqual(Buffer.from(match[2]), Buffer.from(this.signature(match[1])))) throw invalid();
    const payload = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8'));
    if (typeof payload?.source !== 'string' || typeof payload.commit !== 'string' || !COMMIT_PATTERN.test(payload.commit)) throw invalid();
    return { source: payload.source, commit: payload.commit };
  }

  async resolve<T>(
    token: string,
    entryPaths: readonly string[],
    consume: (resolution: RepositoryResolution) => Promise<T>,
  ): Promise<T> {
    const { source, commit } = this.verifyToken(token);
    if (!Array.isArray(entryPaths) || entryPaths.length === 0) {
      throw new HttpError(400, '请选择要安装的插件');
    }
    const seen = new Set<string>();
    for (const entryPath of entryPaths) {
      if (!isSafeRepositoryPath(entryPath, ['.js', '.mjs']) && !isSafeRepositoryDir(entryPath)) {
        throw new HttpError(400, '插件入口路径不合法');
      }
      if (seen.has(entryPath)) {
        throw new HttpError(400, `插件列表存在重复项：${entryPath}`);
      }
      seen.add(entryPath);
    }
    return this.withCheckout(source, commit, (repository, files) => {
      const byPath = new Map(files.map(file => [file.entryPath, file]));
      const plugins = [...seen].map(entryPath => {
        const plugin = byPath.get(entryPath);
        if (!plugin) throw new HttpError(400, `插件不在仓库预览中：${entryPath}`);
        return plugin;
      });
      return consume({ repository, plugins });
    });
  }

  withRepository<T>(
    source: string,
    consume: (repository: RepositoryMeta, plugins: RepositoryPluginFile[]) => Promise<T>,
  ): Promise<T> {
    return this.withCheckout(source, undefined, consume);
  }

  private async withCheckout<T>(
    source: string,
    pinnedCommit: string | undefined,
    consume: (repository: RepositoryMeta, plugins: RepositoryPluginFile[]) => Promise<T>,
  ): Promise<T> {
    const { repoUrl, ref } = parseGitSource(source);
    await mkdir(this.tmpRoot, { recursive: true });
    const workDir = await mkdtemp(path.join(this.tmpRoot, 'checkout-'));
    try {
      const repoDir = path.join(workDir, 'repo');
      const commit = await this.cloneRepository(repoUrl, pinnedCommit ?? ref, repoDir);
      if (pinnedCommit && pinnedCommit !== commit) throw new HttpError(409, '拉取的提交与预览不一致，请重新预览');
      const { index, plugins } = await this.readRepositoryFiles(repoDir);
      const repository: RepositoryMeta = { url: repoUrl, ...(ref ? { ref } : {}), commit };
      if (index.name) repository.name = index.name;
      if (index.description) repository.description = index.description;
      if (index.homepage) repository.homepage = index.homepage;
      return await consume(repository, plugins);
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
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
    if (!COMMIT_PATTERN.test(commit)) throw new HttpError(502, '拉取仓库失败：无法解析提交');
    return commit;
  }

  private async readRepositoryFiles(
    repoDir: string,
  ): Promise<{ index: RepositoryIndex; plugins: RepositoryPluginFile[] }> {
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

    const plugins: RepositoryPluginFile[] = [];
    for (const item of index.plugins) {
      if (item.dir) {
        const dirAbs = await this.resolveRepoPath(rootReal, item.dir);
        if (!dirAbs || !(await stat(dirAbs).catch(() => undefined))?.isDirectory()) {
          throw new HttpError(400, `仓库索引中的插件目录不存在：${item.dir}`);
        }
        let entryFile: string | undefined;
        for (const name of ['client.js', 'client.mjs', 'index.js', 'index.mjs']) {
          const candidate = await this.resolveRepoPath(rootReal, `${item.dir}/${name}`);
          if (candidate && (await stat(candidate).catch(() => undefined))?.isFile()) {
            entryFile = candidate;
            break;
          }
        }
        let backendPath: string | undefined;
        let backendFile: string | undefined;
        for (const name of ['server.mjs', 'server.js']) {
          const rel = `${item.dir}/${name}`;
          const candidate = await this.resolveRepoPath(rootReal, rel);
          if (candidate && (await stat(candidate).catch(() => undefined))?.isFile()) {
            backendPath = rel;
            backendFile = candidate;
            break;
          }
        }
        if (!entryFile && !backendFile) {
          throw new HttpError(400, `仓库插件目录 ${item.dir} 缺少入口文件（client.js/index.js 或 server.mjs）`);
        }
        plugins.push({
          id: item.id,
          entryPath: item.dir,
          ...(backendPath ? { backendPath } : {}),
          ...(entryFile ? { file: entryFile } : {}),
          ...(backendFile ? { backendFile } : {}),
          repositoryRoot: rootReal,
          info: await this.readPluginInfo(rootReal, item),
        });
        continue;
      }
      const entryPath = item.entry ?? item.backend!;
      const entryFile = item.entry ? await this.resolveRepoPath(rootReal, item.entry) : undefined;
      const backendFile = item.backend ? await this.resolveRepoPath(rootReal, item.backend) : undefined;
      if (item.entry && (!entryFile || !(await stat(entryFile).catch(() => undefined))?.isFile())) throw new HttpError(400, `仓库索引中的入口文件不存在：${item.entry}`);
      if (item.backend && (!backendFile || !(await stat(backendFile).catch(() => undefined))?.isFile())) throw new HttpError(400, `仓库索引中的服务端入口文件不存在：${item.backend}`);
      plugins.push({
        id: item.id,
        entryPath,
        ...(item.backend ? { backendPath: item.backend } : {}),
        ...(entryFile ? { file: entryFile } : {}),
        ...(backendFile ? { backendFile } : {}),
        repositoryRoot: rootReal,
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
    const infoPath = item.info ?? (item.dir ? `${item.dir}/plugin.json` : defaultInfoPath(item.entry ?? item.backend!));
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
