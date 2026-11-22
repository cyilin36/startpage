/**
 * 系统层界面入口。
 *
 * 核心运行时动态 import 本模块，并按 `shared/src/system-layer.ts` 契约使用：
 * - `mountSystemLayer(deps)` 挂载常驻设置入口与设置面板；
 * - `mountLoginScreen(deps, onAuthenticated)` 在需要鉴权时挂载登录界面。
 */
export { mountSystemLayer } from './system-layer';
export { mountLoginScreen } from './login';
export type { SystemLayerDeps, SystemLayerHandle, SystemLayerUi } from '@shared';
