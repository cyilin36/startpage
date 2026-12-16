# 插件协议

本文件是插件的唯一实现规范。核心运行时、插件作者、系统层界面均以此为准。

## 1. 形态与装载

插件采用**单文件统一编写**（`plugins/<id>/src/index.ts`），默认导出一个对象（推荐使用 `definePlugin(...)`）：包含同一份 `manifest`，以及按需声明的浏览器端生命周期（`mount` / `update` / `unmount`）和服务端生命周期（`server.mount` / `server.unmount`）。构建脚本会自动将前后端代码与依赖拆分为独立的浏览器产物与服务端产物，仅前端、仅后端或全栈插件写法完全一致。

```ts
import { definePlugin } from '@shared';
import { readFile } from 'node:fs/promises';

export default definePlugin({
  manifest: {
    id: 'my-plugin',
    name: '示例插件',
    version: '1.0.0',
    identifiers: ['my.area'],
    settings: {
      version: 1,
      sections: [
        {
          id: 'main',
          title: '配置',
          fields: [
            { key: 'file', type: 'text', label: '读取路径' },
            { key: 'apiKey', type: 'text', label: '密钥', secret: true },
          ],
        },
      ],
    },
  },
  mount(container, ctx) {
    // 浏览器端渲染；构建时自动剥离 server 及其仅服务端使用的导入/辅助函数
  },
  update(ctx) {
    …
  },
  unmount() {
    …
  },
  server: {
    // 服务端逻辑（Node ESM）；构建时自动剥离浏览器端 mount/update/unmount
    async mount(ctx) {
      ctx.route('GET', 'message', async (_req, res) => {
        const message = await readFile(String(ctx.config.file), 'utf8');
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ message }));
      });
      ctx.onCleanup(() => { /* 清理定时器、连接等 */ });
    },
  },
});
```

核心装载与隔离流程：
- **浏览器端**：`fetch(entry)` 取回单文件自包含 ES 模块 → 生成同源 Blob URL → `import()` → 校验默认导出的 `manifest`。构建时已内联 `@shared` 及客户端依赖，并自动剥离 `server` 钩子、仅服务端使用的辅助函数与 `node:*` 导入；若浏览器钩子误引用了 `node:*` 模块，构建期直接报错拦截。
- **服务端**：Node ESM 模块由服务端直接 `import()`，可使用 Node 内置模块、文件系统、网络及运行环境已安装的包，没有能力白名单或沙箱。服务端产物存放于私有数据目录，绝不通过静态资源路由提供。同时向后兼容旧版独立 `plugins/<id>/src/backend.ts` 写法。

后端路由位于 `/api/plugins/<id>/backend/<route>`，沿用原有登录鉴权；`ctx.route(method, route, handler)` 支持精确路径、路径参数（如 `servers/:id`，通过第 4 参数 `params` 读取）、尾部通配符（如 `proxy/*`，写入 `params['*']`）以及 `method = '*'` 匹配任意 HTTP 方法。前端同 ID 插件可调用 `await ctx.backend.request('message')`，直接返回标准 `Response`（非 2xx 不自动抛错，便于读取业务错误体）。插件设置前后端统一：均通过 `manifest.settings` 声明图形化表单；普通字段保存在 `pluginSettings[id].data`，标记 `secret: true` 的敏感字段单独保存在服务端 `data/plugin-secrets/<id>.json`（仅在鉴权后的 `/api/plugins/<id>/secrets` 读取，不写入 `/api/bootstrap`、`/api/state` 或普通配置导出）。后端 `ctx.config` 直接获取普通设置与敏感设置合并后的完整快照，无需区分前后端配置；`ctx.setConfig(patch)` 也会按契约自动拆分写入。卸载、删除孤立设置或恢复默认时会删除对应的敏感配置；同 ID 插件来源或后端入口变更时，旧敏感配置不会向新插件生效。

