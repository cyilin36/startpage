#!/usr/bin/env node
/**
 * 构建插件：支持统一单文件入口 `plugins/<id>/src/index.ts`（自动按浏览器/服务端拆分产物），
 * 同时向后兼容独立的 `plugins/<id>/src/backend.ts`。
 *
 * 默认输出：
 *   浏览器产物 -> web/public/plugins/<id>.js
 *   服务端产物 -> dist/backend-plugins/<id>.mjs
 * 指定 `--out <dir>` 时输出为统一目录结构（可直接作为仓库 `"dir"` 使用）：
 *   浏览器产物 -> <out>/<id>/client.js
 *   服务端产物 -> <out>/<id>/server.mjs
 *
 * 用法：node scripts/build-plugins.mjs [--watch] [--source <dir>] [--out <dir>]
 */
import { context } from 'esbuild';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectPluginSource, transformPluginEntry } from './lib/plugin-split.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const defaultPluginsDir = path.join(root, 'plugins');
const defaultClientOutDir = path.join(root, 'web/public/plugins');
const defaultServerOutDir = path.join(root, 'dist/backend-plugins');
const sharedEntry = path.join(root, 'shared/src/index.ts');

function parseArgs(argv) {
  let watch = false;
  let sourceDir = defaultPluginsDir;
  let outDir;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--watch') {
      watch = true;
    } else if (arg === '--source' && argv[i + 1]) {
      sourceDir = path.resolve(argv[++i]);
    } else if (arg === '--out' && argv[i + 1]) {
      outDir = path.resolve(argv[++i]);
    }
  }
  return { watch, sourceDir, outDir };
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function discoverPlugins(pluginsDir = defaultPluginsDir) {
  let dirs = [];
  try {
    dirs = await readdir(pluginsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const entries = [];
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue;
    const entry = path.join(pluginsDir, dir.name, 'src/index.ts');
    const backend = path.join(pluginsDir, dir.name, 'src/backend.ts');
    if (existsSync(entry)) {
      const source = await readFile(entry, 'utf8');
      const inspected = inspectPluginSource(source, entry);
      if (inspected.hasClient) {
        entries.push({ name: dir.name, entry, side: 'client', split: inspected.hasServer });
      }
      if (inspected.hasServer) {
        entries.push({ name: dir.name, entry, side: 'server', split: true });
      } else if (existsSync(backend)) {
        entries.push({ name: dir.name, entry: backend, side: 'server', split: false });
      }
    } else if (existsSync(backend)) {
      entries.push({ name: dir.name, entry: backend, side: 'server', split: false });
    }
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name) || a.side.localeCompare(b.side));
}

function createSplitPlugin(entry, side) {
  const resolvedEntry = path.resolve(entry);
  let realEntry = resolvedEntry;
  try {
    realEntry = realpathSync(resolvedEntry);
  } catch {
    // ignore
  }
  const candidates = [...new Set([resolvedEntry, realEntry])].map((p) => `^${escapeRegExp(p)}$`);
  const filter = new RegExp(candidates.join('|'));
  return {
    name: `plugin-split-${side}`,
    setup(build) {
      build.onLoad({ filter }, async (args) => {
        const source = await readFile(args.path, 'utf8');
        const contents = transformPluginEntry(source, args.path, side);
        return {
          contents,
          loader: 'ts',
          resolveDir: path.dirname(args.path),
        };
      });
    },
  };
}

function createClientNodeGuardPlugin() {
  return {
    name: 'plugin-client-node-guard',
    setup(build) {
      build.onResolve({ filter: /^node:/ }, (args) => ({
        errors: [
          {
            text: `浏览器插件产物不能引用 Node 内置模块 "${args.path}"；请将其仅用于 server 钩子内`,
          },
        ],
      }));
    },
  };
}

function resolveOutfile(name, side, outDir) {
  if (outDir) {
    return path.join(outDir, name, side === 'server' ? 'server.mjs' : 'client.js');
  }
  return side === 'server'
    ? path.join(defaultServerOutDir, `${name}.mjs`)
    : path.join(defaultClientOutDir, `${name}.js`);
}

function optionsFor(spec, watch, outDir) {
  const { name, entry, side, split } = spec;
  const server = side === 'server';
  const outfile = resolveOutfile(name, side, outDir);
  const plugins = [];
  if (split) plugins.push(createSplitPlugin(entry, side));
  if (!server) plugins.push(createClientNodeGuardPlugin());
  return {
    outfile,
    esbuild: {
      entryPoints: [entry],
      outfile,
      bundle: true,
      ...(server ? { platform: 'node', packages: 'external' } : {}),
      format: 'esm',
      target: server ? 'node22' : 'es2022',
      minify: !watch,
      sourcemap: false,
      legalComments: 'none',
      alias: { '@shared': sharedEntry },
      define: {
        'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production'),
      },
      plugins,
      logLevel: 'warning',
    },
  };
}

export async function runBuild({
  watch = false,
  sourceDir = defaultPluginsDir,
  outDir,
  quiet = false,
} = {}) {
  const entries = await discoverPlugins(sourceDir);
  if (entries.length === 0) {
    if (!quiet) console.warn('[plugins] 未发现插件源码：plugins/<id>/src/index.ts');
    return [];
  }

  const built = [];
  if (watch) {
    const contexts = [];
    for (const spec of entries) {
      const { outfile, esbuild } = optionsFor(spec, true, outDir);
      await mkdir(path.dirname(outfile), { recursive: true });
      const ctx = await context(esbuild);
      await ctx.watch();
      contexts.push(ctx);
      if (!quiet) console.log(`[plugins] watch ${spec.name} ${spec.side}`);
      built.push({ ...spec, outfile });
    }
    const dispose = async () => {
      await Promise.all(contexts.map((ctx) => ctx.dispose()));
      process.exit(0);
    };
    process.on('SIGINT', dispose);
    process.on('SIGTERM', dispose);
    return built;
  }

  const { build } = await import('esbuild');
  for (const spec of entries) {
    const { outfile, esbuild } = optionsFor(spec, false, outDir);
    await mkdir(path.dirname(outfile), { recursive: true });
    await build(esbuild);
    if (!quiet) {
      const displayOut = path.relative(root, outfile);
      console.log(`[plugins] ${spec.name} ${spec.side} -> ${displayOut}`);
    }
    built.push({ ...spec, outfile });
  }
  return built;
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const { watch, sourceDir, outDir } = parseArgs(process.argv.slice(2));
  await runBuild({ watch, sourceDir, outDir });
}
