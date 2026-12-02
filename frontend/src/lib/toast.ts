// Short messages that appear at the corner of the screen and go away by themselves.
export type Toast = { id: number; kind: 'success' | 'error' | 'info'; message: string };

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function publish(next: Toast[]): void {
  toasts = next;
  for (const listener of listeners) listener();
}

function show(kind: Toast['kind'], message: string): void {
  const id = nextId;
  nextId += 1;
  // The same message twice in a row is shown once.
  publish([...toasts.filter((item) => item.message !== message).slice(-3), { id, kind, message }]);
  window.setTimeout(() => toastStore.dismiss(id), kind === 'error' ? 9_000 : 5_000);
}

export const toastStore = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  get: (): Toast[] => toasts,
  dismiss(id: number): void {
    if (toasts.some((item) => item.id === id)) publish(toasts.filter((item) => item.id !== id));
  },
};

export const toast = {
  success: (message: string): void => show('success', message),
  error: (message: string): void => show('error', message),
  info: (message: string): void => show('info', message),
};