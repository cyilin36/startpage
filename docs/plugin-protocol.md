# 插件协议

本文件是插件的唯一实现规范。核心运行时、插件作者、系统层界面均以此为准。

## 1. 形态与装载

插件为**单文件自包含 ES 模块**。构建产物位于 `/plugins/<id>.js`，不依赖相对路径的二次加载。

模块必须默认导出一个对象：

```ts
import type { PluginModule } from '@shared';

const plugin: PluginModule = {
  manifest: {
    id: 'my-plugin',
    name: '示例插件',
    version: '1.0.0',
    identifiers: ['my.area'],
  },
  mount(container, ctx) {
    …
  },
  update(ctx) {
    …
  },
  unmount() {
    …
  },
};

export default plugin;
```

核心装载流程：`fetch(entry)` 取回源码 → 生成同源 Blob URL → `import()` → 校验默认导出的 `manifest`。
因此插件源码中不得再次引用相对路径模块（构建时已打包）；远程依赖只能通过 `fetch` 自行获取。

## 2. 清单（Manifest）

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `id` | 是 | 小写 kebab-case，全局唯一，1–64 字符 |
| `name` | 是 | 展示名称 |
| `version` | 是 | 语义化版本 |
| `identifiers` | 是 | 声明占用的**区域标识**数组（区域基础标识与自由标识）；`data.nav` 不可写入此处 |
| `permissions` | 否 | 声明挂载的**权限**数组，如 `data.nav`、`data.settings`、`style.settings`（均为权限，不参与区域冲突检测） |
| `settings` | 否 | 设置契约：声明后系统层设置页按契约渲染图形化表单 |
| `workArea` | 否 | 默认工作区域建议，见下 |
| `dynamicWorkArea` | 否 | 为 `true` 时核心不做静态区域冲突检测，仅做视口校验与节流 |
| `description` / `author` / `icon` / `website` | 否 | 展示信息 |

`workArea` 仅作建议，核心据此设置容器初始位置，插件仍可自行布局：

```ts
workArea: {
  anchor: 'top-right',   // fullscreen | top-left | top-right | bottom-left | bottom-right | center
  width: '320px',        // CSS 长度：px / % / rem / em / vh / vw / auto
  height: '180px',
  offsetX: '24px',       // 相对锚点的偏移
  offsetY: '24px',
}
```

