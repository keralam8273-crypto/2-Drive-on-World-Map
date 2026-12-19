export type AppLogLevel = 'info' | 'warn' | 'error';
export type AppLogCategory = 'system' | 'network' | 'render' | 'physics' | 'cache';

export interface AppLogEntry {
  id: number;
  time: string;
  ts: number;
  level: AppLogLevel;
  category: AppLogCategory;
  message: string;
  detail?: string;
}

const MAX_LOG_ENTRIES = 160;
const entries: AppLogEntry[] = [];
const listeners = new Set<() => void>();
let nextId = 1;
let installedGlobalHandlers = false;

function formatNowTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function pushAppLog(
  level: AppLogLevel,
  category: AppLogCategory,
  message: string,
  detail?: string,
): void {
  const ts = Date.now();
  // Deduplicate rapid identical spam within 1.5s
  const last = entries[0];
  if (last && last.level === level && last.category === category && last.message === message && ts - last.ts < 1500) {
    return;
  }

  entries.unshift({
    id: nextId++,
    time: formatNowTime(ts),
    ts,
    level,
    category,
    message,
    detail,
  });

  if (entries.length > MAX_LOG_ENTRIES) {
    entries.length = MAX_LOG_ENTRIES;
  }

  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore subscriber failure
    }
  });
}

export function getAppLogs(): AppLogEntry[] {
  return [...entries];
}

export function getAppErrorCount(): number {
  let count = 0;
  for (const e of entries) {
    if (e.level === 'error') count += 1;
  }
  return count;
}

export function clearAppLogs(): void {
  entries.length = 0;
  listeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // Ignore subscriber failure
    }
  });
}

export function subscribeAppLogs(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function installGlobalErrorCapture(): void {
  if (installedGlobalHandlers || typeof window === 'undefined') return;
  installedGlobalHandlers = true;

  window.addEventListener('error', (event) => {
    pushAppLog(
      'error',
      'system',
      event.message || 'Unhandled runtime error',
      event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined,
    );
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Unhandled async promise rejection';
    pushAppLog('error', 'system', msg);
  });

  pushAppLog('info', 'system', '3D Earth & Street Engine initialized');
}
