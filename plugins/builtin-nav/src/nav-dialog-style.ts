export const NAV_DIALOG_STYLES = `
.site-dialog {
  --surface:var(--sp-bg-elevated,#fff); --ink:var(--sp-fg,#20242b); --muted:var(--sp-fg-muted,#606875);
  --line:var(--sp-border,#d5d9e1); --accent:var(--sp-accent,#3668df); --wash:color-mix(in srgb,var(--surface) 96%,var(--ink));
  position:fixed; inset:0; margin:auto; padding:0; box-sizing:border-box; pointer-events:auto;
  width:min(490px,calc(100% - 24px)); max-width:none; max-height:calc(100vh - 24px); max-height:calc(100dvh - 24px);
  background:var(--surface); color:var(--ink); border:1px solid var(--line); border-radius:var(--sp-radius,14px);
  box-shadow:0 18px 64px #0004; overflow:auto; overscroll-behavior:contain; text-align:start;
  font:14px/1.45 var(--sp-font,system-ui,sans-serif);
}
.site-dialog *, .site-dialog *::after { box-sizing:border-box; }
.site-dialog::backdrop { background:rgb(14 18 26 / 42%); backdrop-filter:blur(3px); }
.site-dialog [hidden] { display:none !important; }
.site-dialog form { margin:0; }
.site-dialog h2 { margin:0; font:600 19px/1.35 var(--sp-font,system-ui,sans-serif); }
.site-dialog .site-form { display:grid; grid-template-rows:auto minmax(0,1fr) auto; max-height:calc(100vh - 28px); max-height:calc(100dvh - 28px); }
.site-dialog-header,.site-dialog-actions { display:flex; align-items:center; gap:8px; padding:14px 22px; }
.site-dialog-header { justify-content:space-between; border-bottom:1px solid var(--line); }
.site-dialog-body { display:grid; align-content:start; gap:16px; min-height:0; padding:18px 22px; overflow:auto; overscroll-behavior:contain; }
.site-dialog-field { display:grid; min-width:0; gap:6px; font-size:13px; font-weight:600; }
.site-dialog-addresses { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }
.site-dialog-input { display:block; width:100%; min-width:0; height:40px; padding:8px 11px; border:1px solid var(--line); border-radius:8px; background:var(--surface); color:var(--ink); font:400 14px/1.4 var(--sp-font,system-ui,sans-serif); }
.site-dialog-input::placeholder { color:var(--muted); opacity:.85; }
.site-dialog-input:focus { outline:none; border-color:var(--accent); box-shadow:0 0 0 2px color-mix(in srgb,var(--accent) 20%,transparent); }
.site-dialog-input[aria-invalid=true] { border-color:var(--sp-danger,#b63838); }
.site-dialog .site-dialog-button,.site-dialog .site-tool { display:inline-flex; align-items:center; justify-content:center; gap:5px; margin:0; border-radius:7px; cursor:pointer; font:500 13px/1.3 var(--sp-font,system-ui,sans-serif); white-space:nowrap; }
.site-dialog .site-dialog-button { min-height:36px; padding:7px 15px; background:var(--surface); color:var(--ink); border:1px solid var(--line); }
.site-dialog .site-tool { min-height:32px; padding:4px 7px; border:0; background:transparent; color:var(--muted); text-decoration:none; }
.site-dialog :is(.site-dialog-button,.site-tool):not(:disabled):hover { background:var(--wash); color:var(--ink); }
.site-dialog :is(.site-dialog-button,.site-tool):focus-visible { outline:2px solid var(--accent); outline-offset:2px; }
.site-dialog :is(.site-dialog-button,.site-tool):disabled { opacity:.5; cursor:default; }
.site-dialog .site-tool .icon { width:16px; height:16px; }
.site-dialog .site-close { width:32px; padding:0; }
.site-dialog .site-close .icon { width:18px; height:18px; }
.site-icon-row { display:grid; grid-template-columns:36px minmax(0,1fr); gap:9px; align-items:center; }
.site-icon-preview,.site-icon-sample { display:grid; width:36px; height:36px; place-items:center; }
.site-icon-sample img { width:100%; height:100%; object-fit:contain; }
.site-icon-sample img.is-iconify { filter:brightness(0) invert(1) drop-shadow(0 0 1px #000a); }
.site-icon-actions { display:flex; flex-wrap:wrap; gap:2px 5px; align-items:center; }
.site-icon-actions .site-catalog { margin-inline-start:auto; color:var(--accent); }
.site-icon-status,.site-color-value { font:400 12px/1.4 var(--sp-font,system-ui,sans-serif); color:var(--muted); }
.site-dialog-colors { display:flex; align-items:center; flex-wrap:wrap; gap:8px; border-top:1px solid var(--line); padding-top:14px; }
.site-dialog-colors label { font-weight:600; font-size:13px; margin-inline-end:auto; }
.site-dialog-colors .sp-cp-chip { width:30px; height:30px; border-radius:7px; border-color:var(--line); }
.site-dialog-colors.is-default .sp-cp-chip::after { background-color:var(--card-background,#19171d75); }
.site-dialog-actions { justify-content:flex-end; border-top:1px solid var(--line); background:var(--wash); }
.site-dialog .site-dialog-delete { margin-inline-end:auto; color:var(--sp-danger,#b63838); background:transparent; border-color:transparent; }
.site-dialog .site-dialog-delete:not(:disabled):hover { color:var(--sp-danger,#b63838); background:color-mix(in srgb,var(--sp-danger,#b63838) 9%,transparent); }
.site-dialog .site-dialog-save { color:var(--sp-accent-fg,#fff); background:var(--accent); border-color:transparent; }
.site-dialog .site-dialog-save:not(:disabled):hover { color:var(--sp-accent-fg,#fff); background:color-mix(in srgb,var(--accent) 90%,var(--ink)); }
.site-dialog-error { margin:0; color:var(--sp-danger,#b63838); overflow-wrap:anywhere; }
.group-dialog { width:min(390px,calc(100% - 24px)); }
.group-dialog form { display:grid; gap:16px; padding:20px; }
.group-dialog .site-dialog-actions { margin:0 -20px -20px; }
.group-removal-description { margin:0; line-height:1.6; overflow-wrap:anywhere; }
.group-removal-dialog .site-dialog-actions { flex-wrap:wrap; }
.group-removal-dialog .site-dialog-delete { margin-inline-end:0; border-color:currentColor; }
@media (max-width:560px) {
  .site-dialog-header,.site-dialog-actions { padding:10px 16px; }
  .site-dialog-body { gap:14px; padding:14px 16px; }
  .site-dialog-addresses { grid-template-columns:minmax(0,1fr); }
  .site-dialog-input { font-size:16px; height:44px; }
  .site-dialog .site-tool,.site-dialog .site-dialog-button { min-height:44px; }
  .site-dialog .site-close { width:44px; }
  .site-dialog-colors .sp-cp-chip { width:44px; height:44px; }
}
`;
