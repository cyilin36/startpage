import { CARD_HIGHLIGHT_TRANSITION, SEARCH_LAYOUT } from '../../_shared/nav-search';

export const NAV_STYLES = `
${SEARCH_LAYOUT}
.nav { position:absolute; inset:0; pointer-events:none; color:var(--sp-fg,#1f2328); font-family:var(--sp-font,system-ui,sans-serif); }
.nav [hidden] { display:none !important; }
.nav button, .nav summary { cursor:pointer; font:inherit; color:inherit; }
.nav button:focus-visible, .nav summary:focus-visible { outline:2px solid var(--sp-accent,#3370ff); outline-offset:2px; }
.nav-scroll {
  position:absolute; inset:calc(var(--search-card-top) + var(--search-card-height) + 16px) 0 0;
  overflow-y:auto; pointer-events:auto; touch-action:pan-y pinch-zoom; scrollbar-width:none;
}
.nav-scroll::-webkit-scrollbar { display:none; }
.nav-main { box-sizing:border-box; width:min(100%,1120px); margin:auto; padding:4px clamp(16px,4vw,40px) 100px; display:grid; justify-items:stretch; gap:16px; }
.readonly-banner { justify-self:center; max-width:100%; margin:0; font-size:13px; background:var(--sp-card-bg,#fff); padding:8px 12px; border-radius:8px; }
.nav-groups { min-width:0; display:grid; gap:24px; pointer-events:auto; }
.nav-group { position:relative; min-width:0; }
.group-header,.group-tools { display:flex; align-items:center; gap:8px; }
.group-header { min-height:34px; margin-bottom:8px; }
.group-title { min-width:0; margin:0; color:var(--group-title-color); font-size:18px; font-weight:600; line-height:1.3; overflow-wrap:anywhere; text-align:start; }
.group-tools { margin-inline-start:auto; flex:none; }
.nav .group-action,.nav .edit-toggle,.nav .group-drag,.nav .site-drag,.nav .add-group {
  box-sizing:border-box; display:inline-flex; justify-content:center; align-items:center; gap:6px; pointer-events:auto; min-height:32px; padding:4px 8px;
  border:1px solid #ffffff55; border-radius:8px; background:var(--sp-settings-fab-bg,#19171d75); color:var(--sp-settings-fab-fg,#fff); font-size:13px;
}
.nav .group-drag,.nav .site-drag { touch-action:none; user-select:none; -webkit-user-select:none; cursor:grab; }
.nav.is-filtering .group-drag,.nav.is-filtering .site-drag { display:none; }
.nav .group-drag:active,.nav .site-drag:active { cursor:grabbing; }
.nav .add-group { grid-column:1 / -1; justify-self:stretch; width:100%; min-height:44px; border-style:dashed; }
.nav-grid { display:grid; gap:12px; grid-template-columns:repeat(auto-fill,minmax(min(100%,180px),1fr)); }
.nav-grid[data-cols]:not([data-cols="0"]) { grid-template-columns:repeat(var(--columns),minmax(0,1fr)); }
.site-slot { position:relative; min-width:0; display:grid; }
.nav .site-card,.nav .add-tile {
  box-sizing:border-box; min-width:0; width:100%; min-height:70px; display:flex; align-items:center; gap:12px; padding:10px 12px; text-align:start;
  pointer-events:auto; border:0; border-radius:var(--sp-radius,12px); background:var(--card-color,var(--card-background)); color:var(--site-text-color);
  -webkit-backdrop-filter:blur(var(--card-blur,3px)); backdrop-filter:blur(var(--card-blur,3px));
}
.nav .site-card { --card-halo:0 0 14px 4px rgb(64 57 76 / 42%); ${CARD_HIGHLIGHT_TRANSITION} }
.nav .site-card:focus-visible { --card-blur:16px; outline:none; box-shadow:var(--card-halo); }
@media (hover:hover) { .nav .site-card:hover { --card-blur:16px; box-shadow:var(--card-halo); } }
@media (forced-colors:active) { .nav .site-card:focus-visible { outline:2px solid Highlight; } }
.nav .add-tile { justify-content:center; gap:6px; border:1px dashed #ffffff55; font-size:13px; }
.nav .add-tile:hover,.nav .add-group:hover,.nav .group-action:hover,.nav .edit-toggle:hover { border-color:currentColor; }
.site-icon { display:grid; place-items:center; flex:none; width:var(--icon-size); height:var(--icon-size); }
.site-icon-img.is-iconify { filter:brightness(0) invert(1); }
.site-icon-img { width:100%; height:100%; object-fit:contain; }
.site-icon-text { font-size:calc(var(--icon-size) * .46); font-weight:600; }
.site-copy { display:grid; gap:4px; min-width:0; }
.site-name,.site-url { overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.site-name { font-size:15px; font-weight:600; line-height:1.3; }
.site-url { font-size:12px; line-height:1.35; }
.hide-names .site-name,.site-url:empty { display:none; }
.site-card.is-unavailable { opacity:.65; }
.nav.is-editing .site-card { padding-inline-end:34px; }
.nav .site-drag { position:absolute; inset-inline-end:3px; bottom:3px; min-height:26px; min-width:26px; padding:2px; z-index:1; }
.is-editing .is-dragging { opacity:.45; }
.is-editing .drop-inside { outline:2px dashed var(--sp-accent,#3370ff); outline-offset:3px; }
.is-editing .drop-before::before,.is-editing .drop-after::after { content:""; position:absolute; z-index:2; pointer-events:none; background:var(--sp-accent,#3370ff); border-radius:2px; }
.nav-group.drop-before::before,.nav-group.drop-after::after { inset-inline:0; height:3px; }
.nav-group.drop-before::before { top:-5px; }
.nav-group.drop-after::after { bottom:-5px; }
.site-slot.drop-before::before,.site-slot.drop-after::after { inset-block:0; width:3px; }
.site-slot.drop-before::before { inset-inline-start:-5px; }
.site-slot.drop-after::after { inset-inline-end:-5px; }
.nav .icon { display:inline-flex; width:20px; height:20px; flex:none; }
.nav .icon svg { width:100%; height:100%; }
.nav-fab { --edge:18px; --size:var(--sp-system-fab-width, var(--sp-settings-fab-size,38px)); position:absolute; top:max(var(--edge),env(safe-area-inset-top,0px)); z-index:4; }
.mode-picker { right:calc(max(var(--edge),env(safe-area-inset-right,0px)) + var(--size) + 12px); }
.edit-toggle { left:max(var(--edge),env(safe-area-inset-left,0px)); }
.nav summary { list-style:none; }
.nav summary::-webkit-details-marker { display:none; }
.nav .nav-fab { box-sizing:border-box; width:var(--size); height:var(--size); padding:0; margin:0; display:grid; place-items:center; pointer-events:auto; border:1px solid var(--sp-settings-border,var(--sp-card-border,#d6dce7)); border-radius:var(--sp-settings-fab-radius,10px); background:var(--sp-settings-fab-bg,#19171d75); color:var(--sp-settings-fab-fg,#fff); -webkit-backdrop-filter:blur(3px); backdrop-filter:blur(3px); box-shadow:0 6px 20px rgba(16,24,40,.22); transition:transform .15s ease,box-shadow .15s ease,background .15s ease; }
.nav-fab .icon { width:18px; height:18px; }
.nav-fab:hover { transform:translateY(-1px); }
.nav .nav-fab:hover { box-shadow:0 8px 24px rgba(16,24,40,.28); }
.nav-fab:active { transform:translateY(0); }
.nav .nav-fab:focus-visible { outline:2px solid var(--sp-settings-accent,var(--sp-accent,#3564e8)); outline-offset:3px; }
@media (max-width:760px) { .nav-fab { --edge:14px; --size:var(--sp-system-fab-width,max(44px,var(--sp-settings-fab-size,38px))); } }
@media (prefers-reduced-motion:reduce) { .nav .site-card,.nav .nav-fab { transition:none; } }
@media (max-width:760px) {
  .nav-grid,.nav-grid[data-cols]:not([data-cols="0"]) { grid-template-columns:repeat(auto-fill,minmax(min(100%,158px),1fr)); gap:8px; }
  .nav .site-card { gap:8px; padding-inline-start:9px; }
}
@media (pointer:coarse) { .nav .group-drag,.nav .site-drag { min-width:32px; min-height:32px; } .nav.is-editing .site-card { padding-inline-end:39px; } }
`;
