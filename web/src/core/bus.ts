/**
 * 跨插件事件总线。
 *
 * 插件通过 `ctx.bus` 拿到的是一层带清理登记的视图：插件卸载时核心统一退订，
 * 避免任何插件把监听器遗留在全局总线上。
 */
import type { EventBus } from '@shared';

type Listener = (payload: unknown) => void;

export class PluginEventBus {
  private readonly listeners = new Map<string, Set<Listener>>();

  on(event: string, listener: Listener): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return () => {
      const current = this.listeners.get(event);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0 && this.listeners.get(event) === current) {
        this.listeners.delete(event);
      }
    };
  }

  emit(event: string, payload?: unknown): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    for (const listener of [...set]) {
      try {
        listener(payload);
      } catch (error) {
        console.error(`[startpage] 插件事件处理异常（${event}）`, error);
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }

  /** 供插件使用的受控视图；每次订阅都会登记到 `register`，便于卸载时清理。 */
  scope(register: (unsubscribe: () => void) => void): EventBus {
    return {
      on: <T = unknown>(event: string, listener: (payload: T) => void): (() => void) => {
        const off = this.on(event, listener as Listener);
        register(off);
        return off;
      },
      emit: (event: string, payload?: unknown): void => {
        this.emit(event, payload);
      },
    };
  }
}
