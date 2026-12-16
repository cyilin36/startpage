import { SYSTEM_LAYER_Z_INDEX } from '@shared';

// 每个插件自行排列内部弹窗。宿主只按打开顺序排列插件层和系统设置层。
const openLayers = new Set<HTMLElement>();

export function setModalOpen(layer: HTMLElement, open: boolean): void {
  if (openLayers.has(layer) === open) return;
  if (open) {
    openLayers.add(layer);
  } else {
    openLayers.delete(layer);
    layer.style.removeProperty('--sp-modal-z');
    layer.inert = false;
  }
  layer.toggleAttribute('data-sp-modal-open', open);
  [...openLayers].reverse().forEach((owner, depth) => {
    owner.style.setProperty('--sp-modal-z', String(SYSTEM_LAYER_Z_INDEX + 1 - depth));
    owner.inert = depth > 0;
  });
}
