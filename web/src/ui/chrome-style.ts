/** 常驻设置入口；面板样式在首次打开时注入。 */
export const CHROME_STYLE = `
.sp-root,
.sp-root *,
.sp-root *::before,
.sp-root *::after {
  box-sizing: border-box;
}

/*
 * 主题变量 fallback。
 *
 * 核心在 document.documentElement 上设置为下列约定变量并设置 data-theme：
 * --sp-bg, --sp-bg-elevated, --sp-fg, --sp-fg-muted, --sp-border, --sp-accent,
 * --sp-accent-fg, --sp-card-bg, --sp-card-border, --sp-shadow, --sp-radius,
 * --sp-font, --sp-font-mono。
 *
 * 选择器统一使用 :where()（特异性为 0），核心定义的同名变量始终优先。
 * 其余内部变量（--sp-surface、--sp-primary 等）由约定变量派生，因此核心切换主题时
 * 界面自动跟随；脱离核心单独使用时也有一致的明暗表现。
 */
:where(:root) {
  color-scheme: light;
  --sp-bg: #f4f5f8;
  --sp-bg-elevated: #ffffff;
  --sp-fg: #1b2333;
  --sp-fg-muted: #5e687a;
  --sp-border: #d6dce7;
  --sp-accent: #3564e8;
  --sp-accent-fg: #ffffff;
  --sp-card-bg: #ffffff;
  --sp-card-border: #d6dce7;
  --sp-shadow: 0 24px 64px rgba(16, 24, 40, 0.28), 0 2px 8px rgba(16, 24, 40, 0.12);
  --sp-radius: 14px;
  --sp-font: system-ui, -apple-system, "Segoe UI", "Noto Sans SC", "PingFang SC",
    "Microsoft YaHei", sans-serif;
  --sp-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;

  /* 内部派生变量 */
  --sp-surface: var(--sp-card-bg);
  --sp-surface-2: color-mix(in srgb, var(--sp-card-bg) 86%, var(--sp-fg));
  --sp-surface-3: color-mix(in srgb, var(--sp-card-bg) 74%, var(--sp-fg));
  --sp-text: var(--sp-fg);
  --sp-text-muted: var(--sp-fg-muted);
  --sp-primary: var(--sp-accent);
  --sp-primary-hover: color-mix(in srgb, var(--sp-accent) 86%, var(--sp-fg));
  --sp-primary-contrast: var(--sp-accent-fg);
  --sp-danger: #cf3541;
  --sp-danger-hover: color-mix(in srgb, var(--sp-danger) 86%, var(--sp-fg));
  --sp-danger-contrast: #ffffff;
  --sp-success: #187a4c;
  --sp-warning: #9c6400;
  --sp-info: #2565a8;
  --sp-overlay: rgba(14, 20, 33, 0.52);
  --sp-radius-sm: 8px;
  --sp-focus: 0 0 0 3px color-mix(in srgb, var(--sp-accent) 40%, transparent);

  /*
   * 设置页样式令牌：默认回退到核心主题变量，外观与主题保持一致。
   * 挂载 style.settings 权限的插件可覆盖这些变量实现换肤；核心把它们内联写入
   * .sp-root，只影响设置页外壳，不污染插件 Shadow DOM。
   * 注意：默认值只引用核心主题变量（--sp-card-bg/--sp-fg 等），不引用会被
   * .sp-root 重映射的派生变量，避免自定义属性循环引用。
   */
  --sp-settings-surface: var(--sp-card-bg);
  --sp-settings-surface-2: color-mix(in srgb, var(--sp-card-bg) 86%, var(--sp-fg));
  --sp-settings-surface-3: color-mix(in srgb, var(--sp-card-bg) 74%, var(--sp-fg));
  --sp-settings-text: var(--sp-fg);
  --sp-settings-text-muted: var(--sp-fg-muted);
  --sp-settings-border: var(--sp-card-border);
  --sp-settings-accent: var(--sp-accent);
  --sp-settings-radius: 12px;
  --sp-settings-radius-sm: 8px;
  --sp-settings-shadow: var(--sp-shadow);
  --sp-settings-overlay: var(--sp-overlay);
  --sp-settings-backdrop-blur: blur(2px);
  --sp-settings-font: var(--sp-font);
  --sp-settings-fab-bg: #19171d75;
  --sp-settings-fab-fg: #fff;
  --sp-settings-fab-size: 38px;
  --sp-settings-fab-radius: 10px;
  --sp-settings-tabs-bg: var(--sp-surface-2);
  --sp-settings-tabs-width: 176px;
  --sp-settings-dialog-width: min(960px, calc(100vw - 40px));
  --sp-settings-dialog-height: min(700px, calc(100vh - 40px));
}

@media (prefers-color-scheme: dark) {
  :where(:root:not([data-theme="light"])) {
    color-scheme: dark;
    --sp-bg: #10141c;
    --sp-bg-elevated: #171c26;
    --sp-fg: #e8ecf4;
    --sp-fg-muted: #9aa5b8;
    --sp-border: #303a4c;
    --sp-accent: #6b93ff;
    --sp-accent-fg: #0d1220;
    --sp-card-bg: #171c26;
    --sp-card-border: #303a4c;
    --sp-shadow: 0 24px 64px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.4);
    --sp-danger: #ef5b66;
    --sp-success: #45c98a;
    --sp-warning: #e2ac3a;
    --sp-info: #6ab0f5;
    --sp-overlay: rgba(3, 6, 12, 0.66);
  }
}

:where(html[data-theme="dark"]) {
  color-scheme: dark;
  --sp-bg: #10141c;
  --sp-bg-elevated: #171c26;
  --sp-fg: #e8ecf4;
  --sp-fg-muted: #9aa5b8;
  --sp-border: #303a4c;
  --sp-accent: #6b93ff;
  --sp-accent-fg: #0d1220;
  --sp-card-bg: #171c26;
  --sp-card-border: #303a4c;
  --sp-shadow: 0 24px 64px rgba(0, 0, 0, 0.55), 0 2px 8px rgba(0, 0, 0, 0.4);
  --sp-danger: #ef5b66;
  --sp-success: #45c98a;
  --sp-warning: #e2ac3a;
  --sp-info: #6ab0f5;
  --sp-overlay: rgba(3, 6, 12, 0.66);
}

:where(html[data-theme="light"]) {
  color-scheme: light;
}

.sp-root [hidden] {
  display: none !important;
}

/* ── 系统层根容器与常驻入口 ─────────────────────────────────────────── */

.sp-root {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  pointer-events: none;
  font-family: var(--sp-settings-font);
  font-size: 14px;
  line-height: 1.5;
  color: var(--sp-settings-text);
  -webkit-font-smoothing: antialiased;

  /*
   * 把设置页内部使用的派生主题变量重映射到设置令牌，使插件换肤覆盖整个设置界面，
   * 而无需逐条改写内部规则。默认令牌回退到核心主题变量，故默认外观不变。
   */
  --sp-surface: var(--sp-settings-surface);
  --sp-surface-2: var(--sp-settings-surface-2);
  --sp-surface-3: var(--sp-settings-surface-3);
  --sp-text: var(--sp-settings-text);
  --sp-text-muted: var(--sp-settings-text-muted);
  --sp-border: var(--sp-settings-border);
  --sp-primary: var(--sp-settings-accent);
  --sp-primary-hover: color-mix(in srgb, var(--sp-settings-accent) 86%, var(--sp-settings-text));
  --sp-radius: var(--sp-settings-radius);
  --sp-radius-sm: var(--sp-settings-radius-sm);
  --sp-focus: 0 0 0 3px color-mix(in srgb, var(--sp-settings-accent) 40%, transparent);
}

.sp-fab-bar {
  position: fixed;
  right: max(18px, env(safe-area-inset-right, 0px));
  top: max(18px, env(safe-area-inset-top, 0px));
  z-index: 1;
  display: inline-flex;
  flex-direction: row-reverse;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}

.sp-fab-plugins {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  pointer-events: none;
}

.sp-fab {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: var(--sp-settings-fab-size);
  height: var(--sp-settings-fab-size);
  padding: 0;
  margin: 0;
  border: 1px solid var(--sp-settings-border);
  border-radius: var(--sp-settings-fab-radius);
  background: var(--sp-settings-fab-bg);
  -webkit-backdrop-filter: blur(3px);
  backdrop-filter: blur(3px);
  color: var(--sp-settings-fab-fg);
  box-shadow: 0 6px 20px rgba(16, 24, 40, 0.22);
  cursor: pointer;
  pointer-events: auto;
  transition: transform 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
}

.sp-fab-plugin {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: var(--sp-settings-fab-size);
  height: var(--sp-settings-fab-size);
  padding: 0 10px;
  margin: 0;
  border: 1px solid var(--sp-settings-border);
  border-radius: var(--sp-settings-fab-radius);
  background: var(--sp-settings-fab-bg);
  -webkit-backdrop-filter: blur(3px);
  backdrop-filter: blur(3px);
  color: var(--sp-settings-fab-fg);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  white-space: nowrap;
  box-shadow: 0 6px 20px rgba(16, 24, 40, 0.22);
  cursor: pointer;
  pointer-events: auto;
  transition: transform 0.15s ease, box-shadow 0.15s ease, background 0.15s ease, border-color 0.15s ease;
}

.sp-fab-plugin:hover:not(:disabled) {
  box-shadow: 0 8px 24px rgba(16, 24, 40, 0.28);
  transform: translateY(-1px);
}

.sp-fab-plugin:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.sp-fab-plugin-active {
  border-color: var(--sp-settings-accent);
  background: color-mix(in srgb, var(--sp-settings-accent) 78%, #000000);
}

.sp-fab-plugin[data-tone="primary"] {
  border-color: transparent;
  background: var(--sp-settings-accent);
  color: var(--sp-accent-fg);
}

.sp-fab-plugin[data-tone="danger"] {
  border-color: transparent;
  background: var(--sp-danger);
  color: var(--sp-danger-contrast);
}

.sp-fab-plugin-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

.sp-fab-plugin-icon-img {
  width: 16px;
  height: 16px;
  object-fit: contain;
}

.sp-fab-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.2);
  font-size: 11px;
  line-height: 1.4;
}

.sp-chrome-toast {
  position: fixed;
  left: 50%;
  bottom: max(26px, env(safe-area-inset-bottom, 0px));
  z-index: 3;
  transform: translateX(-50%);
  padding: 8px 16px;
  border-radius: 999px;
  background: var(--sp-settings-text);
  color: var(--sp-settings-surface);
  font-size: 13px;
  box-shadow: 0 8px 24px rgba(16, 24, 40, 0.3);
  pointer-events: none;
}

.sp-chrome-toast-error {
  background: var(--sp-danger);
  color: var(--sp-danger-contrast);
}

.sp-chrome-toast-success {
  background: var(--sp-success);
  color: #ffffff;
}

.sp-chrome-toast-warn {
  background: var(--sp-warning);
  color: #ffffff;
}

.sp-fab:hover {
  box-shadow: 0 8px 24px rgba(16, 24, 40, 0.28);
  transform: translateY(-1px);
}

.sp-fab:active,
.sp-fab-plugin:active {
  transform: translateY(0);
}

.sp-fab:focus-visible,
.sp-fab-plugin:focus-visible {
  outline: 2px solid var(--sp-primary);
  outline-offset: 3px;
}

.sp-root.sp-open .sp-fab-bar,
.sp-root.sp-open .sp-fab {
  opacity: 0;
  pointer-events: none;
}

.sp-fab-icon {
  display: block;
  pointer-events: none;
}

.sp-fab-dot {
  position: absolute;
  top: 9px;
  right: 9px;
  width: 9px;
  height: 9px;
  border-radius: 999px;
  background: var(--sp-danger);
  box-shadow: 0 0 0 2px var(--sp-surface);
}

/* 保留工具栏占位宽度，同时让弹窗接收原按钮位置的触摸。 */
body:has(.sp-plugin-layer[data-sp-modal-open]) .sp-fab-bar {
  visibility: hidden;
}

@media (max-width: 760px) {
  .sp-fab-bar {
    right: max(14px, env(safe-area-inset-right, 0px));
    top: max(14px, env(safe-area-inset-top, 0px));
  }
  .sp-fab,
  .sp-fab-plugin {
    min-width: 44px;
    min-height: 44px;
  }
}
@media (prefers-reduced-motion: reduce) { .sp-fab, .sp-fab-plugin { transition: none; } }
`;
