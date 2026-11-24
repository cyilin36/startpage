# 架构说明

## 1. 定位

可自托管的插件化浏览器起始页系统：前后端分离，浏览器端为插件化宿主，服务端只负责持久化与资源分发。支持单 Docker 容器部署与单二进制运行。

## 2. 组成

| 部分 | 位置 | 职责 |
| --- | --- | --- |
| 核心运行时 | `web/src/core/` | 维护有序插件列表、按序叠放渲染、分配隔离容器、生命周期调度、错误边界、标识冲突检测、`data.nav`/`data.settings`/`style.settings` 权限与写权 |
| 系统层 | `web/src/ui/` | 独立于插件列表、固定最上层的设置入口与设置面板、登录界面、异常恢复通道；设置页外观消费 `--sp-settings-*` 令牌 |
| 插件 | `plugins/` | 各自工作区域内的功能实现，单文件 ES 模块；内置背景、搜索、导航三个基础层插件 |
| 共享契约 | `shared/src/` | 类型、导航数据结构、图标解析、配置包校验、默认值与接口定义 |
| 自托管服务端 | `server/src/` | 状态持久化、快照、鉴权、静态资源、插件镜像、插件仓库拉取、图标代理 |
| 构建与部署 | `scripts/`、`docker/` | 开发、打包、容器镜像与二进制产出 |

## 3. 分层边界

- 服务端不参与前端叠放顺序计算与标识冲突判定，只做校验、存取与分发。
- 服务端不执行插件脚本：仓库安装时只读取并原样保存入口 JS，清单校验由浏览器装载时完成。
- 插件不得读写其他插件的 DOM、状态或数据；跨插件数据只能经 `ctx.bus` 与 `ctx.data` 契约。
- 设置数据（`data.settings`）由服务端持久化，插件经 `ctx.data.settings` 只能读写自身命名空间；排序与密码始终由核心管理。
- 系统层不声明任何插件标识，不参与冲突检测，层级恒高于全部插件。
- 设置页外观通过 `--sp-settings-*` 令牌开放给插件：挂载 `style.settings` 权限的插件仅能覆盖令牌变量，无法访问设置页 DOM 或注入任意 CSS。
- 内置背景、搜索、导航三个基础层插件是兜底界面：始终启用、固定顺序（背景→搜索→导航）位于最底层，不可禁用、不可排序、不可卸载；扩展插件只能叠放其上覆盖，无法下移进入基础层。

## 4. 渲染与叠放

```
#app
├─ #sp-plugin-stack       固定铺满视口，承载插件层
│   ├─ [层 0] builtin-background   基础层，z-index = 100 + 0
│   ├─ [层 1] builtin-search       基础层，z-index = 100 + 1
│   ├─ [层 2] builtin-nav          基础层，z-index = 100 + 2
│   └─ [层 3] 扩展插件               z-index = 100 + 3（以此类推）
└─ #sp-system-layer        z-index = 2147483000，系统层
```

- 每个插件层为一个 `div`，内部挂载独立 Shadow Root，插件挂载于其中。
- 层按列表顺序叠放，序号越大越靠上；用户通过调整列表顺序决定覆盖关系。
- 背景、搜索、导航三个基础层插件固定在列表最底层且顺序固定：不可禁用、不可排序、不可卸载；扩展插件安装后追加在其上，只能覆盖，不能进入基础层。
- 层默认 `pointer-events: none`，插件对可交互元素显式设为 `auto`，保证留白区域穿透。
- 插件加载、挂载、运行异常时降级为错误卡片，不影响其余插件与系统层。

## 5. 插件装载流程

```
GET /api/state ──> 有序插件列表 + 私有配置 + 导航数据
        │
        ├─ 逐个 fetch(entry) ──> Blob URL ──> import() ──> 校验 manifest
        │
        ├─ 计算标识冲突、确定 data.nav 与 style.settings 写权持有者
        │
        └─ 按序创建层与 Shadow 容器 ──> mount(container, ctx)
```

状态变更（排序、启用、配置、导航数据）经服务端持久化后，核心重建受影响插件的容器并调用 `update(ctx)`。

### 5.1 仓库安装与更新

```
浏览器「安装插件」──> POST /api/plugins/repository/preview
                         │
                         ├─ 服务端 git 浅克隆仓库 ──> 解析 startpage-plugins.json
                         │                          合并 plugin.json 展示信息
                         │                          缓存入口 JS（token，10 分钟）
                         │
浏览器勾选插件 ────────> POST /api/plugins/repository/install
                         │
                         └─ 服务端保存入口资源 ──> 浏览器装载并校验清单 ID
                                                    │
                                                    └─ PUT /api/plugins 持久化 entry/manifest/info/origin
```

- 服务端只读取、原样保存入口 JS，不执行插件；清单校验由浏览器完成。
- 更新复用同一流程：git 来源按 `origin` 记录的仓库与引用重新预览，校验清单 ID 与已安装 ID 一致后替换 `entry`、`manifest`、`info` 及 `origin` 的提交与更新时间，保留启用状态与列表位置；url 来源按记录地址重新镜像；内置插件不提供单独更新。
- 安全边界：仓库地址仅接受 `http(s)`，不得包含账号密码或查询参数；入口限定为仓库内相对路径并按真实路径校验，禁止 `..`、绝对路径与指向仓库外的符号链接；采用浅克隆（`--depth 1`），单条 git 命令超时 60 秒，临时目录位于数据目录内并在拉取结束后删除。
- 仓库索引、展示信息来源与更新行为详见 [`plugin-repository.md`](./plugin-repository.md)。

