/**
 * 系统层界面契约：核心运行时通过此接口挂载设置界面。
 * 系统层独立于插件列表，固定在最上层，不声明任何插件标识。
 */
import type { StartpageHost } from './host';
import type { OpenSettingsOptions, SettingsPanelId } from './types';

export interface SystemLayerDeps {
  host: StartpageHost;
}

export interface SystemLayerHandle {
  open(panel?: SettingsPanelId, options?: OpenSettingsOptions): void;
  close(): void;
  destroy(): void;
}

export interface SystemLayerUi {
  /** 挂载常驻系统层（设置入口与设置面板）。 */
  mountSystemLayer(deps: SystemLayerDeps): SystemLayerHandle;
}
