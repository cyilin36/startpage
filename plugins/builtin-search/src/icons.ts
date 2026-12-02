import { el } from '../../_shared/dom';
import { settingsFileSrc, type SettingsFileEntry } from '@shared';
import type { BuiltinSearchEngineId } from './model';

// 内联标识避免首页为加载引擎图标而访问第三方站点。
const marks: Record<BuiltinSearchEngineId | 'custom', string> = {
  google: '<path fill="#4285f4" d="M21.8 12.2c0-.7-.1-1.4-.2-2.1H12v4h5.5a4.7 4.7 0 0 1-2 3.1v2.6h3.3c1.9-1.8 3-4.4 3-7.6Z"/><path fill="#34a853" d="M12 22c2.7 0 5-.9 6.8-2.4l-3.3-2.6c-.9.6-2 .9-3.5.9a6 6 0 0 1-5.6-4.1H3v2.7A10 10 0 0 0 12 22Z"/><path fill="#fbbc05" d="M6.4 13.8a6 6 0 0 1 0-3.6V7.5H3a10 10 0 0 0 0 9l3.4-2.7Z"/><path fill="#ea4335" d="M12 6.1c1.5 0 2.8.5 3.8 1.5l2.9-2.9A9.7 9.7 0 0 0 12 2a10 10 0 0 0-9 5.5l3.4 2.7A6 6 0 0 1 12 6.1Z"/>',
  bing: '<path fill="#25c5e8" d="m5 2 5.2 1.8v11.7l-5.2 4Z"/><path fill="#0089ce" d="m5 19.5 5.2-4 5.4-2.2-3.4-1.6-1.1-4.4 7.8 3.3 1.5 4.1-10.2 7.1Z"/>',
  baidu: '<g fill="#5779ff"><ellipse cx="5" cy="10" rx="2.4" ry="3.3" transform="rotate(-22 5 10)"/><ellipse cx="10" cy="6" rx="2.4" ry="3.4"/><ellipse cx="16" cy="6.5" rx="2.3" ry="3.3" transform="rotate(18 16 6.5)"/><ellipse cx="20" cy="11" rx="2.1" ry="3" transform="rotate(25 20 11)"/><path d="M5.8 16.6c1.6-2.1 3.6-6 6.3-6s4.8 3.9 6.3 6.1c2.4 3.6-.5 5.1-3.5 4.3-2-.6-3.5-.6-5.6 0-3.3.9-5.6-1.1-3.5-4.4Z"/></g>',
  duckduckgo: '<circle cx="12" cy="12" r="10.5" fill="#de5833"/><path fill="white" d="M8 20c1.5-4.2.1-6.7-1.1-9.9-1-3.2.7-5.4 3.8-5.4 3 0 4.7 2.3 4.3 5.4l-2.8 2.5 1.6 7.9Z"/><circle cx="12.3" cy="8.2" r=".9" fill="#242424"/><path fill="#ffbd36" d="M11.6 10.6c2.2.5 3.5-.4 6.8-.5 1.6 0 1.8 1.1.5 1.7l-5.5 1.5c-1.7.4-2.6-1.2-1.8-2.7Z"/><path fill="#63b949" d="m8.5 15.2 3.1 1.3 2.8-1.2v3.5l-2.8-1.2L8.5 19Z"/>',
  custom: '<g fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></g>',
};

export function engineIcon(id: string, file?: SettingsFileEntry | null): HTMLSpanElement {
  const icon = el('span', 'engine-icon');
  icon.setAttribute('aria-hidden', 'true');
  const fallback = () => {
    const mark = Object.hasOwn(marks, id) ? marks[id as keyof typeof marks] : marks.custom;
    icon.innerHTML = `<svg viewBox="0 0 24 24">${mark}</svg>`;
  };
  if (file) {
    const image = el('img');
    image.alt = '';
    image.src = settingsFileSrc(file);
    image.addEventListener('error', fallback, { once: true });
    icon.append(image);
  } else fallback();
  return icon;
}
