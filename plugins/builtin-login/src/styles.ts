export const LOGIN_STYLES = `
.login {
  --bg: var(--sp-bg, Canvas);
  --surface: var(--sp-card-bg, Canvas);
  --fg: var(--sp-fg, CanvasText);
  --muted: var(--sp-fg-muted, GrayText);
  --border: var(--sp-border, color-mix(in srgb, var(--fg) 22%, var(--surface)));
  --accent: var(--sp-accent, #3564e8);
  position: absolute; inset: 0; overflow: auto; display: flex;
  padding: clamp(12px, 4vw, 24px); margin: 0; pointer-events: auto;
  background: var(--bg); color: var(--fg); font: 14px/1.5 var(--sp-font, system-ui, sans-serif);
}
.login, .login * { box-sizing: border-box; }
.login [hidden] { display: none !important; }
.login form {
  width: min(400px, 100%); min-width: 0; margin: auto; padding: clamp(20px, 5vw, 30px);
  background: var(--surface); border: 1px solid var(--border); border-radius: 18px;
  box-shadow: var(--sp-shadow, 0 12px 40px rgb(0 0 0 / 12%));
}
.login .brand { color: var(--muted); font-size: 13px; }
.login h1 { font-size: 22px; line-height: 1.3; margin: 4px 0 22px; }
.login label { display: block; margin-bottom: 6px; font-weight: 500; }
.login input, .login button {
  display: block; width: 100%; min-height: 44px; padding: 8px 12px; border-radius: 8px; font: inherit;
}
.login input { border: 1px solid var(--border); color: var(--fg); background: var(--surface); font-size: 16px; }
.login button { margin-top: 16px; border: 1px solid transparent; color: var(--sp-accent-fg, #fff); background: var(--accent); font-weight: 600; cursor: pointer; }
.login :is(input, button):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.login button:not(:disabled):hover { filter: brightness(.94); }
.login :disabled { opacity: .7; cursor: wait; }
.login [role="alert"] { margin: 10px 0 0; color: var(--sp-danger, #bb313d); font-size: 13px; overflow-wrap: anywhere; }
@media (prefers-color-scheme: dark) { .login { color-scheme: dark; } .login [role="alert"] { color: var(--sp-danger, #ff7c85); } }
`;
