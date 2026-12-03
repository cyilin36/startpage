# 服务端接口

接口契约的 TypeScript 定义位于 `shared/src/api.ts` 与 `shared/src/api-client.ts`，本文件与代码定义不一致时以代码为准。

## 通用约定

- 接口以 `/api` 为前缀。除图片、插件脚本等资源外，请求与响应均使用 JSON。
- JSON 请求体默认不设体积上限：设置数据可包含上传文件（base64 `data:` URL），体积由部署方的反向代理与磁盘能力约束。
- 受保护的接口在未通过鉴权时返回 `401`；启动接口只向已获准访问的会话返回业务状态。
- 失败响应统一为 `{ "ok": false, "error": string, "details"?: string[] }`。
- 认证方式：HttpOnly Cookie `sp_session`，或请求头 `Authorization: Bearer <token>`。

## 鉴权

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 存活探测，返回名称、版本与鉴权状态 |
| GET | `/api/auth/status` | 当前鉴权状态 `AuthState` |
| GET | `/api/bootstrap` | 返回 `{ auth, state? }`；锁定时不含 `state` |
| POST | `/api/auth/login` | `{ password }` → 设置会话 Cookie |
| POST | `/api/auth/logout` | 清除会话 |
| POST | `/api/auth/password` | `{ password }` → 设置或更换访问密码（要求已通过鉴权，或尚未配置密码） |

鉴权状态 `AuthState`：`{ required, authenticated, method: 'password' | 'none' }`。
未配置密码时 `required = false`，起始页可直接访问；可在系统层设置密码。

