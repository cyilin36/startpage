# 插件仓库

插件可发布为 git 仓库，由起始页拉取仓库、按索引勾选安装，并按记录的来源更新。仓库契约的 TypeScript 定义位于 `shared/src/repository.ts`，服务端实现位于 `server/src/repository.ts`。

## 1. 仓库布局

推荐为每个插件使用统一产物目录（`node scripts/build-plugins.mjs --out dist`）：

```
<仓库根目录>/
├─ startpage-plugins.json   仓库索引，必需
└─ dist/
   └─ my-plugin/
      ├─ client.js          浏览器产物（有浏览器钩子时自动生成）
      ├─ server.mjs         服务端产物（有 server 钩子时自动生成）
      └─ plugin.json        展示信息，可选
```

- 索引文件固定在仓库根目录，文件名不可更改。
- 在 `startpage-plugins.json` 中使用 `"dir": "dist/my-plugin"` 即可自动识别目录内的 `client.js`/`client.mjs`/`index.js`/`index.mjs`、`server.mjs`/`server.js` 与 `plugin.json`。
- 也兼容分别声明 `"entry"` 与 `"backend"` 的旧式布局；浏览器入口是单文件自包含 ES 模块，后端入口可使用仓库内相对 ESM 导入。装载要求见 [插件协议](./plugin-protocol.md)。

## 2. 仓库索引

`startpage-plugins.json` 声明仓库内可安装的插件：

```jsonc
{
  "schemaVersion": 1,
  "name": "示例插件仓库",
  "description": "一组起始页扩展插件",
  "homepage": "https://example.com/plugins",
  "plugins": [
    {
      "id": "ext-clock",
      "dir": "dist/ext-clock",
      "name": "时钟",
      "description": "在桌面显示时钟",
      "version": "1.2.0",
      "author": "示例作者",
      "homepage": "https://example.com/clock",
      "license": "MIT",
      "tags": ["工具"],
      "prerequisites": [
        { "id": "ext-calendar", "name": "日历", "url": "https://example.com/calendar" }
      ]
    }
  ]
}
```

### 2.1 顶层字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `schemaVersion` | 否 | 结构版本，必须为 `1`；缺省视为 `1` |
| `name` | 否 | 仓库名称（不设长度上限） |
| `description` | 否 | 仓库说明（不设长度上限） |
| `homepage` | 否 | 仓库主页，仅 `http(s)` 地址 |
| `plugins` | 是 | 插件声明数组，至少 1 项；数量不设上限，受索引文件体积约束 |

