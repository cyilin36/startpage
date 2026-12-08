/**
 * 系统层内部上下文：面板只能通过它访问宿主门面与公共交互设施。
 */
import type { HostState, OpenSettingsOptions, StartpageHost } from '@shared';

export type Tone = 'info' | 'success' | 'error' | 'warn';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export interface UiContext {
  host: StartpageHost;
  /** 弹出确认对话框；确认返回 true，取消或关闭返回 false。 */
  confirm(options: ConfirmOptions): Promise<boolean>;
  /** 轻提示，仅在系统层内展示。 */
  toast(message: string, tone?: Tone): void;
  /** 要求宿主重新读取状态并刷新当前面板。 */
  refresh(): void;
  /** 请求关闭设置面板。 */
  close(): void;
  /** 将设置弹窗内容区滚动位置重置回顶部。 */
  resetScroll?(): void;
}

export interface Panel {
  readonly element: HTMLElement;
  /** 面板首次创建或再次显示时调用；可在此触发异步数据加载。 */
  activate?(state: HostState, options?: OpenSettingsOptions): void;
  /** 离开当前面板或关闭设置时释放仅在界面打开期间有效的状态。 */
  deactivate?(): void;
  /** 宿主状态变更或需要刷新时调用。 */
  refresh(state: HostState): void;
  destroy?(): void;
}

export type PanelFactory = (ctx: UiContext) => Panel;
