# 服务端接口

接口契约的 TypeScript 定义位于 `shared/src/api.ts` 与 `shared/src/api-client.ts`，本文件与代码定义不一致时以代码为准。

## 通用约定

- 全部接口以 `/api` 为前缀，请求与响应均为 JSON（图标代理返回图片字节除外）。
- 除 `health`、`auth/*`、`icons/*` 外均要求鉴权，未通过返回 `401`。
- 失败响应统一为 `{ "ok": false, "error": string, "details"?: string[] }`。
- 认证方式：HttpOnly Cookie `sp_session`，或请求头 `Authorization: Bearer <token>`。

## 鉴权

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 存活探测，返回名称、版本与鉴权状态 |
| GET | `/api/auth/status` | 当前鉴权状态 `AuthState` |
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
| PATCH | `/api/plugins/:id` | `{ enabled?, entry?, manifest? }` → `ServerState` |
| DELETE | `/api/plugins/:id` | 移除插件条目，并清理其设置项与排序 id |
| PUT | `/api/plugins/:id/config` | `{ config }` 替换该插件私有配置 |
| POST | `/api/plugins/mirror` | `{ source }` 抓取远程插件并镜像到本机，返回 `{ entry, hash, bytes }` |
| GET | `/api/plugins/assets/:file` | 返回已镜像的插件 JS |

`ServerState`：

```json
{
  "meta": { "schemaVersion": 1, "updatedAt": "…", "version": "0.1.0" },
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
- `http(s)://…`：安装时由服务端抓取并镜像，`entry` 指向 `/api/plugins/assets/<hash>.js`。

## 导航数据

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| PUT | `/api/nav` | `{ nav, reason? }` → 校验并持久化，写入前自动生成导航快照；返回 `{ ok, snapshotId }` |

写权判定由前端核心完成，服务端只负责校验、持久化与快照，不介入顺序或冲突计算。

## 设置数据与分包导出

设置数据（`data.settings`）与导航数据（`data.nav`）分别导出、分别导入，互不覆盖。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/settings/export` | 生成设置包（`kind: 'settings'`），只含 `pluginOrder` 与 `pluginSettings`，**不含密码** |
| PATCH | `/api/settings/plugins/:id` | `{ enabled }` 切换该插件设置是否生效 |
| DELETE | `/api/settings/plugins/:id` | 删除孤立插件设置项（插件仍存在时返回 400） |
| POST | `/api/settings/import` | `{ package }` → 更新设置数据并按 `pluginOrder` 重排插件；生成导入快照 |
| GET | `/api/nav/export` | 生成导航包（`kind: 'nav'`），只含 `data.nav` |
| POST | `/api/nav/import` | `{ package }` → 只更新导航数据；生成导入快照 |

- 密码仅保存在服务端 `auth.json`，永不下发浏览器，也不出现在任何导出包中。
- 设置项结构为 `{ enabled, data }`；`enabled` 由用户控制，决定该插件设置是否生效。
- 导入设置时，指向未安装插件的设置项会保留为孤立项，等待在设置页手动删除。

## 快照与配置包

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/snapshots?kind=nav\|config\|import&limit=` | 快照元数据列表 |
| GET | `/api/snapshots/:id` | `{ meta, payload }` 完整快照 |
| POST | `/api/snapshots/:id/restore` | 回滚到该快照 → `ServerState` |
| GET | `/api/config/export` | 生成旧版合并包 `GlobalConfigPackage`（兼容保留，建议改用分包导出） |
| POST | `/api/config/import` | `{ mode: 'full' \| 'nav', package }` → `ImportResult` |
| POST | `/api/config/reset` | 恢复默认主界面配置 → `ServerState` |

导入语义：

- `full`：整体替换插件列表、设置数据与导航数据；`nav`：只替换导航数据。
- 导入前自动生成 `import` 类型快照。
- 包内插件在当前环境无法恢复时保留占位、标记缺失，不阻断其余部分。

## 图标代理

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/icons/proxy?url=<encoded>` | 抓取远程图标并缓存，返回图片字节 |

约束：仅允许 `http`、`https`；超时 8s；单图上限 512KB；缓存于数据目录；拒绝云元数据地址。

## 服务端配置项

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `./data` | 数据目录（状态、快照、镜像插件、图标缓存） |
| `STATIC_DIR` | `./dist/web` | 前端静态资源目录 |
| `STARTPAGE_PASSWORD` | 空 | 访问密码；设置后强制鉴权 |
| `STARTPAGE_AUTH` | 空 | 设为 `off` 关闭鉴权 |
| `STARTPAGE_TRUST_PROXY` | 空 | 设为 `1` 时信任 `X-Forwarded-For` |

数据目录结构：

```
data/
  state.json          # ServerState
  auth.json           # 密码散列与会话密钥
  snapshots/          # <kind>-<时间戳>-<随机>.json
  plugins/            # 镜像的远程插件 <hash>.js
  icons/              # 图标缓存 <hash>.<ext>
```
