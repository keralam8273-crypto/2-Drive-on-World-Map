export type NetworkTaskCategory = 'overpass' | 'tiles' | 'elevation' | 'geocode' | 'download';
export type NetworkTaskStatus = 'active' | 'done' | 'error';

export interface NetworkTaskSnapshot {
  id: number;
  url: string;
  hostLabel: string;
  category: NetworkTaskCategory;
  status: NetworkTaskStatus;
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  speedBps: number;
  detail?: string;
  startedAt: number;
  updatedAt: number;
  errorMessage?: string;
}

export interface BuildStageSnapshot {
  id: 'terrain' | 'roads' | 'buildings' | 'foliage' | 'traffic';
  label: string;
  percent: number;
  status: 'pending' | 'active' | 'done';
  detail?: string;
}

export interface RenderPipelineSnapshot {
  active: boolean;
  title: string;
  overallPercent: number;
  currentStageLabel: string;
  stages: BuildStageSnapshot[];
  fps: number;
  frameTimeMs: number;
  chunkRevealPct: number;
}

export interface ActivitySnapshot {
  tasks: NetworkTaskSnapshot[];
  activeCount: number;
  currentSpeedBps: number;
  totalSessionBytes: number;
  render: RenderPipelineSnapshot;
}

const DEFAULT_STAGES: BuildStageSnapshot[] = [
  { id: 'terrain', label: 'Elevation & Terrain Mesh', percent: 100, status: 'done' },
  { id: 'roads', label: 'Roads, Shields & Signals', percent: 100, status: 'done' },
  { id: 'buildings', label: 'Buildings & Compound Walls', percent: 100, status: 'done' },
  { id: 'foliage', label: 'Trees, Coast & Props', percent: 100, status: 'done' },
  { id: 'traffic', label: 'Traffic & Place Signs', percent: 100, status: 'done' },
];

let nextTaskId = 1;
const tasksMap = new Map<number, NetworkTaskSnapshot>();
const recentByteSamples: { ts: number; bytes: number }[] = [];
let totalSessionBytes = 0;

let renderState: RenderPipelineSnapshot = {
  active: false,
  title: '3D Scene Ready',
  overallPercent: 100,
  currentStageLabel: 'Ready',
  stages: DEFAULT_STAGES.map((s) => ({ ...s })),
  fps: 60,
  frameTimeMs: 16,
  chunkRevealPct: 100,
};

type Listener = () => void;
const listeners = new Set<Listener>();
let notifyTimer: number | null = null;
let cachedSnapshot: ActivitySnapshot | null = null;

function flushNotify(): void {
  notifyTimer = null;
  cachedSnapshot = null;
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  }
}

function scheduleNotify(immediate = false): void {
  cachedSnapshot = null;
  if (immediate) {
    if (notifyTimer !== null) {
      window.clearTimeout(notifyTimer);
      notifyTimer = null;
    }
    flushNotify();
    return;
  }
  if (notifyTimer === null) {
    notifyTimer = window.setTimeout(flushNotify, 140);
  }
}

function parseHostLabel(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname;
  } catch {
    return url.slice(0, 36);
  }
}

function pruneByteSamples(now: number): number {
  const cutoff = now - 2200;
  while (recentByteSamples.length > 0 && recentByteSamples[0].ts < cutoff) {
    recentByteSamples.shift();
  }
  if (recentByteSamples.length === 0) return 0;
  let sum = 0;
  for (const s of recentByteSamples) sum += s.bytes;
  const spanSec = Math.max(0.65, (now - recentByteSamples[0].ts) / 1000);
  return sum / spanSec;
}

function trimTasksHistory(): void {
  if (tasksMap.size <= 24) return;
  const finished = Array.from(tasksMap.values())
    .filter((t) => t.status !== 'active')
    .sort((a, b) => a.updatedAt - b.updatedAt);
  for (const t of finished) {
    if (tasksMap.size <= 18) break;
    tasksMap.delete(t.id);
  }
}

