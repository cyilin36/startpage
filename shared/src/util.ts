/** 通用工具函数。 */

/** 生成短 ID。不依赖 `crypto.randomUUID`，兼容非安全上下文。 */
export function uid(prefix = ''): string {
  const random = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `${prefix}${prefix ? '-' : ''}${time}${random}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export interface Throttled<Fn extends (...args: never[]) => void> {
  (...args: Parameters<Fn>): void;
  cancel(): void;
}

/** 首次调用立即执行，后续在窗口期内合并调用。 */
export function throttle<Fn extends (...args: never[]) => void>(fn: Fn, wait: number): Throttled<Fn> {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: Parameters<Fn> | null = null;

  const invoke = (args: Parameters<Fn>) => {
    last = Date.now();
    fn(...args);
  };

  const throttled = ((...args: Parameters<Fn>) => {
    const remaining = wait - (Date.now() - last);
    if (remaining <= 0) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      invoke(args);
      return;
    }
    pending = args;
    if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        if (pending) {
          const next = pending;
          pending = null;
          invoke(next);
        }
      }, remaining);
    }
  }) as Throttled<Fn>;

  throttled.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pending = null;
  };
  return throttled;
}

export interface Debounced<Fn extends (...args: never[]) => void> {
  (...args: Parameters<Fn>): void;
  cancel(): void;
}

export function debounce<Fn extends (...args: never[]) => void>(
  fn: Fn,
  wait: number,
): Debounced<Fn> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const debounced = ((...args: Parameters<Fn>) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, wait);
  }) as Debounced<Fn>;
  debounced.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return debounced;
}

/** 深拷贝可序列化数据。 */
export function deepClone<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 序列化字节数，用于校验配置体积。 */
export function byteSize(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return Infinity;
  }
}

/** 截断字符串并追加省略号。 */
export function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text;
}
