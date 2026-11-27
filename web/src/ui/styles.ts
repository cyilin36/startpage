/**
 * 系统层界面样式。
 *
 * 不依赖任何第三方 UI 框架；全部类名以 `sp-` 为前缀，插件样式位于 Shadow DOM 内，不会冲突。
 *
 * 主题约定：核心在 `document.documentElement` 上设置 `data-theme="light|dark"` 并提供
 * `--sp-*` 主题变量。本模块以 `:where()`（特异性为 0）给出同名变量的 fallback 值，
 * 因此核心提供的变量始终优先；即使脱离核心单独使用，界面仍可正常显示与切换明暗。
 */

import { COLOR_PICKER_STYLES } from './color-picker-style';

const STYLE_ID = 'sp-ui-styles';

export const UI_STYLE_TEXT = `
.sp-root,
.sp-root *,
.sp-root *::before,
.sp-root *::after,
.sp-login-root,
.sp-login-root *,
.sp-login-root *::before,
.sp-login-root *::after {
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

.sp-root [hidden],
.sp-login-root [hidden] {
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

.sp-fab {
  position: fixed;
  right: max(18px, env(safe-area-inset-right, 0px));
  top: max(18px, env(safe-area-inset-top, 0px));
  z-index: 1;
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

.sp-fab:hover {
  box-shadow: 0 8px 24px rgba(16, 24, 40, 0.28);
  transform: translateY(-1px);
}

.sp-fab:active {
  transform: translateY(0);
}

.sp-fab:focus-visible {
  outline: 2px solid var(--sp-primary);
  outline-offset: 3px;
}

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

/* ── 模态层 ─────────────────────────────────────────────────────────── */

.sp-modal-layer {
  position: fixed;
  inset: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  pointer-events: auto;
}

.sp-backdrop {
  position: absolute;
  inset: 0;
  background: var(--sp-settings-overlay);
  backdrop-filter: var(--sp-settings-backdrop-blur);
}

.sp-dialog {
  position: relative;
  display: flex;
  flex-direction: column;
  width: var(--sp-settings-dialog-width);
  height: var(--sp-settings-dialog-height);
  max-height: calc(100vh - 40px);
  /* 对话框自身不滚动：内容区负责滚动；clip 同时阻止聚焦时浏览器滚动对话框。 */
  overflow: hidden;
  overflow: clip;
  border: 1px solid var(--sp-settings-border);
  border-radius: var(--sp-settings-radius);
  background: var(--sp-settings-surface);
  color: var(--sp-settings-text);
  box-shadow: var(--sp-settings-shadow);
  outline: none;
}

.sp-dialog-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex: 0 0 auto;
  padding: 14px 18px;
  border-bottom: 1px solid var(--sp-settings-border);
}

.sp-dialog-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.01em;
}

.sp-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--sp-settings-radius-sm);
  background: transparent;
  color: var(--sp-settings-text-muted);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}

.sp-icon-btn:hover {
  background: var(--sp-surface-2);
  color: var(--sp-text);
}

.sp-icon-btn:focus-visible {
  outline: 2px solid var(--sp-primary);
  outline-offset: 2px;
}

.sp-dialog-body {
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
}

.sp-tabs {
  display: flex;
  flex: 0 0 var(--sp-settings-tabs-width);
  flex-direction: column;
  gap: 4px;
  padding: 14px 10px;
  overflow-y: auto;
  border-right: 1px solid var(--sp-settings-border);
  background: var(--sp-settings-tabs-bg);
}

.sp-tab {
  padding: 9px 12px;
  border: 1px solid transparent;
  border-radius: var(--sp-settings-radius-sm);
  background: transparent;
  color: var(--sp-settings-text-muted);
  font: inherit;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}

.sp-tab:hover {
  background: var(--sp-settings-surface-3);
  color: var(--sp-settings-text);
}

.sp-tab[aria-selected="true"] {
  background: var(--sp-settings-surface);
  border-color: var(--sp-settings-border);
  color: var(--sp-settings-text);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(16, 24, 40, 0.08);
}

.sp-tab:focus-visible {
  outline: 2px solid var(--sp-primary);
  outline-offset: 1px;
}

.sp-content {
  flex: 1 1 auto;
  min-width: 0;
  overflow-y: auto;
  padding: 20px 24px 28px;
  overscroll-behavior: contain;
}

.sp-content:focus-visible {
  outline: 2px solid var(--sp-primary);
  outline-offset: -2px;
}

/* ── 面板通用结构 ───────────────────────────────────────────────────── */

.sp-panel-title {
  margin: 0 0 4px;
  font-size: 18px;
  font-weight: 600;
}

.sp-panel-desc {
  margin: 0;
  color: var(--sp-text-muted);
  font-size: 13px;
}

.sp-panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}

/* 插件列表显示方向：仅影响显示顺序，不改变层级。 */
.sp-sort-toggle {
  display: inline-flex;
  flex: 0 0 auto;
  overflow: hidden;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius-sm);
  background: var(--sp-surface-2);
}

.sp-sort-btn {
  padding: 5px 12px;
  border: 0;
  background: transparent;
  color: var(--sp-text-muted);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.sp-sort-btn + .sp-sort-btn {
  border-left: 1px solid var(--sp-border);
}

.sp-sort-btn:hover {
  color: var(--sp-text);
}

.sp-sort-btn.sp-sort-btn-active {
  background: var(--sp-primary);
  color: var(--sp-primary-contrast);
}

.sp-sort-btn:focus-visible {
  outline: 2px solid var(--sp-primary);
  outline-offset: -2px;
}

.sp-section {
  margin-top: 22px;
  padding-top: 18px;
  border-top: 1px solid var(--sp-settings-border);
}

.sp-section-flat {
  margin-top: 0;
  padding-top: 0;
  border-top: 0;
}

.sp-section-title {
  margin: 0 0 10px;
  font-size: 14px;
  font-weight: 600;
}

.sp-section-desc {
  margin: 0 0 12px;
  color: var(--sp-text-muted);
  font-size: 13px;
}

.sp-hint {
  margin: 8px 0 0;
  color: var(--sp-text-muted);
  font-size: 12px;
}

.sp-muted {
  color: var(--sp-text-muted);
}

.sp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.sp-inline {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sp-inline .sp-input {
  flex: 1 1 240px;
  width: auto;
  min-width: 0;
}

.sp-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sp-empty {
  padding: 28px 20px;
  border: 1px dashed var(--sp-border);
  border-radius: var(--sp-radius);
  color: var(--sp-text-muted);
  text-align: center;
  font-size: 13px;
}

/* ── 表单控件 ───────────────────────────────────────────────────────── */

.sp-label {
  display: block;
  margin-bottom: 6px;
  font-size: 13px;
  font-weight: 500;
}

.sp-input,
.sp-select,
.sp-textarea {
  width: 100%;
  min-height: 34px;
  padding: 7px 10px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius-sm);
  background: var(--sp-surface);
  color: var(--sp-text);
  font: inherit;
  font-size: 13px;
}

.sp-input::placeholder,
.sp-textarea::placeholder {
  color: var(--sp-text-muted);
  opacity: 0.85;
}

.sp-input:focus-visible,
.sp-select:focus-visible,
.sp-textarea:focus-visible {
  outline: none;
  border-color: var(--sp-primary);
  box-shadow: var(--sp-focus);
}

.sp-input:disabled,
.sp-select:disabled,
.sp-textarea:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.sp-textarea {
  min-height: 128px;
  resize: vertical;
  font-family: var(--sp-font-mono);
  font-size: 12px;
  line-height: 1.55;
}

.sp-fieldset {
  margin: 0;
  padding: 0;
  border: 0;
}

.sp-radio {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  margin-bottom: 8px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius-sm);
  cursor: pointer;
}

.sp-radio:hover {
  border-color: var(--sp-primary);
}

.sp-radio input {
  margin-top: 3px;
  accent-color: var(--sp-primary);
}

.sp-radio-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 13px;
}

.sp-radio-text small {
  color: var(--sp-text-muted);
  font-size: 12px;
}

.sp-file-input {
  display: block;
  width: 100%;
  padding: 8px 10px;
  border: 1px dashed var(--sp-border);
  border-radius: var(--sp-radius-sm);
  background: var(--sp-surface-2);
  color: var(--sp-text-muted);
  font: inherit;
  font-size: 12px;
}

/* ── 按钮 ───────────────────────────────────────────────────────────── */

.sp-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  padding: 6px 14px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius-sm);
  background: var(--sp-surface);
  color: var(--sp-text);
  font: inherit;
  font-size: 13px;
  line-height: 1.3;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}

.sp-btn:hover {
  background: var(--sp-surface-2);
}

.sp-btn:focus-visible {
  outline: 2px solid var(--sp-primary);
  outline-offset: 2px;
}

.sp-btn[disabled] {
  opacity: 0.55;
  cursor: not-allowed;
}

.sp-btn-primary {
  border-color: transparent;
  background: var(--sp-primary);
  color: var(--sp-primary-contrast);
}

.sp-btn-primary:hover {
  background: var(--sp-primary-hover);
}

.sp-btn-danger {
  border-color: transparent;
  background: var(--sp-danger);
  color: var(--sp-danger-contrast);
}

.sp-btn-danger:hover {
  background: var(--sp-danger-hover);
}

.sp-btn-ghost {
  border-color: transparent;
  background: transparent;
  color: var(--sp-text-muted);
}

.sp-btn-ghost:hover {
  background: var(--sp-surface-2);
  color: var(--sp-text);
}

.sp-btn-sm {
  min-height: 28px;
  padding: 4px 10px;
  font-size: 12px;
}

/* ── 状态提示 ───────────────────────────────────────────────────────── */

.sp-status {
  margin: 12px 0;
  padding: 8px 12px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius-sm);
  font-size: 13px;
  word-break: break-word;
}

.sp-status-info {
  border-color: var(--sp-info);
  color: var(--sp-info);
  background: color-mix(in srgb, var(--sp-info) 10%, transparent);
}

.sp-status-success {
  border-color: var(--sp-success);
  color: var(--sp-success);
  background: color-mix(in srgb, var(--sp-success) 10%, transparent);
}

.sp-status-warn {
  border-color: var(--sp-warning);
  color: var(--sp-warning);
  background: color-mix(in srgb, var(--sp-warning) 10%, transparent);
}

.sp-status-error {
  border-color: var(--sp-danger);
  color: var(--sp-danger);
  background: color-mix(in srgb, var(--sp-danger) 10%, transparent);
}

/* ── 徽标 / 标签 ────────────────────────────────────────────────────── */

.sp-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 8px;
  border: 1px solid var(--sp-border);
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.7;
  white-space: nowrap;
}

.sp-badge-good {
  border-color: var(--sp-success);
  color: var(--sp-success);
}

.sp-badge-warn {
  border-color: var(--sp-warning);
  color: var(--sp-warning);
}

.sp-badge-bad {
  border-color: var(--sp-danger);
  color: var(--sp-danger);
}

.sp-badge-info {
  border-color: var(--sp-info);
  color: var(--sp-info);
}

.sp-badge-muted {
  color: var(--sp-text-muted);
}

.sp-chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 6px;
}

.sp-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border: 1px solid var(--sp-border);
  border-radius: 999px;
  background: var(--sp-surface);
  color: var(--sp-text-muted);
  font-family: var(--sp-font-mono);
  font-size: 11px;
  line-height: 1.65;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sp-chip-base {
  border-color: var(--sp-primary);
  color: var(--sp-primary);
}

.sp-chip-nav {
  border-color: var(--sp-warning);
  color: var(--sp-warning);
}

.sp-chip-strong {
  color: var(--sp-text);
}

/* ── 开关 ───────────────────────────────────────────────────────────── */

.sp-switch {
  /* 隐藏 checkbox 的定位祖先：否则它会以对话框为包含块，聚焦时带动对话框滚动。 */
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--sp-text-muted);
  cursor: pointer;
  user-select: none;
}

.sp-switch-input {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
  opacity: 0;
}

.sp-switch-slider {
  position: relative;
  flex: 0 0 auto;
  width: 34px;
  height: 20px;
  border-radius: 999px;
  background: var(--sp-border);
  transition: background 0.15s ease;
}

.sp-switch-slider::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: var(--sp-surface);
  box-shadow: 0 1px 2px rgba(16, 24, 40, 0.35);
  transition: transform 0.15s ease;
}

.sp-switch-input:checked + .sp-switch-slider {
  background: var(--sp-primary);
}

.sp-switch-input:checked + .sp-switch-slider::after {
  transform: translateX(14px);
}

.sp-switch-input:focus-visible + .sp-switch-slider {
  box-shadow: var(--sp-focus);
}

.sp-switch-input:disabled + .sp-switch-slider {
  opacity: 0.55;
}

/* ── 插件设置 ───────────────────────────────────────────────────────── */

.sp-plugin-settings-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.sp-settings-card {
  padding: 14px 16px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius-sm);
  background: var(--sp-surface);
}

.sp-settings-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.sp-settings-title {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sp-settings-card .sp-textarea {
  margin-top: 8px;
}

.sp-textarea-sm {
  min-height: 96px;
}

.sp-settings-actions {
  margin-top: 10px;
  align-items: center;
}

/* ── 数据导入导出 ───────────────────────────────────────────────────── */

.sp-data-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 0;
  border-top: 1px dashed var(--sp-border);
}

.sp-data-row:first-of-type {
  border-top: 0;
}

.sp-data-row-label {
  font-size: 13px;
  font-weight: 600;
}

.sp-data-row-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

/* ── 插件设置（表单与分栏） ─────────────────────────────────────────── */

.sp-settings-layout {
  display: grid;
  grid-template-columns: 200px minmax(0, 1fr);
  gap: 18px;
  align-items: start;
}

.sp-settings-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding-right: 12px;
  border-right: 1px solid var(--sp-border);
}

.sp-settings-nav-item {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: var(--sp-radius-sm);
  background: transparent;
  color: var(--sp-text-muted);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.sp-settings-nav-item:hover {
  background: var(--sp-surface-2);
  color: var(--sp-text);
}

.sp-settings-nav-active,
.sp-settings-nav-item[aria-selected="true"] {
  background: var(--sp-surface);
  border-color: var(--sp-border);
  color: var(--sp-text);
  font-weight: 600;
}

.sp-settings-nav-item:focus-visible {
  outline: 2px solid var(--sp-primary);
  outline-offset: 1px;
}

.sp-settings-nav-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sp-settings-main {
  min-width: 0;
}

.sp-settings-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--sp-border);
  margin-bottom: 14px;
}

.sp-settings-sections {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sp-settings-section {
  margin: 0 0 14px;
  padding: 0;
  border: 0;
}

.sp-settings-section-title {
  padding: 0;
  margin-bottom: 4px;
  font-size: 14px;
  font-weight: 600;
}

.sp-settings-section-desc {
  margin: 0 0 8px;
  color: var(--sp-text-muted);
  font-size: 13px;
}

.sp-field {
  display: grid;
  grid-template-columns: minmax(120px, 180px) minmax(0, 1fr);
  gap: 6px 16px;
  align-items: center;
  padding: 8px 0;
  border-top: 1px dashed var(--sp-border);
}

.sp-field:has(.sp-cp) {
  border-top-style: solid;
}

.sp-field:first-of-type {
  border-top: 0;
}

.sp-field-label {
  font-size: 13px;
}

.sp-field-desc {
  grid-column: 2;
  margin: 0;
  color: var(--sp-text-muted);
  font-size: 12px;
}

.sp-field-control {
  grid-column: 2;
  min-width: 0;
}

.sp-list-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sp-list-items {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sp-list-item {
  padding: 10px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius-sm);
  background: var(--sp-surface-2);
}

.sp-list-item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}

.sp-list-item-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

.sp-list-item-fields {
  display: flex;
  flex-direction: column;
}

[data-settings-id="builtin-background"] [data-section-id="image"] > .sp-field,
.sp-field[data-field-key="search.customEngines"],
.sp-field[data-field-key="search.customEngines"] .sp-list-item-fields > .sp-field {
  display: flex;
  flex-direction: column;
  align-items: stretch;
}

.sp-list-item-fields .sp-field {
  padding: 6px 0;
}

.sp-file-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sp-file-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sp-file-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--sp-border);
  border-radius: 8px;
  background: var(--sp-surface);
}

.sp-file-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

.sp-file-meta {
  flex: 0 0 auto;
  color: var(--sp-text-muted);
  font-family: var(--sp-font-mono);
  font-size: 11px;
}

.sp-file-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sp-file-input {
  display: none;
}

${COLOR_PICKER_STYLES}

.sp-file-preview {
  display: block;
  width: 100%;
  max-height: 180px;
  object-fit: contain;
  border-radius: 6px;
  background: var(--sp-surface-2);
}

.sp-range-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.sp-range {
  flex: 1 1 auto;
}

.sp-range-value {
  min-width: 48px;
  color: var(--sp-text-muted);
  font-family: var(--sp-font-mono);
  font-size: 12px;
}

.sp-settings-notice {
  padding: 12px;
  border: 1px dashed var(--sp-border);
  border-radius: var(--sp-radius-sm);
  color: var(--sp-text-muted);
  font-size: 13px;
}

@media (max-width: 720px) {
  .sp-settings-layout {
    grid-template-columns: 1fr;
  }

  .sp-settings-nav {
    flex-direction: row;
    overflow-x: auto;
    padding: 0 0 10px;
    border-right: 0;
    border-bottom: 1px solid var(--sp-border);
  }

  .sp-field {
    grid-template-columns: 1fr;
  }

  .sp-field-desc {
    grid-column: 1;
  }

  .sp-field-control {
    grid-column: 1;
  }
}

/* ── 插件管理 ───────────────────────────────────────────────────────── */

.sp-plugin-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sp-plugin-row {
  position: relative;
  display: grid;
  grid-template-columns: 20px 26px minmax(0, 1fr);
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius);
  background: var(--sp-surface);
  transition: border-color 0.12s ease, box-shadow 0.12s ease, opacity 0.12s ease;
}

.sp-plugin-row.sp-row-disabled {
  background: var(--sp-surface-2);
}

.sp-plugin-row.sp-dragging {
  opacity: 0.5;
}

/* 拖动插入位置指示：目标行上/下沿的细实线，替代整行高亮。 */
.sp-plugin-row[data-drop='before']::before,
.sp-plugin-row[data-drop='after']::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  height: 2px;
  border-radius: 999px;
  background: var(--sp-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--sp-primary) 22%, transparent);
  pointer-events: none;
  z-index: 1;
}

.sp-plugin-row[data-drop='before']::before {
  top: -5px;
}

.sp-plugin-row[data-drop='after']::after {
  bottom: -5px;
}

.sp-plugin-row:focus-within {
  border-color: var(--sp-primary);
}

/* 拖动中的行不再显示焦点边框，避免与插入线混淆。 */
.sp-plugin-row.sp-dragging:focus-within {
  border-color: var(--sp-border);
}

.sp-drag-handle {
  display: inline-flex;
  align-items: flex-start;
  justify-content: center;
  width: 20px;
  padding: 2px 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--sp-text-muted);
  font-size: 15px;
  line-height: 1.2;
  cursor: grab;
}

.sp-drag-handle:active {
  cursor: grabbing;
}

.sp-drag-handle:disabled {
  cursor: default;
  opacity: 0.35;
}

.sp-drag-handle:focus-visible {
  outline: 2px solid var(--sp-primary);
  outline-offset: 1px;
}

.sp-order {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  margin-top: 1px;
  border: 1px solid var(--sp-border);
  border-radius: 999px;
  background: var(--sp-surface-2);
  color: var(--sp-text-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.sp-plugin-main {
  min-width: 0;
}

.sp-plugin-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}

.sp-plugin-name {
  font-size: 14px;
  font-weight: 600;
}

.sp-plugin-id {
  color: var(--sp-text-muted);
  font-family: var(--sp-font-mono);
  font-size: 11px;
}

.sp-plugin-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
  font-size: 12px;
  color: var(--sp-text-muted);
}

.sp-plugin-meta-version {
  font-family: var(--sp-font-mono);
  font-size: 11px;
}

.sp-plugin-source {
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sp-plugin-error {
  margin: 8px 0 0;
  padding: 6px 10px;
  border-left: 3px solid var(--sp-danger);
  border-radius: 4px;
  background: color-mix(in srgb, var(--sp-danger) 9%, transparent);
  color: var(--sp-danger);
  font-size: 12px;
  word-break: break-word;
}

.sp-plugin-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.sp-plugin-actions .sp-switch {
  margin-right: 4px;
}

.sp-builtin-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}

.sp-builtin-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius);
  background: var(--sp-surface-2);
}

.sp-builtin-name {
  font-size: 13px;
  font-weight: 600;
}

.sp-builtin-desc {
  flex: 1 1 auto;
  margin: 0;
  color: var(--sp-text-muted);
  font-size: 12px;
}

.sp-builtin-card .sp-btn {
  align-self: flex-start;
}

/* ── 插件信息与仓库预览 ─────────────────────────────────────────────── */

.sp-plugin-info {
  margin-top: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sp-plugin-desc {
  margin: 0;
  color: var(--sp-text-muted);
  font-size: 12px;
  line-height: 1.5;
  word-break: break-word;
}

.sp-plugin-info-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--sp-text-muted);
  font-size: 12px;
}

.sp-plugin-info-item {
  white-space: nowrap;
}

.sp-plugin-link,
.sp-repo-link {
  color: var(--sp-primary);
  font-size: 12px;
  text-decoration: none;
  word-break: break-all;
}

.sp-plugin-link:hover,
.sp-repo-link:hover {
  text-decoration: underline;
}

.sp-install-notice {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 5;
  display: flex;
  flex-direction: column;
  width: min(350px, calc(100% - 24px));
  max-height: min(320px, 50%);
  padding: 12px 14px;
  border: 1px solid var(--sp-settings-border);
  border-radius: var(--sp-settings-radius-sm);
  background: var(--sp-settings-surface);
  color: var(--sp-settings-text);
  box-shadow: var(--sp-settings-shadow);
}

.sp-install-notice-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}

.sp-install-notice-head h4 {
  margin: 0;
  font-size: 14px;
}

.sp-install-notice-body {
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.sp-install-notice-body .sp-prerequisites {
  margin: 8px 0 4px;
}

.sp-prerequisites {
  margin-top: 5px;
  padding-inline-start: 10px;
  border-inline-start: 2px solid var(--sp-settings-border);
  overflow-wrap: anywhere;
  font-size: 12px;
}

.sp-prerequisites-list {
  display: grid;
  gap: 5px;
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}

.sp-prerequisite {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 2px 8px;
  min-width: 0;
}

.sp-prerequisite-state {
  color: var(--sp-settings-text-muted);
}

.sp-prerequisite a {
  text-decoration: underline;
  text-underline-offset: 2px;
}

.sp-chip-tag {
  font-size: 11px;
}

.sp-plugin-meta-time {
  font-size: 11px;
  color: var(--sp-text-muted);
}

.sp-badge-neutral {
  background: var(--sp-surface-3);
  color: var(--sp-text-muted);
}

.sp-repo-preview {
  margin-top: 12px;
  padding: 14px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius);
  background: var(--sp-surface-2);
}

.sp-repo-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.sp-repo-head-text {
  min-width: 0;
}

.sp-repo-title-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.sp-repo-name {
  font-size: 14px;
  font-weight: 600;
}

.sp-repo-desc {
  margin: 4px 0 0;
  color: var(--sp-text-muted);
  font-size: 12px;
}

.sp-repo-link {
  flex: 0 1 auto;
  max-width: 46%;
  text-align: right;
}

.sp-repo-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sp-repo-item {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  gap: 10px;
  align-items: flex-start;
  padding: 10px 12px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius);
  background: var(--sp-surface);
  cursor: pointer;
}

.sp-repo-item-installed {
  cursor: default;
  background: var(--sp-surface-2);
}

.sp-repo-check {
  width: 16px;
  height: 16px;
  margin-top: 2px;
  accent-color: var(--sp-primary);
}

.sp-repo-item-title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 8px;
}

.sp-repo-item-name {
  font-size: 13px;
  font-weight: 600;
}

.sp-repo-item-desc {
  margin: 4px 0 0;
  color: var(--sp-text-muted);
  font-size: 12px;
}

.sp-repo-item-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 5px;
  color: var(--sp-text-muted);
  font-size: 11px;
}

.sp-repo-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
}

/* ── 冲突页 ─────────────────────────────────────────────────────────── */

.sp-conflict-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sp-conflict {
  padding: 12px 14px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius);
  background: var(--sp-surface);
}

.sp-conflict-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.sp-conflict-members {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}

.sp-nav-owner {
  margin: 0;
  font-size: 13px;
}

.sp-nav-owner strong {
  color: var(--sp-text);
}

.sp-nav-claimants {
  margin: 8px 0 0;
  color: var(--sp-text-muted);
  font-size: 12px;
}

.sp-notice {
  margin: 16px 0 0;
  padding: 10px 12px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius-sm);
  background: var(--sp-surface-2);
  color: var(--sp-text-muted);
  font-size: 12px;
}

.sp-kv {
  display: grid;
  grid-template-columns: 120px minmax(0, 1fr);
  gap: 8px 12px;
  margin: 0;
  font-size: 13px;
}

.sp-kv dt {
  color: var(--sp-text-muted);
}

.sp-kv dd {
  margin: 0;
  word-break: break-word;
}

/* ── 数据页 ─────────────────────────────────────────────────────────── */

.sp-result {
  margin-top: 12px;
  padding: 12px 14px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius-sm);
  font-size: 13px;
}

.sp-result-ok {
  border-color: var(--sp-success);
  background: color-mix(in srgb, var(--sp-success) 8%, transparent);
}

.sp-result-error {
  border-color: var(--sp-danger);
  background: color-mix(in srgb, var(--sp-danger) 8%, transparent);
}

.sp-result-title {
  margin: 0;
  font-weight: 600;
}

.sp-result-group {
  margin-top: 10px;
}

.sp-result-group h5 {
  margin: 0 0 4px;
  font-size: 12px;
  font-weight: 600;
}

.sp-result-group ul {
  margin: 0;
  padding-left: 18px;
  color: var(--sp-text-muted);
  font-size: 12px;
  word-break: break-word;
}

/* ── 恢复页 ─────────────────────────────────────────────────────────── */

.sp-safe-mode-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 14px;
  padding: 12px 14px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius);
  background: var(--sp-surface-2);
}

.sp-safe-mode-text {
  min-width: 0;
}

.sp-safe-mode-text strong {
  display: block;
  margin-bottom: 3px;
  font-size: 13px;
}

.sp-safe-mode-text p {
  margin: 0;
  color: var(--sp-text-muted);
  font-size: 12px;
}

.sp-danger-zone {
  border-color: color-mix(in srgb, var(--sp-danger) 45%, var(--sp-border));
}

.sp-danger-zone .sp-section-title {
  color: var(--sp-danger);
}

/* ── 确认对话框 ─────────────────────────────────────────────────────── */

.sp-confirm-layer {
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--sp-settings-overlay);
}

.sp-confirm {
  width: min(420px, 100%);
  max-height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 20px;
  border: 1px solid var(--sp-border);
  border-radius: var(--sp-radius);
  background: var(--sp-surface);
  color: var(--sp-text);
  box-shadow: var(--sp-settings-shadow);
  outline: none;
}

.sp-confirm-title {
  margin: 0 0 8px;
  font-size: 16px;
  font-weight: 600;
}

.sp-confirm-message {
  margin: 0;
  color: var(--sp-text-muted);
  font-size: 13px;
  line-height: 1.6;
  word-break: break-word;
}

.sp-confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 20px;
}

/* ── 轻提示 ─────────────────────────────────────────────────────────── */

.sp-toasts {
  position: fixed;
  left: 50%;
  bottom: max(26px, env(safe-area-inset-bottom, 0px));
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  transform: translateX(-50%);
  pointer-events: none;
}

.sp-toast {
  padding: 8px 16px;
  border-radius: 999px;
  background: var(--sp-text);
  color: var(--sp-surface);
  font-size: 13px;
  box-shadow: 0 8px 24px rgba(16, 24, 40, 0.3);
  animation: sp-toast-in 0.16s ease-out;
}

.sp-toast-error {
  background: var(--sp-danger);
  color: var(--sp-danger-contrast);
}

.sp-toast-success {
  background: var(--sp-success);
  color: #ffffff;
}

@keyframes sp-toast-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* ── 登录界面 ───────────────────────────────────────────────────────── */

.sp-login-root {
  position: fixed;
  inset: 0;
  z-index: 2147483000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  overflow-y: auto;
  background: var(--sp-bg);
  color: var(--sp-text);
  font-family: var(--sp-font);
  font-size: 14px;
  line-height: 1.5;
}

.sp-login-card {
  width: min(400px, 100%);
  padding: 30px 28px 26px;
  border: 1px solid var(--sp-border);
  border-radius: 18px;
  background: var(--sp-surface);
  box-shadow: var(--sp-shadow);
}

.sp-login-brand {
  display: inline-block;
  margin-bottom: 18px;
  padding: 3px 10px;
  border: 1px solid var(--sp-border);
  border-radius: 999px;
  background: var(--sp-surface-2);
  color: var(--sp-text-muted);
  font-size: 12px;
  letter-spacing: 0.08em;
}

.sp-login-title {
  margin: 0 0 8px;
  font-size: 22px;
  font-weight: 650;
}

.sp-login-desc {
  margin: 0 0 20px;
  color: var(--sp-text-muted);
  font-size: 13px;
}

.sp-login-label {
  display: block;
  margin-bottom: 6px;
  font-size: 13px;
  font-weight: 500;
}

.sp-login-input {
  min-height: 38px;
  font-size: 14px;
}

.sp-login-form {
  display: block;
}

.sp-login-error {
  margin: 10px 0 0;
  padding: 8px 10px;
  border: 1px solid var(--sp-danger);
  border-radius: var(--sp-radius-sm);
  background: color-mix(in srgb, var(--sp-danger) 10%, transparent);
  color: var(--sp-danger);
  font-size: 12px;
}

.sp-login-submit {
  width: 100%;
  min-height: 38px;
  margin-top: 16px;
  font-size: 14px;
}

.sp-login-hint {
  margin: 16px 0 0;
  color: var(--sp-text-muted);
  font-size: 12px;
  text-align: center;
}

.sp-visually-hidden {
  position: absolute !important;
  width: 1px !important;
  height: 1px !important;
  padding: 0 !important;
  margin: -1px !important;
  overflow: hidden !important;
  clip: rect(0 0 0 0) !important;
  white-space: nowrap !important;
  border: 0 !important;
}

/* ── 移动端与动效 ───────────────────────────────────────────────────── */

@media (max-width: 760px) {
  .sp-modal-layer {
    padding: 0;
    align-items: stretch;
  }

  .sp-dialog {
    width: 100vw;
    height: 100vh;
    height: 100dvh;
    max-height: none;
    border: 0;
    border-radius: 0;
  }

  .sp-dialog-body {
    flex-direction: column;
  }

  .sp-tabs {
    flex: 0 0 auto;
    flex-direction: row;
    gap: 6px;
    padding: 10px 12px;
    overflow-x: auto;
    overflow-y: hidden;
    border-right: 0;
    border-bottom: 1px solid var(--sp-border);
  }

  .sp-tab {
    flex: 0 0 auto;
    white-space: nowrap;
    padding: 7px 12px;
  }

  .sp-content {
    padding: 16px 16px 32px;
  }

  .sp-plugin-row {
    grid-template-columns: 20px 24px minmax(0, 1fr);
    gap: 8px;
    padding: 10px;
  }

  .sp-kv {
    grid-template-columns: 96px minmax(0, 1fr);
  }

  .sp-fab {
    right: max(14px, env(safe-area-inset-right, 0px));
    top: max(14px, env(safe-area-inset-top, 0px));
    min-width: 44px;
    min-height: 44px;
  }

  .sp-login-card {
    padding: 24px 20px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .sp-fab,
  .sp-toast,
  .sp-switch-slider,
  .sp-switch-slider::after,
  .sp-plugin-row {
    transition: none;
    animation: none;
  }
}
`;

interface StyleRecord {
  element: HTMLStyleElement;
  count: number;
}

const styleRecords = new Map<Document, StyleRecord>();

/** 获取注入到文档中的样式表（引用计数），首次调用时创建。 */
export function acquireStyles(doc: Document = document): void {
  const existing = styleRecords.get(doc);
  if (existing) {
    existing.count += 1;
    return;
  }
  const found = doc.getElementById(STYLE_ID);
  const element = found instanceof HTMLStyleElement ? found : doc.createElement('style');
  if (!(found instanceof HTMLStyleElement)) {
    element.id = STYLE_ID;
    element.textContent = UI_STYLE_TEXT;
    const head = doc.head ?? doc.documentElement;
    head.insertBefore(element, head.firstChild);
  }
  styleRecords.set(doc, { element, count: 1 });
}

/** 释放样式表引用；引用归零时从文档中移除。 */
export function releaseStyles(doc: Document = document): void {
  const record = styleRecords.get(doc);
  if (!record) return;
  record.count -= 1;
  if (record.count > 0) return;
  styleRecords.delete(doc);
  record.element.remove();
}