export function reportNetworkBytes(deltaBytes: number): void {
  if (!Number.isFinite(deltaBytes) || deltaBytes <= 0) return;
  const now = performance.now();
  totalSessionBytes += deltaBytes;
  recentByteSamples.push({ ts: now, bytes: deltaBytes });
  pruneByteSamples(now);
}

export function startNetworkTask(
  url: string,
  category: NetworkTaskCategory,
  detail?: string,
  totalBytes = 0,
): number {
  const now = Date.now();
  const id = nextTaskId++;
  tasksMap.set(id, {
    id,
    url,
    hostLabel: parseHostLabel(url),
    category,
    status: 'active',
    loadedBytes: 0,
    totalBytes,
    percent: totalBytes > 0 ? 1 : 0,
    speedBps: 0,
    detail,
    startedAt: now,
    updatedAt: now,
  });
  trimTasksHistory();
  scheduleNotify();
  return id;
}

export function updateNetworkTask(
  id: number,
  loadedBytes: number,
  totalBytes?: number,
  detail?: string,
  explicitPercent?: number,
): void {
  const task = tasksMap.get(id);
  if (!task) return;
  const now = Date.now();
  const prevLoaded = task.loadedBytes;
  const delta = Math.max(0, loadedBytes - prevLoaded);
  if (delta > 0) reportNetworkBytes(delta);

  task.loadedBytes = Math.max(task.loadedBytes, loadedBytes);
  if (totalBytes !== undefined && totalBytes > 0) {
    task.totalBytes = totalBytes;
  }
  if (detail !== undefined) {
    task.detail = detail;
  }
  const elapsedSec = Math.max(0.25, (now - task.startedAt) / 1000);
  task.speedBps = task.loadedBytes / elapsedSec;
  if (explicitPercent !== undefined) {
    task.percent = Math.max(0, Math.min(100, Math.round(explicitPercent)));
  } else if (task.totalBytes > 0) {
    task.percent = Math.max(0, Math.min(99, Math.round((task.loadedBytes / task.totalBytes) * 100)));
  }
  task.updatedAt = now;
  scheduleNotify();
}

export function completeNetworkTask(id: number, finalBytes?: number, detail?: string): void {
  const task = tasksMap.get(id);
  if (!task) return;
  const now = Date.now();
  if (finalBytes !== undefined && finalBytes > task.loadedBytes) {
    reportNetworkBytes(finalBytes - task.loadedBytes);
    task.loadedBytes = finalBytes;
  }
  if (task.totalBytes < task.loadedBytes) {
    task.totalBytes = task.loadedBytes;
  }
  const elapsedSec = Math.max(0.2, (now - task.startedAt) / 1000);
  task.speedBps = task.loadedBytes / elapsedSec;
  task.status = 'done';
  task.percent = 100;
  if (detail !== undefined) task.detail = detail;
  task.updatedAt = now;
  trimTasksHistory();
  scheduleNotify();
}

export function failNetworkTask(id: number, errorMessage: string): void {
  const task = tasksMap.get(id);
  if (!task) return;
  task.status = 'error';
  task.errorMessage = errorMessage;
  task.updatedAt = Date.now();
  trimTasksHistory();
  scheduleNotify();
}

export async function readResponseTextTracked(
  response: Response,
  taskId: number,
  detail?: string,
): Promise<string> {
  const contentLen = Number(response.headers.get('content-length') || '0');
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    completeNetworkTask(taskId, text.length, detail);
    return text;
  }

  const chunks: Uint8Array[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      updateNetworkTask(taskId, loaded, contentLen > 0 ? contentLen : loaded * 1.15, detail);
    }
  }

  const combined = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    combined.set(c, offset);
    offset += c.byteLength;
  }
  const decoded = new TextDecoder('utf-8').decode(combined);
  completeNetworkTask(taskId, loaded, detail);
  return decoded;
}