### 2.2 插件字段

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 小写字母、数字与 `._-`（1–128 字符），必须与插件清单 `manifest.id` 一致 |
| `dir` | 与 `entry`/`backend` 互斥 | 统一插件目录的相对路径；自动探测 `client.js`/`index.js`、`server.mjs` 与 `plugin.json` |
| `entry` | 兼容写法 | 浏览器入口的相对路径，以 `.js` 或 `.mjs` 结尾 |
| `backend` | 兼容写法 | 后端 Node ESM 入口的相对路径，以 `.js` 或 `.mjs` 结尾；可与 `entry` 同时声明 |
| `name` | 否 | 展示名称 |
| `description` | 否 | 说明 |
| `version` | 否 | 非空无空白版本号（1–64 字符） |
| `author` | 否 | 作者 |
| `homepage` | 否 | 插件主页，仅 `http(s)` 地址 |
| `license` | 否 | 许可标识 |
| `tags` | 否 | 非空字符串标签数组（数量与长度不设上限） |
| `prerequisites` | 否 | [前置插件列表](./plugin-protocol.md#前置插件)。也可声明在 `plugin.json`，供拉取仓库时读取。 |
| `info` | 否 | 自定义信息文件路径，以 `.json` 结尾；缺省为入口同目录的 `plugin.json` |

- 同一索引内 `id` 与用于选择安装的入口路径（`dir`，或 `entry` / `backend`）均不得重复；`dir` 不能与 `entry`/`backend` 同时声明。
- `dir`、`entry` 与 `backend` 都必须为仓库内的 POSIX 相对路径：不得以 `/` 开头，不得包含 `..`、反斜杠、查询串或片段。
- 索引声明的目录或入口文件必须存在，否则仓库校验失败。

## 3. 展示信息

展示信息用于插件管理列表与仓库预览，字段为 `PluginInfo`：`name`、`version`、`description`、`author`、`homepage`、`license`、`repository`、`tags`、`changelog`。

来源按优先级从高到低合并：

1. 仓库索引项中的同名展示字段。
2. 入口同目录的 `plugin.json`，或索引项 `info` 指定的信息文件。
3. 插件清单的 `name`、`version`、`description`、`author`、`website`。

- 高优先级来源的非空字段覆盖低优先级来源，空字段不参与覆盖。
- `plugin.json` 可提供 `repository` 与 `changelog`，索引项与清单无对应字段。
- 信息文件不是合法 JSON 时仓库校验失败；字段类型不符或超长时该字段被丢弃。
- 合并结果保存到 `PluginEntry.info`，随状态与配置包持久化。
- 插件管理列表按合并后的展示信息显示说明、作者、许可、主页与标签，并按 `origin` 显示来源类型、仓库地址、提交与安装或更新时间。

## 4. 安装

### 4.1 输入与分类

插件管理页「安装插件」输入地址后按以下规则处理：

- 以 `/` 开头的同源路径，或以 `.js`、`.mjs` 结尾的 `http(s)` 地址：作为单文件插件安装；远程地址由服务端抓取并镜像。
- 其他 `http(s)` 地址：作为 git 仓库拉取，列出仓库内插件供勾选安装。

仓库地址可用末尾的 `#引用` 指定分支、标签或提交，也支持直接粘贴 GitHub / Gitee（`/tree/<引用>`）、GitLab（`/-/tree/<引用>`）和 Gitea / Forgejo / Codeberg（`/src/branch/<引用>`、`/src/tag/<引用>`、`/src/commit/<引用>`）网页分支链接：

```
https://github.com/user/startpage-plugins#v1.2.0
https://github.com/user/startpage-plugins/tree/feat/monitor-expiry
```

- 仅支持 `http(s)` 地址，不得包含用户名、密码或查询参数。
- 「设置 → 插件管理」直接列出候选插件。前置插件的 ID、当前状态和获取链接显示在对应条目中，不影响勾选、安装或启用。
- 仓库拉取成功后展示仓库名称、说明、主页、引用与提交，以及各插件的信息、入口路径、已安装状态与可更新标记；已安装的插件不可勾选。

### 4.2 安装流程

1. 服务端临时拉取仓库，读取索引与展示信息，清理临时目录后返回候选列表。
2. 浏览器提交勾选的入口路径；服务端重新取得预览时的提交。浏览器入口镜像为同源资源；后端入口及其相对依赖保存在私有目录。
3. 有浏览器入口时，浏览器装载模块并校验清单 `id`；仅后端插件在安装时也会由服务端读取其真实 `manifest`（含 `settings` 设置契约）并与仓库展示信息合并。
4. 浏览器将 `{ id, enabled, source, entry?, backend?, manifest, info, origin }` 经 `PUT /api/plugins` 持久化。
5. 若已安装成功的插件声明了前置，设置页显示一次提示弹窗，可直接打开前置插件的获取链接；安装无需等待确认。

- 安装来源记录 `origin` 的 `kind` 为 `git`、`url` 或 `builtin`，`source` 为原始安装输入。
- 新安装的插件追加到列表末尾并默认启用。

### 4.3 预览生命周期

关闭安装界面、离开插件面板或完成安装后，页面清除预览。安装时仓库及对应提交仍须可访问；服务端不保存预览内容，不执行插件脚本。

## 5. 更新

- 插件管理列表对 `git` 与 `url` 来源的插件提供「更新」按钮；内置插件随核心版本更新，不提供单独更新。
- `git` 来源：按 `origin` 记录的仓库与引用重新拉取，定位原入口路径（或同 ID 插件），重新安装并校验清单 ID 必须与已安装 ID 一致。未指定引用时按仓库默认分支拉取。
- `url` 来源：按记录的来源地址重新抓取单文件插件。
- 成功后替换 `entry`、`backend`、`manifest`、`info` 与 `origin` 的 `commit`、`updatedAt`，保留启用状态与列表位置；失败时保留原插件并提示错误。
- 仓库预览将仓库版本与已安装版本按点分数字比较，仓库版本更高时标记「可更新」。

## 6. 配置导出与导入

- 导出配置包时保留插件的 `origin` 与 `info`。
- 导入全量配置时，`git` 来源插件按记录的仓库、引用与入口路径重新拉取；成功则写入新入口与提交，失败则保留占位并给出警告。
- `url` 来源插件按来源地址重新镜像，失败时同样保留占位并给出警告。
- 内置插件与同源路径插件直接恢复。

## 7. 环境与安全

- 服务端通过系统 `git` 命令拉取仓库，运行环境需安装 git；Docker 镜像已包含 `git` 与 `ca-certificates`。
- 未安装 git 时接口返回 `503`，错误信息为「服务器未安装 git」；拉取失败返回 `502`。
- 仓库地址仅接受 `http(s)`；采用浅克隆（`--depth 1`），单条 git 命令超时 60 秒。
- 仓库目录位于数据目录的临时子目录，拉取结束后删除。
- 入口路径按仓库内相对路径校验，并按真实路径检查，禁止 `..`、绝对路径与指向仓库外的符号链接。
- 仓库预览不执行插件代码。安装并启用后，后端入口作为可信 Node 代码在服务端执行；请只安装可信来源。后端文件不会被静态资源服务暴露。

## 8. 本地压缩包上传安装

「设置 → 插件管理」支持直接选择或拖放上传 `.zip`、`.tar.gz`、`.tgz`、`.tar` 插件压缩包（体积上限 50 MB，解压后上限 100 MB），由服务端纯 Node 零依赖解压并解析装载：

- **仓库压缩包**：根目录（或唯一顶层目录内）包含 `startpage-plugins.json`，解析出所有候选插件供勾选安装或覆盖更新。
- **单插件压缩包**：根目录（或唯一顶层目录内）包含 `client.js`/`index.js`、`server.mjs`（至少其一）或唯一 `.js`/`.mjs` 脚本，以及可选 `plugin.json`。上传后单插件包会自动完成装载与启用，并立即同步服务端后端插件。
- **覆盖更新**：重复上传同 `id` 的插件压缩包时，会在原列表位置覆盖更新入口并保留启用状态。
- **安全限制**：禁止符号链接、硬链接、绝对路径、`..` 路径穿越与加密压缩包，自动忽略 macOS 附带的 `__MACOSX`、`.DS_Store`、`._*` 元数据文件。