## 6. 导航数据

`data.nav` 为与视觉无关的固定格式 JSON：

```json
{
  "version": 1,
  "activeEnv": "lan",
  "envs": [{ "id": "lan", "label": "内网" }, { "id": "wan", "label": "外网" }],
  "items": [
    {
      "id": "nas-1",
      "name": "群晖 NAS",
      "icon": "selfhst:synology-dsm",
      "urls": { "lan": "http://192.168.1.100:5000", "wan": "https://nas.mydomain.com" }
    }
  ]
}
```

规则：

- `data.nav` 是**权限挂载**而非区域标识：插件在清单 `permissions` 中声明 `data.nav` 后即可读取导航数据并申请写入。
- 写权独占：启用且挂载 `data.nav` 的插件中，排序最靠后者持有写入权，其余只读。
- 多环境回退：激活环境缺少某站点地址时，按环境顺序取第一个可用地址。
- 图标为自由字符串，核心仅透传；展示侧解析失败或加载失败降级为文字占位。
- 每次导航变更前由服务端保留历史快照；禁用或卸载声明插件不清空主导航数据。

## 7. 设置页外观

设置页属于前端核心（系统层），其外观以 CSS 自定义属性 `--sp-settings-*` 表达，默认回退到主题变量 `--sp-*`。

- 挂载 `style.settings` 权限的插件通过 `ctx.style.setSettingsTokens` 覆盖这些令牌，实现换肤；写权由启用且挂载该权限的插件中排序最靠后者独占。
- 令牌为受控白名单（`shared/src/settings-style.ts` 的 `SETTINGS_TOKENS`），未列出的变量被拒绝，值经校验禁止 `url()`、`@import`、`expression()` 等。
- 令牌以内联变量写入设置页外壳根节点，只影响设置页，不污染插件 Shadow DOM 或 `:root` 全局；插件卸载或写权转移时自动清除，恢复主题默认外观。
- 插件只能改外观，不能改设置页结构与内容；结构性扩展属于后续独立能力，不在本机制范围内。

## 8. 设置数据与分包导出

设置数据文档结构：

```jsonc
{
  "version": 1,
  "pluginOrder": ["ext-a", "ext-b"],       // 扩展插件显示顺序，排序唯一来源
  "pluginSettings": {
    "ext-a": { "enabled": true, "data": { } } // enabled 由用户控制，决定是否生效
  }
}
```

- 排序唯一真相为 `settings.pluginOrder`；插件数组顺序在归一化时按其推导，避免双重真相。
- 设置效生效条件：插件存在、插件启用、设置项 `enabled` 为真；否则不应用但保留数据。
- 设置页按插件分栏：插件在清单 `settings` 中声明设置契约（分组与字段），核心据此渲染图形化表单并把字段值按点路径写回设置数据；未声明契约的插件不提供编辑入口。
- 关联插件不存在的设置项作为孤立项保留，供设置页提示并手动删除。
- 访问密码不存放在设置数据中：它保留在服务端专用 `auth.json`，永不下发浏览器、不随导出外泄。
- 导出拆分为设置包（`data.settings`）与导航包（`data.nav`）两个独立文件，分别导入，互不覆盖。

## 9. 目录结构

```
shared/src/          共享契约（类型、导航、图标、配置包、默认值、接口）
server/src/          自托管服务端（零运行时依赖，node:http）
web/src/core/        核心运行时与宿主门面实现
web/src/ui/          系统层界面（设置、登录、恢复）
web/src/main.ts      启动入口
plugins/builtin-*/src/  三个内置基础层插件（背景 / 搜索 / 导航）
plugins/_shared/        插件共用的 DOM 与样式辅助（非独立插件）
plugins/<id>/src/       扩展插件源码，构建为 web/public/plugins/<id>.js
scripts/             构建、开发、二进制打包脚本
docs/                架构、插件协议、接口、部署文档
```

## 10. 开发与构建

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 插件 watch + 服务端 watch + 服务端进程 + Vite 开发服务器（`http://127.0.0.1:5173`） |
| `pnpm build` | 依次构建插件、前端、服务端，产物位于 `dist/` |
| `pnpm start` | 以 `dist/server.mjs` 运行，默认 `http://127.0.0.1:8787` |
| `pnpm typecheck` | 全量 TypeScript 检查 |
| `pnpm test` | Vitest 单元测试 |
| `pnpm build:binary` | 打包单文件可执行程序 |

## 11. 安全与容错

- 仅允许 `http`/`https` 导航地址与图标地址；插件 JS 由服务端镜像或从仓库拉取后同源分发，服务端不执行插件代码。
- 密码以 scrypt 散列存储，会话为 HMAC 签名 Cookie；登录失败限速。
- 导入前自动快照；系统层提供安全模式（仅系统层与三个基础层插件）与一键恢复默认配置。