## 状态与插件

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/state` | 返回完整 `ServerState` |
| PUT | `/api/plugins` | `{ plugins }` 整体替换有序插件列表 → `ServerState` |
| PATCH | `/api/plugins/:id` | `{ enabled?, entry?, backend?, manifest? }` → `ServerState` |
| DELETE | `/api/plugins/:id` | 移除插件条目，并清理其设置项与排序 id |
| PUT | `/api/plugins/:id/config` | `{ config, secrets? }` 替换该插件设置数据（`pluginSettings[id].data`，可含 `file` 字段的 data URL，不设体积配额）；提供 `secrets` 时同步更新服务端隔离的敏感设置字段 |
| GET | `/api/plugins/:id/secrets` | 读取该插件在服务端隔离保存的敏感设置字段（`secret: true`）；需登录，不在 `ServerState` 中 |
| PUT | `/api/plugins/:id/secrets` | `{ secrets }` 整体替换该插件的敏感设置字段并同步后端实例 |
| GET | `/api/plugins/:id/storage` | 读取插件私有数据：`{ ok, data, updatedAt? }`；未保存过时 `data` 为 `{}` |
| PUT | `/api/plugins/:id/storage` | `{ data }` 整体写入插件私有数据（不设体积配额）→ `{ ok, updatedAt }` |
| POST | `/api/plugins/:id/backend-reload` | 重启后端实例；仓库代码更新用插件「更新」操作 |
| 任意注册方法 | `/api/plugins/:id/backend/*` | 后端插件注册的鉴权路由，直接交给 Node 请求处理函数 |
| POST | `/api/plugins/mirror` | `{ source }` 抓取远程插件并镜像到本机，返回 `{ entry, hash, bytes }` |
| POST | `/api/plugins/upload` | 上传 `.zip`/`.tar.gz`/`.tgz`/`.tar` 插件压缩包（原始二进制 + `X-Filename` 或 `multipart/form-data`），解压解析并返回候选插件 |
| POST | `/api/plugins/repository/preview` | `{ source }` 临时拉取 git 仓库，返回 `{ ok, token, repository, plugins }` 后不保留副本 |
| POST | `/api/plugins/repository/install` | `{ token, plugins }` 安装预览中选中的插件，返回 `{ ok, plugins }` |
| GET | `/api/plugins/assets/:file` | 返回已镜像的插件 JS |
| GET、HEAD | `/api/settings/assets/:hash` | 读取当前壁纸或标签页图标；按会话鉴权，支持 `ETag` 条件请求 |

内置背景插件的 `imageFile`、`faviconFile` 可按原格式上传。保存后状态返回 `{ name, type, size, assetUrl }`，更新其他设置时可回传该引用。图片响应使用 `private, no-cache`；条件命中返回 `304`，不再被任何字段引用的旧图返回 `404`。设置包及全量配置包仍内嵌图片，可跨实例恢复。

首页 HTML 在访问获准且背景插件设置生效时包含自定义标签标题、图标地址。未登录时使用默认标签。首页不允许共享缓存，启用鉴权时使用 `private, no-store`。

`ServerState`：

```json
{
  "meta": { "schemaVersion": 1, "updatedAt": "…", "version": "1.0.0-rc1" },
  "plugins": [{ "id": "builtin-background", "enabled": true, "source": "builtin", "entry": "/plugins/builtin-background.js" }],
  "settings": {
    "version": 1,
    "pluginOrder": [],
    "pluginSettings": {
      "builtin-background": { "enabled": true, "data": {} }
    }
  },
  "nav": { "version": 1, "activeEnv": "lan", "envs": [], "items": [] }
}
```

插件来源 `source`：

- `builtin`：内置插件，入口由内置注册表解析为 `/plugins/<id>.js`。
- `/plugins/xxx.js` 形式的同源相对路径：由静态托管直接分发。
- `http(s)://…` 单文件插件地址：安装时由服务端抓取并镜像，`entry` 指向 `/api/plugins/assets/<hash>.js`。
- git 仓库地址：按仓库索引安装；浏览器 `entry` 保存为同源资源，后端 `backend` 保存为私有服务端目录文件，来源记录在 `origin`。

`PUT /api/plugins` 接受并持久化以下插件条目的完整字段；`PATCH /api/plugins/:id` 支持修改 `enabled`、`entry`、`backend`、`manifest`。`entry` 与 `backend` 至少使用一个；历史缺失入口占位仍可保留。

插件条目除 `id`、`enabled`、`source`、可选的 `entry` 和 `backend` 外还保存：

- `manifest`：安装时的清单快照。
- `info`：合并后的展示信息 `PluginInfo`（仓库索引 > 信息文件 > 清单）。
- `origin`：安装来源记录 `{ kind, source, repo?, ref?, path?, commit?, installedAt?, updatedAt? }`，`kind` 为 `builtin`、`url`、`git` 或 `upload`。

字段含义与更新规则见 [插件仓库](./plugin-repository.md)。

### 插件仓库接口

`POST /api/plugins/repository/preview` 请求：

```json
{ "source": "https://github.com/user/startpage-plugins#v1.2.0" }
```

响应：

```json
{
  "ok": true,
  "token": "…",
  "repository": {
    "url": "https://github.com/user/startpage-plugins",
    "ref": "v1.2.0",
    "commit": "…",
    "name": "示例插件仓库",
    "description": "一组起始页扩展插件",
    "homepage": "https://example.com/plugins"
  },
  "plugins": [
    {
      "id": "ext-clock",
      "entryPath": "dist/clock.js",
      "info": { "name": "时钟", "version": "1.2.0", "author": "示例作者", "tags": ["工具"] },
      "installed": false,
      "updateAvailable": false
    }
  ]
}
```

- `source` 仅支持 `http(s)` 地址，可用 `#引用` 指定分支、标签或提交，不得包含用户名、密码或查询参数。
- `repository` 中 `ref`、`name`、`description`、`homepage` 可缺省；`commit` 为实际解析到的提交。
- 插件项中 `installedVersion` 仅在已安装且能取到版本时出现；`updateAvailable` 按仓库版本高于已安装版本判定。

`POST /api/plugins/repository/install` 请求：

```json
{ "token": "…", "plugins": ["dist/clock.js"] }
```

响应：

```json
{
  "ok": true,
  "plugins": [
    {
      "id": "ext-clock",
      "entryPath": "dist/clock.js",
      "entry": "/api/plugins/assets/<hash>.js",
      "info": { "name": "时钟", "version": "1.2.0" }
    }
  ]
}
```

- `plugins` 每项为预览响应中的 `entryPath`。
- 返回的 `entry` 已保存为本地插件资源，浏览器据此装载并校验清单；`info` 可缺省。

错误响应：

| 状态码 | 场景 |
| --- | --- |
| `400` | 地址非法、索引缺失或校验失败、入口不在预览中、参数格式错误 |
| `404` | 预览凭据无效，需重新预览 |
| `502` | 拉取仓库失败 |
| `503` | 服务器未安装 git |

候选列表仅保存在页面内存中。安装时服务端按凭据重新拉取预览时的提交，只保存选中的入口。服务重启后需重新预览。

## 导航数据

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| PUT | `/api/nav` | `{ nav }` → 校验并持久化导航数据；成功返回 `{ ok: true }` |

写权判定由前端核心完成，服务端只负责校验与持久化，不介入顺序或冲突计算。

## 设置数据与分包导出

设置数据（`data.settings`）与导航数据（`data.nav`）分别导出、分别导入，互不覆盖。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/settings/export` | 生成设置包（`kind: 'settings'`），只含 `pluginOrder` 与 `pluginSettings`，**不含密码** |
| PATCH | `/api/settings/plugins/:id` | `{ enabled }` 切换该插件设置是否生效 |
| DELETE | `/api/settings/plugins/:id` | 删除孤立插件设置项（插件仍存在时返回 400） |
| POST | `/api/settings/import` | `{ package }` → 更新设置数据并按 `pluginOrder` 重排插件 |
| GET | `/api/nav/export` | 生成导航包（`kind: 'nav'`），只含 `data.nav` |
| POST | `/api/nav/import` | `{ package }` → 只更新导航数据 |

- 密码仅保存在服务端 `auth.json`，永不下发浏览器，也不出现在任何导出包中。
- 设置项结构为 `{ enabled, data }`；`enabled` 由用户控制，决定该插件设置是否生效。
- `file` 类型字段的文件内容以 base64 `data:` URL 存在 `data` 中，随设置包导出与导入，不设体积配额。
- 导入设置时，指向未安装插件的设置项会保留为孤立项，等待在设置页手动删除。

## 配置包

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/config/export` | 生成旧版合并包 `GlobalConfigPackage`（兼容保留，建议改用分包导出） |
| POST | `/api/config/import` | `{ mode: 'full' \| 'nav', package }` → `ImportResult` |
| POST | `/api/config/reset` | 恢复默认主界面配置 → `ServerState` |

导入语义：

- `full`：整体替换插件列表、设置数据与导航数据；`nav`：只替换导航数据。
- 包内插件在当前环境无法恢复时保留占位、标记缺失，不阻断其余部分。
- 配置包保留插件的 `origin` 与 `info`；`full` 导入时 `git` 来源插件按记录重新拉取，失败则保留占位并给出警告。

## 图标代理

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/icons/proxy?url=<encoded>` | 抓取远程图标并缓存，返回图片字节 |

仅允许 `http`、`https`；每跳等待响应头超时为 8 秒。逐跳校验目标地址，拒绝循环和云元数据地址；完整图标可缓存至数据目录。

## 服务端配置项

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `./data` | 数据目录（状态、插件资源、图标缓存） |
| `STATIC_DIR` | `./dist/web` | 前端静态资源目录 |
| `STARTPAGE_PASSWORD` | 空 | 访问密码；设置后强制鉴权 |
| `STARTPAGE_AUTH` | 空 | 设为 `off` 关闭鉴权 |
| `STARTPAGE_TRUST_PROXY` | 空 | 设为 `1` 时信任 `X-Forwarded-Proto` |

数据目录结构：

```
data/
  state.json          # ServerState
  auth.json           # 密码散列与会话密钥
  plugins/            # 插件资源：远程镜像与仓库入口 <hash>.js
  icons/              # 图标缓存 <hash>.<ext>
  settings-assets/    # 壁纸与标签页图标；不是公开静态目录
  plugin-storage/     # 插件私有数据 <插件 ID>.json（独立于 state.json 与设置数据）
```