后端 `mount(ctx)` 在插件启用时运行，禁用、卸载或服务关闭时调用 `unmount()` 与 `onCleanup()`；当该插件设置开关关闭时，后端实例保持运行但 `ctx.config` 为空对象 `{}`。配置变更时，若插件声明了可选的 `server.update(ctx)` 钩子则原地热更新（不断开既有连接或定时器），否则先卸载再挂载重建实例。管理页「重启」也重建实例；更新仓库代码请使用「更新」，它会安装新的私有代码快照。后端插件作者应在卸载钩子中释放所有副作用。服务端入口在受信任的 Node 进程中执行，安装仓库后端代码即授予其与服务端进程相同的能力。

## 2. 清单（Manifest）

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 小写字母、数字与 `._-`，1–128 字符，全局唯一 |
| `name` | 是 | 展示名称 |
| `version` | 是 | 非空无空白版本字符串（1–64 字符） |
| `identifiers` | 否 | 声明占用的**区域标识**数组；省略时默认为空数组 `[]`；`data.nav` 不可写入此处 |
| `permissions` | 否 | 声明挂载的**权限**数组，如 `data.nav`、`data.settings`、`data.storage`、`style.settings`（均为权限，不参与区域冲突检测） |
| `prerequisites` | 否 | 前置插件列表，见下例。仅用于提醒，不改变安装或加载顺序。 |
| `actions` | 否 | 声明式自定义动作按钮列表（可出现在插件管理行、设置页头尾或系统层工具栏） |
| `settings` | 否 | 设置契约：声明后系统层设置页按契约渲染图形化表单（推荐的设置接入方式） |
| `workArea` | 否 | 默认工作区域建议，见下 |
| `dynamicWorkArea` | 否 | 为 `true` 时核心不做静态区域冲突检测，仅做视口校验与节流 |
| `description` / `author` / `icon` / `website` | 否 | 展示信息 |

`workArea` 仅作建议，核心据此设置容器初始位置，插件仍可自行布局：

```ts
workArea: {
  anchor: 'top-right',   // fullscreen | top-left | top-center | top-right | left-center | center | right-center | bottom-left | bottom-center | bottom-right
  width: '320px',        // CSS 长度：px / % / rem / em / vh / vw / clamp(...) 等
  height: '180px',
  offsetX: '24px',       // 相对锚点的偏移
  offsetY: '24px',
}
```

