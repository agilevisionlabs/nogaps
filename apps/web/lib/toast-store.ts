export type ToastVariant = 'error' | 'info' | 'loading' | 'success';

export interface ToastAction {
  label: string;
  onClick: () => void | Promise<void>;
}

export interface ToastOptions {
  id?: string;
  variant: ToastVariant;
  title: string;
  description?: string;
  action?: ToastAction;
  /** Auto-dismiss delay in ms. Pass `null` to keep persistent until dismissed. */
  duration?: number | null;
}

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  title: string;
  description?: string;
  action?: ToastAction;
  duration: number | null;
}

export const MAX_VISIBLE_TOASTS = 3;

const DEFAULT_DURATIONS: Record<ToastVariant, number | null> = {
  error: null,
  loading: null,
  info: 4000,
  success: 3500,
};

type Listener = () => void;

let toasts: ToastItem[] = [];
let nextToastSeq = 1;
const listeners = new Set<Listener>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

function clearTimer(id: string) {
  const existing = timers.get(id);
  if (existing) {
    clearTimeout(existing);
    timers.delete(id);
  }
}

function scheduleDismiss(item: ToastItem) {
  clearTimer(item.id);
  if (item.duration !== null && item.duration > 0) {
    const timer = setTimeout(() => {
      dismissToast(item.id);
    }, item.duration);
    timers.set(item.id, timer);
  }
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getToastsSnapshot(): readonly ToastItem[] {
  return toasts;
}

export function showToast(options: ToastOptions): string {
  const id = options.id ?? `toast-${nextToastSeq++}`;
  const duration =
    options.duration !== undefined
      ? options.duration
      : DEFAULT_DURATIONS[options.variant];

  const nextItem: ToastItem = {
    id,
    variant: options.variant,
    title: options.title,
    description: options.description,
    action: options.action,
    duration,
  };

  const withoutExisting = toasts.filter((item) => item.id !== id);
  const combined = [...withoutExisting, nextItem];

  // Keep only the most recent MAX_VISIBLE_TOASTS items visible
  if (combined.length > MAX_VISIBLE_TOASTS) {
    const evicted = combined.slice(0, combined.length - MAX_VISIBLE_TOASTS);
    for (const item of evicted) {
      clearTimer(item.id);
    }
    toasts = combined.slice(combined.length - MAX_VISIBLE_TOASTS);
  } else {
    toasts = combined;
  }

  scheduleDismiss(nextItem);
  emit();
  return id;
}

export function dismissToast(id: string): void {
  clearTimer(id);
  const next = toasts.filter((item) => item.id !== id);
  if (next.length === toasts.length) return;
  toasts = next;
  emit();
}

export function dismissLatestToast(): void {
  if (toasts.length === 0) return;
  const latest = toasts[toasts.length - 1];
  if (latest) {
    dismissToast(latest.id);
  }
}

export function clearToasts(): void {
  for (const id of timers.keys()) {
    clearTimer(id);
  }
  if (toasts.length === 0) return;
  toasts = [];
  emit();
}

type VariantToastInput = Omit<ToastOptions, 'variant'>;

export const toast = {
  error: (input: VariantToastInput) =>
    showToast({ ...input, variant: 'error' }),
  info: (input: VariantToastInput) => showToast({ ...input, variant: 'info' }),
  loading: (input: VariantToastInput) =>
    showToast({ ...input, variant: 'loading' }),
  success: (input: VariantToastInput) =>
    showToast({ ...input, variant: 'success' }),
  dismiss: dismissToast,
  dismissLatest: dismissLatestToast,
  clear: clearToasts,
};
