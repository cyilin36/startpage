export const NAV_STYLES = `
.nav { position:absolute; inset:0; pointer-events:none; color:var(--sp-fg,#1f2328); font-family:var(--sp-font,system-ui,sans-serif); }
.nav [hidden] { display:none !important; }
.nav button, .nav summary { cursor:pointer; font:inherit; color:inherit; }
.nav button:focus-visible, .nav summary:focus-visible { outline:2px solid var(--sp-accent,#3370ff); outline-offset:2px; }
.nav-scroll { position:absolute; inset:clamp(240px,45vh,480px) 0 0; overflow-y:auto; scrollbar-width:thin; }
.nav-main { width:min(100%,1024px); margin:auto; padding:0 clamp(16px,4vw,40px) 120px; display:grid; justify-items:center; gap:16px; }
.readonly-banner { max-width:100%; font-size:13px; background:var(--sp-card-bg,#fff); padding:8px 12px; border-radius:8px; }
.nav-grid { width:100%; display:grid; gap:12px; justify-items:center; grid-template-columns:repeat(auto-fill,minmax(min(100%,var(--tile-min,96px)),1fr)); }
.nav-grid[data-cols]:not([data-cols="0"]) { grid-template-columns:repeat(var(--columns),minmax(0,1fr)); }
.site-slot { position:relative; width:100%; max-width:148px; min-width:0; display:grid; }
.site-card,.add-tile,.empty-add,.mode-toggle,.card-options,.action-list { pointer-events:auto; background:var(--sp-card-bg,#fff); border:1px solid var(--sp-card-border,#cdd3db); border-radius:var(--sp-radius,14px); }
.site-card,.add-tile { width:100%; min-width:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:7px; padding:12px 6px; }
.site-card { background:var(--card-color,var(--sp-card-bg,#fff)); }
.site-card:hover,.add-tile:hover,.empty-add:hover,.mode-toggle:hover { border-color:var(--sp-accent,#3370ff); }
.site-icon { display:grid; place-items:center; overflow:hidden; width:var(--icon-size,44px); height:var(--icon-size,44px); border-radius:10px; background:var(--sp-border,#e2e6ec); }
.site-icon-img { width:100%; height:100%; object-fit:contain; }
.site-icon-text { font-size:calc(var(--icon-size,44px) * .4); font-weight:600; }
.site-name { max-width:100%; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; font-size:12px; background:var(--sp-card-bg,#fff); border-radius:6px; padding:1px 6px; }
.hide-names .site-name { display:none; }
.site-card.is-unavailable { opacity:.65; }
.empty-add { position:fixed; left:50%; top:50%; transform:translate(-50%,-50%); display:inline-flex; gap:8px; align-items:center; padding:12px 20px; }
.add-tile { max-width:148px; border-style:dashed; min-height:calc(var(--icon-size,44px) + 32px); font-size:12px !important; }
.nav .icon { display:inline-flex; width:20px; height:20px; flex:none; }
.nav .icon svg { width:100%; height:100%; }
.mode-picker { position:absolute; right:calc(max(18px, env(safe-area-inset-right)) + var(--sp-system-fab-width, 48px) + 12px); top:max(18px,env(safe-area-inset-top)); z-index:4; }
.nav summary { list-style:none; }
.nav summary::-webkit-details-marker { display:none; }
.mode-toggle { width:46px; height:46px; display:grid; place-items:center; box-shadow:var(--sp-shadow); }
.site-actions { position:absolute; z-index:1; top:2px; right:2px; }
.site-slot:has(.site-actions[open]) { z-index:3; }
.card-options { width:26px; height:26px; display:grid; place-items:center; border-radius:8px; font-weight:bold; }
.card-options .icon { width:16px; }
.action-list { display:grid; position:absolute; right:0; top:calc(100% + 5px); min-width:max-content; padding:4px; border-radius:10px; box-shadow:var(--sp-shadow,0 6px 24px #0002); background:var(--sp-bg-elevated,#fff); }
.site-actions .action-list { left:auto; right:0; }
.site-slot:first-child .action-list { left:0; right:auto; }
.action-list button { border:0; background:none; display:flex; align-items:center; gap:8px; text-align:start; padding:8px 12px; border-radius:6px; font-size:13px; }
.action-list button:hover,.action-list button[aria-pressed=true] { background:var(--sp-border,#e2e6ec); }
.action-list button:disabled { opacity:.4; cursor:default; }
@media (hover:hover) { .site-actions:not([open]):not(:focus-within) .card-options { opacity:0; } .site-slot:hover .site-actions .card-options { opacity:1; } }
@media (max-width:560px) { .nav-scroll { top:clamp(180px,42vh,420px); } .nav-grid,.nav-grid[data-cols]:not([data-cols="0"]) { grid-template-columns:repeat(auto-fill,minmax(74px,1fr)); gap:8px; } .mode-picker { top:max(14px,env(safe-area-inset-top)); } }
`;