清单中的 `name`、`version`、`description`、`author`、`website` 是最低优先级的展示信息来源。从仓库安装时，仓库索引项与入口同目录的 `plugin.json` 可补充展示信息，合并规则见 [`plugin-repository.md`](./plugin-repository.md#3-展示信息)。

### 前置插件

在插件 `manifest` 中用 `prerequisites` 声明前置：

```ts
prerequisites: [
  { id: 'ext-calendar', name: '日历', url: 'https://example.com/calendar' },
]
```

每项必须提供其他插件的 `id`；`name` 和指向插件主页、仓库或安装说明的绝对 HTTP(S) `url` 均可省略。列表不设数量上限，相同 ID 取首项。

要在拉取仓库时显示前置，请将同样的字段写在入口同目录的 `plugin.json` 或仓库索引项中。按索引项、信息文件、模块 `manifest` 的顺序取首个有效声明，整表替换；省略表示沿用，`[]` 表示没有前置。仓库预览不执行插件脚本；仅在模块中声明的前置会显示在已安装插件条目中。

安装成功后，设置页在非阻塞弹窗中列出本次所装插件的前置、当前状态及可点击的获取链接。批量安装合并提示；未声明前置时不弹窗。关闭提示不改变安装结果，启用或更新不重复弹窗。系统忽略无效的前置项或链接，不自动安装、启用前置插件或调整加载顺序。

## 3. 生命周期

| 钩子 | 时机 | 约定 |
| --- | --- | --- |
| `mount(container, ctx)` | 插件装载（可选） | `container` 是核心分配的独立挂载容器，插件只可操作其子树；仅提供 `onAction` 或仅声明设置/动作的插件可省略 `mount` |
| `update(ctx)` | 配置变更、排序调整、共享数据更新 | 必须幂等，不得重建根 DOM |
| `onAction(invocation, ctx)` | 用户触发自定义动作按钮 | 响应设置页、插件管理行或系统层工具栏触发的动作，可返回提示或 `patch` 回填表单 |
| `unmount()` | 禁用、卸载、重载、关闭页面 | 必须清理事件监听、定时器、网络请求与副作用 |

`mount` 与 `update` 抛出的异常会被核心捕获，插件降级为错误占位卡片（含禁用/卸载入口）；`unmount` 抛出的异常只记录日志。

## 4. 隔离与样式

- 核心为每个插件分配独立 Shadow Root，插件样式不会外泄，外部样式也不会影响插件。
- `container` 位于 Shadow Root 内。插件应通过 `container.getRootNode()` 拿到 ShadowRoot 后自行注入 `<style>`：

```ts
const root = container.getRootNode() as ShadowRoot;
const style = document.createElement('style');
style.textContent = `.card { … }`;
root.appendChild(style);
```

- 插件卸载时核心会移除整个 Shadow 容器，无需手动清理注入的同类节点。

## 5. 指针穿透

核心的插件层默认 `pointer-events: none`，只有插件主动声明为可交互的元素才接收指针事件：

- 插件的可交互元素必须设置 `pointer-events: auto`。
- 非交互容器不得设置 `pointer-events: auto`，否则会无意间阻断下层插件的点击。
- 铺满视口的插件（如主页基础插件）必须保证留白区域穿透，使下层插件仍可点击。

## 6. 受控上下文 `ctx`

```ts
interface PluginContext {
  pluginId: string;
  manifest: PluginManifest;
  order: number;                       // 列表序号，越小越靠前
  config: Readonly<PluginConfig>;      // 插件私有配置的只读快照
  setConfig(patch): Promise<void>;     // 合并写入并持久化，随后触发 update
  data: { nav: NavDataAccess; settings: SettingsDataAccess; storage: PluginStorageAccess };
  bus: EventBus;
  actions: PluginActionsAccess;        // 动态注册/更新/移除自定义动作按钮
  reportWorkArea(rect | null): void;
  theme: { get(); onChange(cb) };
  openSettings(panel?, options?): void; // 支持 { pluginId } 直达指定插件设置分栏
  closeSettings(): void;
  toast(message, tone?): void;         // tone: 'info' | 'success' | 'warn' | 'error'
  onCleanup(fn): void;                 // 卸载时由核心统一执行
  fail(error): void;                   // 主动上报致命错误，降级为错误卡片
  log(...args): void;
}
```

### 6.1 私有配置

`ctx.config` 是该插件自己的键值映射，存放在设置数据的 `pluginSettings[插件 ID].data`，由服务端按插件 ID 隔离。
`ctx.setConfig(patch)` 为浅合并；写入后核心触发该插件 `update(ctx)`。当该插件设置项被用户关闭或插件被禁用时，`ctx.config` 视为空映射（设置不生效）。

### 6.2 权限挂载 `data.nav`

`data.nav` 不是区域标识，而是导航数据读写**权限**：任意已启用且在清单 `permissions` 中声明 `data.nav` 的插件（含服务端后端插件 `ctx.nav`）均可协作读写导航数据；服务端通过 `baseNav` 乐观锁防止并发覆盖。

```ts
interface NavDataAccess {
  read(): NavData;                                                               // 始终可读
  write(next: NavData): Promise<NavWriteResult>;                                 // 声明 data.nav 即可写
  update(updater: (current: NavData) => NavData | null | undefined): Promise<NavWriteResult>; // 原子更新，409 自动重试
  canWrite(): boolean;
  onChange(listener: () => void): () => void;
}
```

- 所有**启用且声明 `data.nav`** 的插件均可写入，不再由单一插件独占锁死；未声明该权限的插件调用 `write`/`update` 返回 `{ ok: false, reason: 'no-permission' }`。
- 多插件协作时推荐使用 `update(fn)`：在最新快照上增量修改，遇并发冲突自动重试。
- 写入前核心以 `validateNavData` 校验；非法数据返回 `{ ok: false, reason: 'invalid-data' }`。
- 写入成功后，宿主通知所有订阅者。
- 后端插件同样可在 `server.mount(ctx)` 中使用 `ctx.nav.read()` / `ctx.nav.write()` / `ctx.nav.update()`（写入同样要求声明 `data.nav` 权限）。

导航数据结构、多环境回退与图标规则见 [`architecture.md`](./architecture.md#6-导航数据)。

### 6.3 权限挂载 `style.settings`

`style.settings` 是设置页**样式令牌**权限：插件在清单 `permissions` 中声明后，可通过 `ctx.style` 覆盖设置页外壳的外观变量。它只影响设置页外壳的视觉，不改变其结构与内容。

```ts
interface StyleAccess {
  setSettingsTokens(tokens: Record<string, string>): SettingsStyleResult; // 仅写权持有者可用
  clearSettingsTokens(): void;
  canWrite(): boolean;
  getWriteLockHolder(): string | null;
}
```

- 所有**启用且声明 `style.settings`** 的插件均可写入 `--sp-settings-*` 样式令牌，按列表顺序叠加生效（靠后者覆盖同名变量）；未声明该权限返回 `{ ok: false, reason: 'no-permission' }`。
- 常用令牌见 `SETTINGS_TOKENS`（如 `--sp-settings-surface`、`--sp-settings-radius`、`--sp-settings-shadow`），同时也允许任意合法的 `--sp-settings-*` 自定义属性名。
- 令牌以内联 CSS 自定义属性写入设置页外壳根节点，默认回退到主题变量；插件卸载或禁用时自动清除其写入的令牌，恢复主题默认外观。
- 令牌值校验仅拦截破坏声明结构的字符（如 `;`、`{`、`}`、`@import`、`expression()` 与控制字符）。
- 与 `data.nav` 不同，`style.settings` 不涉及数据持久化，仅运行时生效。

### 6.4 设置契约 `manifest.settings`

插件在清单 `settings` 中声明设置契约后，系统层「插件设置」页会按契约渲染图形化表单，无需插件自建设置界面。字段值由核心按点路径读写到 `pluginSettings[id].data`。

```ts
settings: {
  version: 1,
  sections: [
    {
      id: 'appearance',
      title: '背景外观',
      description: '可选说明',
      fields: [
        { key: 'background.type', type: 'select', label: '背景类型',
          options: [{ value: 'theme', label: '跟随主题' }, { value: 'gradient', label: '渐变' }],
          default: 'theme' },
        { key: 'background.blur', type: 'number', label: '模糊', min: 0, max: 40, step: 1, default: 12 },
        { key: 'background.overlay', type: 'range', label: '遮罩', min: 0, max: 1, step: 0.05, default: 0.35 },
        { key: 'background.imageUrl', type: 'text', label: '图片地址', maxLength: 2048 },
        { key: 'background.imageFile', type: 'file', label: '上传背景图片', accept: 'image/*' },
        { key: 'background.enabled', type: 'boolean', label: '启用', default: true },
        { key: 'background.color', type: 'color', label: '颜色', default: '#0f172a' },
      ],
    },
  ],
}
```

字段类型：`text`、`password`、`textarea`、`number`、`range`、`boolean`、`select`、`color`、`file`、`list`、`action`、`info`。

- `key` 支持点路径（如 `background.blur`），核心据此写入嵌套配置。
- `layout` 可选 `'horizontal'`（左右排布）或 `'vertical'`（上下排布），支持在 `settings`、`sections[*]`、`fields[*]` 三个层级声明，按「字段 > 分组 > 整体设置」覆盖生效；省略时 `list` 字段及其子字段默认 `'vertical'`，其余字段默认 `'horizontal'`（窄屏下统一折叠为单列上下排布）。
- `visibleWhen` 支持在分组与字段上声明条件显隐（单条规则或规则数组 AND 求值，支持 `equals`、`notEquals`、`in`、`truthy`），随表单输入实时联动。
- `action` 字段在表单行内渲染自定义动作按钮（可通过 `buttonLabel`、`actionId`、`tone`、`icon`、`confirm`、`busyLabel`、`backendRoute`、`openUrl`、`openSettings`、`closeSettingsAfter` 配置），点击时附带当前未保存表单草稿 `draft`；`info` 字段用于渲染只读提示说明。两者均为非数据字段，不写入配置。
- `secret: true` 可用于任意字段（含 `list` 子字段）：字段仍在同一张设置表单中渲染（`text`/`password` 类型自动以密码框呈现），保存时由核心自动拆分到服务端私有存储 `data/plugin-secrets/<id>.json`，不进入 `/api/bootstrap`、`/api/state` 或配置导出；后端 `ctx.config` 会自动拿到合并后的完整配置。
- `select` 必须提供 `options` 或 `optionsSource`（允许 `value` 为空字符串 `""`）；`range` 必须提供 `min` 与 `max`；`number`/`range` 可选 `min`/`max`/`step`。

### 6.4.2 自定义动作按钮

插件可在清单 `actions`、设置契约 `settings.actions` / `sections[*].actions`、表单 `action` 字段中静态声明动作按钮，也可在运行时通过 `ctx.actions.register/set/remove/clear` 动态注册带 `onClick` 回调与动态状态（`disabled` / `active` / `badge`）的按钮。

- **展示位置（`placements`）**：
  - `plugins-row`（`manifest.actions` 默认）：系统层「插件管理」该插件行内操作区；
  - `settings-header`：系统层「插件设置」该插件分栏顶部开关旁；
  - `settings-footer`（`settings.actions` / `sections[*].actions` 默认）：系统层「插件设置」分组末尾或表单底部操作栏；
  - `toolbar`：主页右上角系统层快捷工具栏（由系统层统一从右向左排布；`--sp-system-fab-width` 仅为系统层公开的可选只读横向避让宽度，供需要紧邻右上角系统工具栏排布的元素防遮挡，不约束任何插件按钮的尺寸或自由放置）。
- **执行调度优先级**：
  1. 若前端运行时通过 `ctx.actions.register` 注册了同 `id` 的 `onClick` 回调，优先就地执行；
  2. 若动作声明了 `openUrl`（`http(s):`）或 `openSettings`，直接打开目标页面或设置面板；
  3. 若动作声明了 `backendRoute`（与可选 `method`），直接请求 `/api/plugins/<id>/backend/<route>`（非 GET/HEAD 请求以 JSON 发送 `invocation`）；
  4. 否则依次调度前端模块的 `onAction(invocation, ctx)`，或服务端 `POST /api/plugins/<id>/action`（命中 `ctx.action(id, handler)` 或 `server.onAction(invocation, ctx)`）。
- 动作可返回字符串或 `{ ok?, message?, tone?, patch?, refresh?, closeSettings? }`：表单内触发时返回 `patch` 可直接回填表单控件（适用于「测试连接」「自动探测」「一键填充」等场景）。
- `default` 类型必须与字段类型一致，缺失时按类型给出空值。
- `file` 类型渲染文件选择控件，可选 `accept` 提示与 `multiple` 多选。字段值为 `{ name, type, size, dataUrl }`，多选为数组；文件内容以 base64 `data:` URL 保存为普通设置数据，随设置包一并导出与导入，不设体积配额。
- 所有插件（内置与第三方）上传的图片文件均统一托管为服务端独立资产文件：运行时自动替换为 `{ name, type, size, assetUrl }`（可通过 `@shared` 的 `settingsFileSrc(file)` 统一取展示地址，同时兼容旧 `dataUrl`）；导出设置包或全量配置包时自动还原为内联 base64 `dataUrl`。非图片文件继续保留内联 `dataUrl`。
- 核心只校验文件值的结构，不解析、不执行文件内容；如何呈现与使用由插件自行决定，不得把未经处理的文件内容当作 HTML 或脚本注入页面。
- 未声明设置契约的已安装插件，若声明了 `data.settings` 权限或已有设置数据，设置页保留生效开关，不提供编辑表单；否则不显示该插件。
- 设置数据仍通过 `data.settings` 权限由插件读写（见下节）。
- 设置契约是**推荐**的设置接入方式：表单由系统层统一渲染，外观与其他分栏一致，数据由核心持久化。

### 6.4.1 插件自有设置页

插件可以完全自定义设置页，作为插件自身内容实现。核心不声明、不托管，也不限制其形态、布局与出现位置：全屏浮层、工作区域内的页面、弹层等均可，出现在任意插件可见区域亦可。

- **推荐优先使用设置契约**（见上节）。仅在契约无法表达时再自行实现设置页，以便与其他插件保持一致的设置体验。
- 自有设置页运行在插件自己的 Shadow Root 内，遵循第 4 节的样式隔离与第 5 节的指针穿透规则。它属于插件内容，不进入系统层，也不参与系统层设置面板的分栏。
- 自有设置页不得修改、覆盖或拦截系统层设置入口与设置面板。系统层固定位于全部插件之上，设置页始终最前；插件内容无法越过该边界。
- 自有设置页的数据归插件自身：核心不自动保存。插件可按需选择：仅在当前浏览器保存时用 `localStorage`；需要跨浏览器保存时声明 `data.storage` 权限，通过 `ctx.data.storage` 读写服务端私有数据（见 6.6 节）。两条路径都不写入 `data.settings`、不随设置包导出。
- 若插件同时声明设置契约或 `data.settings` 权限，契约数据与自有页面数据分开管理：前者按第 6.4、6.5 节持久化，后者不进入核心设置数据。
- 自有设置页的入口由插件自身界面提供；系统层设置页不会自动为其生成入口。

### 6.5 权限挂载 `data.settings`

`data.settings` 是设置数据权限：插件在清单 `permissions` 中声明后，可通过 `ctx.data.settings` 读取设置数据并写入**自身命名空间**的设置项。排序（`pluginOrder`）与密码不属于插件可写范围。

```ts
interface SettingsDataAccess {
  read(): SettingsDataSnapshot;                 // 只读快照，不含密码
  getOwn(): { enabled: boolean; data: PluginConfig };
  writeOwn(patch: PluginConfig): Promise<SettingsWriteResult>; // 仅自身 data
  isEffective(): boolean;                       // 用户启用 && 插件存在 && 插件启用
  onChange(listener: () => void): () => void;
}
```

- 每个插件设置项为 `{ enabled, data }`；`enabled` 由用户在设置页控制，为假或插件不存在/被禁用时该设置不生效。
- 插件只能写 `pluginSettings[自身 id].data`；无法修改排序、密码或其他插件设置。
- 关联插件不存在的设置项作为孤立项保留，供设置页提示并手动删除。

### 6.6 权限挂载 `data.storage`

`data.storage` 是插件私有数据权限：声明后可通过 `ctx.data.storage` 读写该插件在服务端的私有持久数据，用于跨浏览器保存。它与 `data.settings` 相互独立：不写入设置数据、不随设置包导出，也不参与设置页渲染。

```ts
interface PluginStorageAccess {
  read(): Promise<PluginStorageReadResult>;                     // 未保存过时返回空映射
  write(data: PluginConfig): Promise<PluginStorageWriteResult>; // 整体写入
}
```

- 数据按插件 ID 隔离，保存于服务端数据目录的 `plugin-storage/<插件 ID>.json`，经 `GET` / `PUT /api/plugins/<插件 ID>/storage` 读写；核心不解释字段含义。
- 整体读写：每次 `write` 覆盖整份文档，多端并发写入以最后一次为准；需要合并语义的插件应先读取、合并后再写入。
- 不设单插件体积配额：写入体积由服务端内存与磁盘能力决定，插件应自行控制数据规模；数据随数据目录整体备份，过大时备份与迁移成本由部署方承担。图片等二进制内容可存为 data URL，超大内容建议使用外链。
- 数据不进入 `data.settings`、设置包与导航包；随服务端数据目录整体备份。
- 卸载插件或恢复默认配置时删除该插件的私有数据。

### 6.7 事件总线

`ctx.bus.on(event, listener)` 与 `ctx.bus.emit(event, payload)` 是跨插件唯一的数据流转通道；插件卸载时核心自动清理其订阅。事件名建议以插件名或语义前缀命名（如 `weather:refresh`）。

### 6.8 动态工作区域

布局随内容变化的插件应调用 `ctx.reportWorkArea(rect)` 上报当前实际区域。核心做视口范围校验与节流（约 200ms），该信息只用于展示与调试，不参与静态冲突检测。

## 7. 列表顺序与基础层

- 插件按有序列表叠放，序号越大层级越高；排序由用户在系统层调整。
- 内置背景、搜索、导航和登录页（`builtin-login`）是四个基础插件，按此顺序固定在列表底部。
- 基础层插件不可排序、不可卸载；平时可自由启用或禁用（方便用第三方插件完全替代），但安全模式（`?safe=1`）会无视禁用状态强制仅加载基础层插件用于抢救，且在无任何已启用登录插件时自动回退内置登录页。
- 扩展插件安装后追加到列表末尾（最高层），只能叠放在基础层之上覆盖；扩展插件之间可自由排序。
- 插件代码不感知自身所处层级，也不需要处理排序逻辑。
- 窄屏（宽度不超过 760px）或主指针为粗指针的设备上，插件显示带有 `aria-modal="true"` 的 `role="dialog"` 或 `role="alertdialog"` 模态框时，宿主暂时隐藏右上角设置入口和快捷工具栏。最后一个模态框关闭后自动恢复。插件无需为模态框预留工具栏宽度。

## 8. 标识与冲突

- **区域基础标识**为 `background`、`search`、`nav` 和 `login`。`data.nav`、`data.settings`、`data.storage`、`style.settings` 属于权限，不是区域标识。
- 声明 `login` 的插件按普通模块安装与排序，仅在需要登录时挂载优先级最高的已启用项；安全模式只使用基础插件。登录表单通过 `ctx.bus.emit('auth:login', { password, respond })` 提交；宿主调用 `respond({ ok, error? })` 报告结果。该事件不广播。仅安装可信的登录插件。
- **自由标识**由插件自行声明，核心不解释含义，仅做字符串相等比对。
- 两个及以上**启用中**的插件声明同一标识即构成冲突。核心只在系统层展示提示，不阻止加载、不调整顺序。
- `data.nav` 与 `style.settings` 的冲突提示会同时标明当前写权归属。

## 9. 错误与容错

- `mount` / `update` 失败、模块加载失败或 `ctx.fail` 调用后，插件进入降级状态，显示错误占位卡片。
- 插件缺失（外部来源不可达）时，列表保留占位并标记异常，不影响其他插件。
- 图标加载失败必须降级为文字占位，不得破图或抛错。

## 10. 构建约定

- 源码目录：统一入口 `plugins/<id>/src/index.ts`；内置插件为 `plugins/builtin-background`、`plugins/builtin-search`、`plugins/builtin-nav`、`plugins/builtin-login`。
- 构建：`npm run build:plugins`（或 `node scripts/build-plugins.mjs [--watch] [--source <dir>] [--out <dir>]`）。默认将浏览器产物写入 `web/public/plugins/<id>.js`，服务端产物写入 `dist/backend-plugins/<id>.mjs`；指定 `--out <dir>` 时统一输出到 `<dir>/<id>/client.js` 与 `<dir>/<id>/server.mjs`，可直接配合仓库索引 `"dir"` 分发。
- 构建期会自动对 `src/index.ts` 做 AST 级双端拆分与死代码/未使用导入消除；共享代码可放在同目录模块或从 `@shared` 导入（构建时打包）。
- 插件不得读写 `localStorage` 以外的浏览器持久层；需要核心持久化的配置走 `ctx.setConfig` 或 `data.settings`，导航数据走 `ctx.data.nav`。自有设置页等其他数据按需存放：仅当前浏览器使用 `localStorage`（键名以插件 ID 为前缀）；需要跨浏览器时声明 `data.storage`，通过 `ctx.data.storage` 存于服务端，不写入核心设置数据。

## 11. 仓库分发

插件可通过 git 仓库分发。仓库根目录须提供 `startpage-plugins.json`，声明插件 `id` 与入口相对路径；入口必须为单文件自包含 ES 模块，其清单 `id` 必须与索引项一致。可选在入口同目录提供 `plugin.json` 补充展示信息。

仓库布局、索引契约、安装与更新规则见 [`plugin-repository.md`](./plugin-repository.md)。
