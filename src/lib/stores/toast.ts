import { writable } from 'svelte/store';

export interface Toast {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

let nextId = 0;
let dismissTimer: ReturnType<typeof setTimeout> | null = null;

function createToastStore() {
  const { subscribe, update } = writable<Toast[]>([]);

  return {
    subscribe,
    add(message: string, type: 'success' | 'error' | 'info' = 'success', duration = 2000) {
      const id = nextId++;
      if (dismissTimer) clearTimeout(dismissTimer);
      update(() => [{ id, message, type }]);
      dismissTimer = setTimeout(() => {
        update((toasts) => toasts.filter((t) => t.id !== id));
        dismissTimer = null;
      }, duration);
    },
    remove(id: number) {
      if (dismissTimer) clearTimeout(dismissTimer);
      dismissTimer = null;
      update((toasts) => toasts.filter((t) => t.id !== id));
    },
    success(msg: string, duration?: number) { this.add(msg, 'success', duration); },
    error(msg: string, duration?: number) { this.add(msg, 'error', duration); },
    info(msg: string, duration?: number) { this.add(msg, 'info', duration ?? 3500); }
  };
}

export const toast = createToastStore();