清单中的 `name`、`version`、`description`、`author`、`website` 是最低优先级的展示信息来源。从仓库安装时，仓库索引项与入口同目录的 `plugin.json` 可补充展示信息，合并规则见 [`plugin-repository.md`](./plugin-repository.md#3-展示信息)。

## 3. 生命周期

| 钩子 | 时机 | 约定 |
| --- | --- | --- |
| `mount(container, ctx)` | 插件装载 | `container` 是核心分配的独立挂载容器，插件只可操作其子树 |
| `update(ctx)` | 配置变更、排序调整、共享数据更新 | 必须幂等，不得重建根 DOM |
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
- 铺满视口的插件（如三个基础层插件）必须保证留白区域穿透，使下层插件仍可点击。

## 6. 受控上下文 `ctx`

```ts
interface PluginContext {
  pluginId: string;
  manifest: PluginManifest;
  order: number;                       // 列表序号，越小越靠前
  config: Readonly<PluginConfig>;      // 插件私有配置的只读快照
  setConfig(patch): Promise<void>;     // 合并写入并持久化，随后触发 update
  data: { nav: NavDataAccess };
  bus: EventBus;
  reportWorkArea(rect | null): void;
  theme: { get(); onChange(cb) };
  openSettings(panel?): void;
  toast(message, tone?): void;
  onCleanup(fn): void;                 // 卸载时由核心统一执行
  fail(error): void;                   // 主动上报致命错误，降级为错误卡片
  log(...args): void;
}
```

### 6.1 私有配置

`ctx.config` 是该插件自己的键值映射，存放在设置数据的 `pluginSettings[插件 ID].data`，由服务端按插件 ID 隔离。
`ctx.setConfig(patch)` 为浅合并；写入后核心触发该插件 `update(ctx)`。当该插件设置项被用户关闭或插件被禁用时，`ctx.config` 视为空映射（设置不生效）。

### 6.2 权限挂载 `data.nav`

`data.nav` 不是区域标识，而是导航数据读写**权限**：插件在清单 `permissions` 中声明后即可通过 `ctx.data.nav` 读取数据并申请写入；写权由启用且挂载该权限的插件中最后加载者独占。

```ts
interface NavDataAccess {
  read(): NavData;                                  // 始终可读
  write(next: NavData): Promise<NavWriteResult>;    // 仅写权持有者可用
  canWrite(): boolean;
  getWriteLockHolder(): string | null;
  onChange(listener: () => void): () => void;
}
```

- 在**启用且声明 `data.nav`** 的插件中，只有列表顺序最靠后（最后加载）的一个持有写入权。
- 其余声明插件自动降级为只读，`write` 返回 `{ ok: false, reason: 'no-write-lock' }`。
- 写入前核心以 `validateNavData` 校验；非法数据返回 `{ ok: false, reason: 'invalid-data' }`。
- 写入成功后服务端自动保留导航历史快照，并通知所有订阅者。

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

- 写权由**启用且声明 `style.settings`** 的插件中列表顺序最靠后者独占；其余返回 `{ ok: false, reason: 'no-write-lock' }`。
- 令牌是一份受控白名单（见 `SETTINGS_TOKENS`），如 `--sp-settings-surface`、`--sp-settings-radius`、`--sp-settings-shadow`；未列出的变量一律拒绝，返回 `{ ok: false, reason: 'invalid-token' }`。
- 令牌以内联 CSS 自定义属性写入设置页外壳根节点，默认回退到主题变量；插件卸载或写权转移时自动清除，恢复主题默认外观。
- 令牌值按字符串校验，禁止 `url()`、`@import`、`expression()` 与控制字符等，避免任意 CSS 注入。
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
        { key: 'background.enabled', type: 'boolean', label: '启用', default: true },
        { key: 'background.color', type: 'color', label: '颜色', default: '#0f172a' },
      ],
    },
  ],
}
```

字段类型：`text`、`textarea`、`number`、`range`、`boolean`、`select`、`color`。

- `key` 支持点路径（如 `background.blur`），核心据此写入嵌套配置。
- `select` 必须提供 `options`；`range` 必须提供 `min` 与 `max`；`number`/`range` 可选 `min`/`max`/`step`。
- `default` 类型必须与字段类型一致，缺失时按类型给出空值。
- 未声明设置契约的插件在设置页显示说明，不提供编辑入口。
- 设置数据仍通过 `data.settings` 权限由插件读写（见下节）。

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

### 6.6 事件总线

`ctx.bus.on(event, listener)` 与 `ctx.bus.emit(event, payload)` 是跨插件唯一的数据流转通道；插件卸载时核心自动清理其订阅。事件名建议以插件名或语义前缀命名（如 `weather:refresh`）。

### 6.7 动态工作区域

布局随内容变化的插件应调用 `ctx.reportWorkArea(rect)` 上报当前实际区域。核心做视口范围校验与节流（约 200ms），该信息只用于展示与调试，不参与静态冲突检测。

## 7. 列表顺序与基础层

- 插件按有序列表叠放，序号越大层级越高；排序由用户在系统层调整。
- 内置背景（`builtin-background`）、搜索（`builtin-search`）、导航（`builtin-nav`）三个插件是兜底基础界面：始终启用、固定顺序（背景→搜索→导航）位于列表最底层。
- 基础层插件不可禁用、不可排序、不可卸载；服务端在持久化时强制该不变式。
- 扩展插件安装后追加到列表末尾（最高层），只能叠放在基础层之上覆盖；扩展插件之间可自由排序。
- 插件代码不感知自身所处层级，也不需要处理排序逻辑。

## 8. 标识与冲突

- **区域基础标识**由核心固定：`background`、`search`、`nav`，不可修改、不可重定义。`data.nav`、`data.settings`、`style.settings` 属于权限，不是区域标识。
- **自由标识**由插件自行声明，核心不解释含义，仅做字符串相等比对。
- 两个及以上**启用中**的插件声明同一标识即构成冲突。核心只在系统层展示提示，不阻止加载、不调整顺序。
- `data.nav` 与 `style.settings` 的冲突提示会同时标明当前写权归属。

## 9. 错误与容错

- `mount` / `update` 失败、模块加载失败或 `ctx.fail` 调用后，插件进入降级状态，显示错误占位卡片。
- 插件缺失（外部来源不可达）时，列表保留占位并标记异常，不影响其他插件。
- 图标加载失败必须降级为文字占位，不得破图或抛错。

## 10. 构建约定

- 源码目录：`plugins/<id>/src/index.ts`；内置插件为 `plugins/builtin-background`、`plugins/builtin-search`、`plugins/builtin-nav`。
- 构建：`pnpm build:plugins`，产物写入 `web/public/plugins/<id>.js`。
- 只允许从 `@shared` 导入类型与工具函数（构建时打包）。
- 插件不得读写 `localStorage` 以外的浏览器持久层；需要持久化的配置一律走 `ctx.setConfig`，导航数据走 `ctx.data.nav`。

## 11. 仓库分发

插件可通过 git 仓库分发。仓库根目录须提供 `startpage-plugins.json`，声明插件 `id` 与入口相对路径；入口必须为单文件自包含 ES 模块，其清单 `id` 必须与索引项一致。可选在入口同目录提供 `plugin.json` 补充展示信息。

仓库布局、索引契约、安装与更新规则见 [`plugin-repository.md`](./plugin-repository.md)。