export async function readResponseBlobTracked(
  response: Response,
  taskId: number,
  detail?: string,
): Promise<Blob> {
  const contentLen = Number(response.headers.get('content-length') || '0');
  const reader = response.body?.getReader();
  if (!reader) {
    const blob = await response.blob();
    completeNetworkTask(taskId, blob.size, detail);
    return blob;
  }

  const chunks: BlobPart[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value as unknown as BlobPart);
      loaded += value.byteLength;
      updateNetworkTask(taskId, loaded, contentLen > 0 ? contentLen : loaded * 1.1, detail);
    }
  }
  const mime = response.headers.get('content-type') || 'application/octet-stream';
  const blob = new Blob(chunks, { type: mime });
  completeNetworkTask(taskId, blob.size || loaded, detail);
  return blob;
}

export function beginBuildPipeline(title: string): void {
  renderState = {
    ...renderState,
    active: true,
    title,
    overallPercent: 5,
    currentStageLabel: 'Sampling elevation & terrain...',
    stages: [
      { id: 'terrain', label: 'Elevation & Terrain Mesh', percent: 10, status: 'active' },
      { id: 'roads', label: 'Roads, Shields & Signals', percent: 0, status: 'pending' },
      { id: 'buildings', label: 'Buildings & Compound Walls', percent: 0, status: 'pending' },
      { id: 'foliage', label: 'Trees, Coast & Props', percent: 0, status: 'pending' },
      { id: 'traffic', label: 'Traffic & Place Signs', percent: 0, status: 'pending' },
    ],
  };
  scheduleNotify(true);
}

export function updateBuildStage(
  stageId: BuildStageSnapshot['id'],
  percent: number,
  status: BuildStageSnapshot['status'],
  detail?: string,
): void {
  const nextStages = renderState.stages.map((s) =>
    s.id === stageId ? { ...s, percent: Math.max(0, Math.min(100, Math.round(percent))), status, detail } : s,
  );
  const sum = nextStages.reduce((acc, s) => acc + s.percent, 0);
  const overall = Math.round(sum / nextStages.length);
  const activeStage = nextStages.find((s) => s.status === 'active') ?? nextStages[nextStages.length - 1];
  renderState = {
    ...renderState,
    active: overall < 100,
    overallPercent: overall,
    currentStageLabel: detail || activeStage.label,
    stages: nextStages,
  };
  scheduleNotify();
}

export function finishBuildPipeline(): void {
  renderState = {
    ...renderState,
    active: false,
    overallPercent: 100,
    currentStageLabel: '3D Scene Rendered',
    stages: renderState.stages.map((s) => ({ ...s, percent: 100, status: 'done' })),
  };
  scheduleNotify(true);
}

let lastFramePushMs = 0;
export function updateFrameMetrics(fps: number, frameTimeMs: number, chunkRevealPct: number): void {
  const now = performance.now();
  const prevReveal = renderState.chunkRevealPct;
  renderState = {
    ...renderState,
    fps: Math.max(1, Math.round(fps)),
    frameTimeMs: Math.round(frameTimeMs * 10) / 10,
    chunkRevealPct: Math.max(0, Math.min(100, Math.round(chunkRevealPct))),
  };
  if (now - lastFramePushMs > 650 || Math.abs(prevReveal - renderState.chunkRevealPct) >= 15) {
    lastFramePushMs = now;
    scheduleNotify();
  }
}

export function formatTransferSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 512) return '0 KB/s';
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
  return `${Math.round(bps / 1024)} KB/s`;
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function getActivitySnapshot(): ActivitySnapshot {
  if (cachedSnapshot) return cachedSnapshot;
  const speed = pruneByteSamples(performance.now());
  const tasks = Array.from(tasksMap.values()).sort((a, b) => {
    if (a.status === 'active' && b.status !== 'active') return -1;
    if (b.status === 'active' && a.status !== 'active') return 1;
    return b.updatedAt - a.updatedAt;
  });
  const activeCount = tasks.filter((t) => t.status === 'active').length;
  cachedSnapshot = {
    tasks: tasks.slice(0, 14),
    activeCount,
    currentSpeedBps: speed,
    totalSessionBytes,
    render: {
      ...renderState,
      stages: renderState.stages.map((s) => ({ ...s })),
    },
  };
  return cachedSnapshot;
}

export function subscribeActivityTracker(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
