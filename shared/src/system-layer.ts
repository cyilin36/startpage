/**
 * 系统层界面契约：核心运行时只依赖本接口挂载系统层与登录界面。
 * 系统层独立于插件列表，固定在最上层，不声明任何插件标识。
 */
import type { StartpageHost } from './host';
import type { SettingsPanelId } from './types';

export interface SystemLayerDeps {
  host: StartpageHost;
}

export interface SystemLayerHandle {
  open(panel?: SettingsPanelId): void;
  close(): void;
  destroy(): void;
}

export interface SystemLayerUi {
  /** 挂载常驻系统层（设置入口与设置面板）。 */
  mountSystemLayer(deps: SystemLayerDeps): SystemLayerHandle;
  /** 挂载登录界面；鉴权通过后调用 onAuthenticated。返回销毁函数。 */
  mountLoginScreen(deps: SystemLayerDeps, onAuthenticated: () => void): () => void;
}
