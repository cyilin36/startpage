import { el } from '../../_shared/dom';
import type { SearchConfig } from './model';

const pad = (value: number) => String(value).padStart(2, '0');

export function createSearchHeader() {
  const name = el('div', 'search-name');
  const clock = el('div', 'search-clock');
  const time = el('time', 'search-time');
  const date = el('span', 'search-date');
  clock.append(time, date);
  let timer: number | undefined;

  function stop() {
    window.clearTimeout(timer);
    timer = undefined;
  }

  function update({ siteName, showClock, showSeconds, showDate }: SearchConfig) {
    stop();
    name.textContent = siteName;
    name.hidden = !siteName;
    clock.hidden = !showClock;
    date.hidden = !showDate;
    if (!showClock) return;

    function tick() {
      const now = new Date();
      const hoursMinutes = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
      time.textContent = showSeconds ? `${hoursMinutes}:${pad(now.getSeconds())}` : hoursMinutes;
      if (showDate) {
        const label = `${pad(now.getMonth() + 1)}-${pad(now.getDate())} 星期${'日一二三四五六'[now.getDay()]}`;
        if (date.textContent !== label) date.textContent = label;
      }
      const period = showSeconds ? 1000 : 60_000;
      timer = window.setTimeout(tick, period - (now.getTime() % period));
    }
    tick();
  }

  return { name, clock, update, stop };
}
