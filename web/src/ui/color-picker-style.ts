export const COLOR_PICKER_STYLES = `
.sp-cp { display: inline-flex; vertical-align: middle; }
.sp-cp-chip, .sp-cp-alpha, .sp-cp-preset {
  background: repeating-conic-gradient(#cbd0d4 0% 25%, #fff 0% 50%) 0 0 / 10px 10px;
}
.sp-cp-chip, .sp-cp-preset {
  position: relative; overflow: hidden; display: block; box-sizing: border-box;
  border: 1px solid var(--sp-text-muted, #737980); padding: 0; cursor: pointer;
  background-clip: padding-box;
}
.sp-cp-chip { width: 30px; height: 30px; border-radius: 6px; }
.sp-cp-chip::after, .sp-cp-preset::after {
  content: ''; position: absolute; inset: 0; background-color: var(--cp-value, transparent);
}
.sp-cp-panel {
  box-sizing: border-box; position: fixed; inset: auto; z-index: 2147483647;
  margin: 0; width: min(248px, calc(100vw - 16px)); max-height: calc(100dvh - 16px);
  overflow: auto; overscroll-behavior: contain; padding: 12px; border-radius: 10px;
  color: var(--sp-fg, #20242b); background: var(--sp-bg-elevated, #fff);
  border: 1px solid var(--sp-border, #bcc0c5); box-shadow: 0 8px 26px #0003;
  font: 13px/1.4 var(--sp-font, system-ui, sans-serif); text-align: start;
}
.sp-cp-panel[hidden] { display: none !important; }
.sp-cp-sv {
  position: relative; box-sizing: border-box; aspect-ratio: 1.55; width: 100%;
  touch-action: none; cursor: crosshair; border-radius: 5px;
  border: 1px solid var(--sp-text-muted, #737980);
  background: linear-gradient(to top, black, transparent) padding-box, linear-gradient(to right, white, transparent) padding-box, hsl(var(--cp-h, 0) 100% 50%) padding-box;
}
.sp-cp-dot { position: absolute; pointer-events: none; width: 10px; height: 10px; border: 2px solid white;
  border-radius: 50%; box-shadow: 0 0 0 1px #0009; transform: translate(-50%, -50%); }
.sp-cp-a11y { position: absolute; width: 1px; height: 1px; padding: 0; clip-path: inset(50%); overflow: hidden; }
.sp-cp-chip:focus-visible, .sp-cp-panel :focus-visible, .sp-cp-sv:focus-within {
  outline: 2px solid var(--sp-accent, #347ac8); outline-offset: 2px;
}
.sp-cp-track { display: grid; align-items: center; height: 24px; margin-top: 3px; }
.sp-cp-track::before, .sp-cp-track input { grid-area: 1 / 1; }
.sp-cp-track::before { content: ''; height: 10px; border-radius: 99px; }
.sp-cp-hue::before { background: linear-gradient(to right, red, yellow, lime, cyan, blue, magenta, red); }
.sp-cp-alpha { background: none; }
.sp-cp-alpha::before { background: linear-gradient(to right, transparent, var(--cp-rgb, black)), repeating-conic-gradient(#cbd0d4 0% 25%, white 0% 50%) 0 0 / 10px 10px; }
.sp-cp-track input { appearance: none; width: 100%; height: 22px; margin: 0; background: transparent; cursor: pointer; }
.sp-cp-track input::-webkit-slider-thumb { appearance: none; width: 14px; height: 14px; border-radius: 50%; border: 2px solid white; background: transparent; box-shadow: 0 0 0 1px #0009; }
.sp-cp-track input::-moz-range-thumb { width: 10px; height: 10px; border-radius: 50%; border: 2px solid white; background: transparent; box-shadow: 0 0 0 1px #0009; }
.sp-cp-hex { display: flex; align-items: center; gap: 8px; margin: 5px 0 8px; font-size: 11px; }
.sp-cp-hex input { flex: 1; min-width: 0; color: inherit; background: transparent; border: 1px solid var(--sp-border, #aaa); border-radius: 5px; padding: 5px 7px; font: 12px/1.4 ui-monospace, monospace; }
.sp-cp-hex input[aria-invalid=true] { border-color: #d14b4b; }
.sp-cp-presets { display: grid; grid-template-columns: repeat(8, 1fr); gap: 5px; }
.sp-cp-preset { width: 100%; min-height: 19px; border-radius: 4px; }
`;
