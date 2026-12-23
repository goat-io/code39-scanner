import { confirmEvidence } from './temporal.mjs';

export type CodeFormat = 'inventory' | 'standard';
export type Resolution = 'auto' | 700 | 1080 | 1440 | 1920;
export interface BarcodeRegion {
  cx: number; cy: number; width: number; height: number; theta: number; rank: number;
}
export interface Barcode extends BarcodeRegion {
  value: string; score: number; min: number; margin: number;
  source: 'direct' | 'fusion' | 'photo'; evidence: number[];
  reduced?: boolean; elastic?: boolean;
}
export interface ScanFrame {
  codes: ReadonlyArray<Barcode & { confirmed: boolean }>;
  width: number; height: number; decodeMs: number; totalMs: number; engine: string; brightness?: number;
}
export interface ScannerOptions {
  video: HTMLVideoElement;
  format?: CodeFormat;
  checkDigit?: boolean;
  distance?: 'auto' | 'close';
  resolution?: Resolution;
  autoZoom?: boolean;
  deviceId?: string;
  onScan?: (codes: readonly Barcode[]) => void;
  onFrame?: (frame: ScanFrame) => void;
  onError?: (error: Error) => void;
  /** Override when the host bundler requires a custom worker entry. */
  workerFactory?: () => Worker;
}
export interface ImageOptions {
  format?: CodeFormat; checkDigit?: boolean; resolution?: number;
  workerFactory?: () => Worker;
}
type Evidence = { ids: Set<number>; groups: number; raw: number; strong: number; time: number; epoch: number };
type WorkerResult = {
  results?: Barcode[]; candidates?: BarcodeRegion[]; width: number; height: number; brightness?: number;
  ms: number; engine: string; epoch: number; tracked?: boolean; needsFull?: boolean; error?: string;
};
type Range = { min: number; max: number; step?: number };
type CameraCapabilities = MediaTrackCapabilities & { zoom?: Range; torch?: boolean; focusMode?: string[] };
type CameraSettings = MediaTrackSettings & { zoom?: number };
type CameraControls = MediaTrackConstraintSet & { zoom?: number; torch?: boolean; focusMode?: string };
type Zoom = { base: number; min: number; max: number; step: number; current: number };
type ZoomTarget = BarcodeRegion & { n: number };

function defaultWorker(): Worker {
  return new Worker(new URL('./worker.mjs', import.meta.url), { type: 'module' });
}
function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');
  return ctx;
}
function resize(canvas: HTMLCanvasElement, w: number, h: number): void {
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
}
function errorOf(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** Each instance owns a camera stream and one worker. UI is entirely caller-owned. */
export class Code39Scanner {
  private readonly options: ScannerOptions;
  private readonly video: HTMLVideoElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly crop: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly cropCtx: CanvasRenderingContext2D;
  private worker: Worker | null = null;
  private stream: MediaStream | null = null;
  private active = false;
  private starting = false;
  private busy = false;
  private disposed = false;
  private generation = 0;
  private epoch = 0;
  private timer = 0;
  private callback = 0;
  private lastVideoTime = -1;
  private lastFull = 0;
  private cropStreak = 0;
  private avgFrameMs = 0;
  private searchPulse = 0;
  private pendingRoi: { x: number; y: number; fullW: number; fullH: number } | null = null;
  private captureTime = 0;
  private autoRes = 1440;
  private emptyFrames = 0;
  private strongFrames = 0;
  private cropTracks: Barcode[] = [];
  private trackW = 0;
  private trackH = 0;
  private readonly seen = new Map<string, Barcode>();
  private readonly votes = new Map<string, Evidence>();
  private zoom: Zoom | null = null;
  private zoomTarget: ZoomTarget | null = null;
  private zoomBusy = false;
  private lastZoom = 0;
  private lastCandidate = 0;
  private autoZoom: boolean;

  constructor(options: ScannerOptions) {
    this.options = { ...options };
    this.video = options.video;
    this.canvas = document.createElement('canvas');
    this.crop = document.createElement('canvas');
    this.ctx = context(this.canvas);
    this.cropCtx = context(this.crop);
    this.autoZoom = options.autoZoom ?? true;
    this.video.addEventListener('resize', this.invalidate);
  }

  get running(): boolean { return this.active; }
  get results(): readonly Barcode[] { return [...this.seen.values()]; }
  get camera(): MediaStreamTrack | null { return this.stream?.getVideoTracks()[0] ?? null; }

  private invalidate = (): void => {
    this.epoch++;
    this.lastFull = 0;
    this.cropStreak = 0;
    this.searchPulse = 0;
    this.pendingRoi = null;
    this.cropTracks = [];
    this.votes.clear();
    this.zoomTarget = null;
  };

  async start(): Promise<void> {
    if (this.disposed) throw new Error('Scanner has been disposed.');
    if (this.active || this.starting) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera requires a secure browser context (HTTPS or localhost).');
    const ticket = ++this.generation;
    this.starting = true;
    try {
      const closeMode = this.options.distance === 'close';
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { ...(this.options.deviceId ? { deviceId: { exact: this.options.deviceId } } : { facingMode: { ideal: 'environment' } }),
          width: { ideal: closeMode ? 1280 : 1920 }, height: { ideal: closeMode ? 960 : 1440 }, frameRate: { ideal: 30 } }, audio: false
      });
      if (ticket !== this.generation) { stream.getTracks().forEach(t => t.stop()); return; }
      this.stream = stream;
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.srcObject = stream;
      await this.video.play();
      if (ticket !== this.generation) return;
      const track = stream.getVideoTracks()[0]!;
      const caps = track.getCapabilities?.() as CameraCapabilities | undefined;
      const settings = track.getSettings?.() as CameraSettings | undefined;
      if (caps?.zoom && caps.zoom.max > caps.zoom.min) {
        const base = settings?.zoom ?? caps.zoom.min;
        this.zoom = { base, current: base, min: caps.zoom.min, max: Math.max(base, Math.min(4, caps.zoom.max)), step: caps.zoom.step || .1 };
      }
      if (caps?.focusMode?.includes('continuous')) {
        try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as CameraControls] }); } catch { /* Optional camera capability. */ }
      }
      if (ticket !== this.generation) return;
      this.worker = (this.options.workerFactory ?? defaultWorker)();
      this.worker.onmessage = ({ data }: MessageEvent<WorkerResult>) => {
        this.busy = false;
        if (data.epoch !== this.epoch || !this.active) return;
        if (data.error) { this.invalidate(); this.options.onError?.(new Error(data.error)); return; }
        this.handle(data);
      };
      this.worker.onerror = e => { this.stop(); this.options.onError?.(new Error(e.message || 'Scanner worker failed.')); };
      this.invalidate();
      this.autoRes = this.options.distance === 'close' ? 700 : 1440;
      this.emptyFrames = this.strongFrames = this.cropStreak = this.avgFrameMs = 0;
      this.lastCandidate = performance.now();
      this.active = true;
      this.loop();
    } catch (error) {
      if (ticket === this.generation) this.stop();
      throw errorOf(error);
    } finally { if (ticket === this.generation) this.starting = false; }
  }

  stop(): void {
    this.generation++;
    this.starting = this.active = this.busy = false;
    window.clearTimeout(this.timer);
    if (this.callback && this.video.cancelVideoFrameCallback) this.video.cancelVideoFrameCallback(this.callback);
    this.callback = this.timer = 0;
    this.lastVideoTime = -1;
    this.worker?.terminate();
    this.worker = null;
    this.stream?.getTracks().forEach(t => t.stop());
    if (this.video.srcObject === this.stream) this.video.srcObject = null;
    this.stream = null;
    this.zoom = null;
    this.zoomBusy = false;
    this.invalidate();
  }

  /** Clear session deduplication so the same label can be accepted again. */
  clear(): void { this.seen.clear(); this.invalidate(); }

  dispose(): void {
    this.stop();
    this.disposed = true;
    this.video.removeEventListener('resize', this.invalidate);
  }

  async setTorch(enabled: boolean): Promise<void> {
    const track = this.camera;
    if (!track || !(track.getCapabilities?.() as CameraCapabilities)?.torch) throw new Error('Torch is not available.');
    await track.applyConstraints({ advanced: [{ torch: enabled } as CameraControls] });
    this.invalidate();
  }

  async setZoom(value: number): Promise<number> {
    if (!Number.isFinite(value)) throw new TypeError('Zoom must be finite.');
    const track = this.camera;
    if (!track || !this.zoom) throw new Error('Zoom is not available.');
    this.autoZoom = false;
    await track.applyConstraints({ advanced: [{ zoom: Math.min(this.zoom.max, Math.max(this.zoom.min, value)) } as CameraControls] });
    const actual = (track.getSettings() as CameraSettings).zoom;
    if (!Number.isFinite(actual)) throw new Error('Camera did not report zoom.');
    if (this.zoom && this.camera === track) { this.zoom.current = actual!; this.invalidate(); }
    return actual!;
  }

  private loop = (): void => {
    if (!this.active) return;
    try {
      if (!this.busy && this.video.readyState >= 2 && this.video.videoWidth && this.video.currentTime !== this.lastVideoTime) {
        this.lastVideoTime = this.video.currentTime;
        this.capture();
      }
    } catch (error) { this.stop(); this.options.onError?.(errorOf(error)); return; }
    if (this.video.requestVideoFrameCallback) this.callback = this.video.requestVideoFrameCallback(this.loop);
    else this.timer = window.setTimeout(this.loop, 24);
  };

  private capture(): void {
    const video = this.video, worker = this.worker!;
    const w = video.videoWidth, h = video.videoHeight;
    const max = typeof this.options.resolution === 'number' ? this.options.resolution : this.autoRes;
    const scale = Math.min(1, max / Math.max(w, h)), sw = Math.max(1, Math.round(w * scale)), sh = Math.max(1, Math.round(h * scale));
    const format = this.options.format ?? 'inventory', closeUp = this.options.distance === 'close';
    const now = performance.now();
    this.captureTime = now;
    const historyMs = Math.min(2500, Math.max(650, Math.round(this.avgFrameMs * 3)));
    // Cap per-frame work on live video so noisy/half-cut frames yield quickly to fresh camera frames.
    const budgetMs = this.avgFrameMs > 220 ? 220 : 180;
    const envelope = { width: sw, height: sh, mode: 'live', format, closeUp, epoch: this.epoch, historyMs, budgetMs };
    // Track crops between global scans even on slower phones where full frames exceed 150 ms.
    const cropBudgetMs = Math.max(200, this.avgFrameMs * 3);
    if (this.cropTracks.length && sw === this.trackW && sh === this.trackH && this.cropStreak < 3 && now - this.lastFull < cropBudgetMs) {
      const plans = this.cropTracks.map(track => {
        const u = Math.abs(Math.cos(track.theta)), v = Math.abs(Math.sin(track.theta));
        const padding = Math.min(52, Math.max(14, track.width * .12));
        const hw = (track.width * u + track.height * v) / 2 + padding;
        const hh = (track.width * v + track.height * u) / 2 + padding;
        const x = Math.max(0, Math.floor(track.cx - hw)), y = Math.max(0, Math.floor(track.cy - hh));
        return { x, y, w: Math.min(sw, Math.ceil(track.cx + hw)) - x, h: Math.min(sh, Math.ceil(track.cy + hh)) - y, track };
      }).filter(r => r.w > 0 && r.h > 0);
      if (plans.length === this.cropTracks.length && plans.reduce((sum, r) => sum + r.w * r.h, 0) < sw * sh * .55) {
        const regions = plans.map(r => {
          resize(this.crop, r.w, r.h);
          this.cropCtx.drawImage(video, r.x * w / sw, r.y * h / sh, r.w * w / sw, r.h * h / sh, 0, 0, r.w, r.h);
          return { ...r, rgba: this.cropCtx.getImageData(0, 0, r.w, r.h).data };
        });
        this.busy = true;
        this.cropStreak++;
        this.pendingRoi = null;
        worker.postMessage({ ...envelope, regions }, regions.map(r => r.rgba.buffer));
        return;
      }
    }
    // On slow devices, alternate a fast center-ROI search (~45% of pixels) with full-frame scans.
    const useCenterRoi = this.avgFrameMs > 220 && !this.cropTracks.length && (this.searchPulse++ % 2 === 1);
    if (useCenterRoi) {
      const rw = Math.max(64, Math.round(sw * .72)), rh = Math.max(64, Math.round(sh * .62));
      const rx = Math.floor((sw - rw) / 2), ry = Math.floor((sh - rh) / 2);
      resize(this.crop, rw, rh);
      this.cropCtx.drawImage(video, rx * w / sw, ry * h / sh, rw * w / sw, rh * h / sh, 0, 0, rw, rh);
      const rgba = this.cropCtx.getImageData(0, 0, rw, rh).data;
      this.busy = true;
      this.lastFull = now;
      this.cropStreak = 0;
      this.pendingRoi = { x: rx, y: ry, fullW: sw, fullH: sh };
      worker.postMessage({ ...envelope, width: rw, height: rh, rgba }, [rgba.buffer]);
      return;
    }
    resize(this.canvas, sw, sh);
    this.ctx.drawImage(video, 0, 0, sw, sh);
    const rgba = this.ctx.getImageData(0, 0, sw, sh).data;
    this.busy = true;
    this.lastFull = now;
    this.cropStreak = 0;
    this.pendingRoi = null;
    worker.postMessage({ ...envelope, rgba }, [rgba.buffer]);
  }

  private handle(data: WorkerResult): void {
    const roi = this.pendingRoi;
    this.pendingRoi = null;
    const frameW = roi ? roi.fullW : data.width;
    const frameH = roi ? roi.fullH : data.height;
    const shift = <T extends BarcodeRegion>(item: T): T => roi ? { ...item, cx: item.cx + roi.x, cy: item.cy + roi.y } : item;
    const unique = new Map<string, Barcode>();
    for (const raw of data.results ?? []) {
      const r = shift(raw);
      if ((unique.get(r.value)?.score ?? -1) < r.score) unique.set(r.value, r);
    }
    const current = [...unique.values()], accepted: Barcode[] = [];
    this.cropTracks = current.filter(r => r.source !== 'fusion');
    this.trackW = frameW; this.trackH = frameH;
    const now = performance.now();
    const frameMs = Math.max(0, now - this.captureTime);
    if (!data.tracked && !roi) this.avgFrameMs = this.avgFrameMs ? this.avgFrameMs * .7 + frameMs * .3 : frameMs;
    if (data.needsFull) { this.lastFull = 0; this.cropStreak = 0; }
    if (typeof this.options.resolution !== 'number') {
      const slowCap = this.avgFrameMs > 380 ? 540 : this.avgFrameMs > 240 ? 700 : this.avgFrameMs > 160 ? 1080 : 1920;
      const closeCap = this.avgFrameMs > 280 ? 540 : this.avgFrameMs > 180 ? 700 : 1080;
      if (!current.length) {
        this.emptyFrames++; this.strongFrames = 0;
        if (this.emptyFrames >= 4) this.autoRes = Math.min(this.options.distance === 'close' ? closeCap : 1920, slowCap);
      } else {
        this.emptyFrames = 0;
        const min = Math.min(frameW, frameH), first = current[0]!;
        if (this.options.distance !== 'close' && current.length === 1 && first.reduced && first.width > min * .40) {
          this.autoRes = 700; this.strongFrames = 0;
        } else if (this.options.distance !== 'close' && this.autoRes === 700 && (current.length > 1 || first.width < min * .32)) this.autoRes = Math.min(1440, slowCap);
        this.strongFrames = current.every(r => r.score > .84 && r.width > 150) ? this.strongFrames + 1 : 0;
        if (this.strongFrames >= 15 && this.autoRes !== 700) this.autoRes = Math.min(this.options.distance === 'close' ? 700 : 1440, slowCap);
      }
      if (this.autoRes > slowCap) this.autoRes = slowCap;
    }
    const voteWindow = Math.min(4000, Math.max(1400, Math.round(this.avgFrameMs * 4)));
    for (const r of current) {
      if (this.seen.has(r.value)) continue;
      const outcome = confirmEvidence(this.votes.get(r.value), r, now, this.epoch, this.options.format ?? 'inventory', !!this.options.checkDigit, voteWindow);
      if (outcome.record) this.votes.set(r.value, outcome.record);
      if (outcome.confirmed) { this.seen.set(r.value, r); accepted.push(r); }
    }
    for (const [value, vote] of this.votes) if (now - vote.time > voteWindow) this.votes.delete(value);
    this.options.onFrame?.({ codes: current.map(r => ({ ...r, confirmed: this.seen.has(r.value) })), width: frameW, height: frameH, decodeMs: data.ms, totalMs: frameMs, engine: data.engine, brightness: data.brightness });
    if (accepted.length) this.options.onScan?.(accepted);
    this.updateAutoZoom(current, roi ? { ...data, width: frameW, height: frameH, candidates: (data.candidates ?? []).map(shift) } : data);
  }

  private async applyAutoZoom(desired: number): Promise<void> {
    const z = this.zoom, track = this.camera;
    if (!z || !track || this.zoomBusy) return;
    const target = Math.max(z.min, Math.min(z.max, z.min + Math.round((desired - z.min) / z.step) * z.step));
    if (Math.abs(target - z.current) < Math.max(.05, z.step * .5)) return;
    this.zoomBusy = true; this.lastZoom = performance.now();
    try {
      await track.applyConstraints({ advanced: [{ zoom: target } as CameraControls] });
      if (this.zoom !== z) return;
      const actual = (track.getSettings() as CameraSettings).zoom;
      if (!Number.isFinite(actual) || Math.abs(actual! - z.current) < .02) { this.autoZoom = false; return; }
      z.current = actual!; this.invalidate();
    } catch { if (this.zoom === z) this.autoZoom = false; }
    finally { if (this.zoom === z) this.zoomBusy = false; }
  }
  private updateAutoZoom(current: Barcode[], data: WorkerResult): void {
    const z = this.zoom, now = performance.now();
    if (!z || !this.autoZoom || this.options.distance === 'close' || data.tracked || this.zoomBusy || now - this.lastZoom < 950) return;
    const w = data.width, h = data.height, min = Math.min(w, h);
    if (current.length > 1 || current.some(r => r.width > min * .55)) {
      this.zoomTarget = null; this.lastCandidate = now;
      if (z.current > z.base + .05) void this.applyAutoZoom(z.base);
      return;
    }
    if (current.length) { this.lastCandidate = now; this.zoomTarget = null; return; }
    const eligible = (data.candidates ?? []).filter(c => c.rank >= 12 && c.width / c.height >= 2.2 && c.width / c.height < 14 && c.width < min * .22 && c.width > min * .055 && Math.abs(c.cx - w / 2) < w * .32 && Math.abs(c.cy - h / 2) < h * .32);
    if (eligible.length !== 1) {
      this.zoomTarget = null;
      if (now - this.lastCandidate > 1600 && z.current > z.base + .05) void this.applyAutoZoom(z.base);
      return;
    }
    const c = eligible[0]!;
    this.lastCandidate = now;
    this.zoomTarget = this.zoomTarget && Math.hypot(c.cx - this.zoomTarget.cx, c.cy - this.zoomTarget.cy) < min * .08 ? { ...c, n: this.zoomTarget.n + 1 } : { ...c, n: 1 };
    if (this.zoomTarget.n >= 3) {
      const target = Math.min(z.max, z.base * 1.65, z.current * 1.18);
      if (target > z.current + .04) void this.applyAutoZoom(target);
      this.zoomTarget = null;
    }
  }
}

export function createScanner(options: ScannerOptions): Code39Scanner { return new Code39Scanner(options); }

/** One-shot image decoding. Single-frame results do not have live temporal confirmation. */
export async function scanImage(image: HTMLImageElement | HTMLCanvasElement | ImageBitmap, options: ImageOptions = {}): Promise<Barcode[]> {
  const w = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const h = 'naturalHeight' in image ? image.naturalHeight : image.height;
  if (!w || !h) throw new Error('Image must be loaded and non-empty.');
  const max = options.resolution ?? 1920;
  if (!Number.isFinite(max) || max < 64 || max > 4096) throw new RangeError('Resolution must be between 64 and 4096.');
  const scale = Math.min(1, max / Math.max(w, h));
  const canvas = document.createElement('canvas');
  resize(canvas, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
  const ctx = context(canvas);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const worker = (options.workerFactory ?? defaultWorker)(), format = options.format ?? 'inventory';
  try {
    return await new Promise<Barcode[]>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('Image decoding timed out.')), 15000);
      worker.onerror = e => { window.clearTimeout(timer); reject(new Error(e.message || 'Scanner worker failed.')); };
      worker.onmessage = ({ data }: MessageEvent<WorkerResult>) => {
        window.clearTimeout(timer);
        if (data.error) { reject(new Error(data.error)); return; }
        const unique = new Map<string, Barcode>();
        for (const r of data.results ?? []) {
          const outcome = confirmEvidence(null, r, performance.now(), 0, format, !!options.checkDigit);
          if (outcome.record?.groups && (unique.get(r.value)?.score ?? -1) < r.score) unique.set(r.value, { ...r, source: 'photo' });
        }
        resolve([...unique.values()]);
      };
      try { worker.postMessage({ rgba, width: canvas.width, height: canvas.height, mode: 'photo', format, epoch: 0 }, [rgba.buffer]); }
      catch (error) { window.clearTimeout(timer); reject(error); }
    });
  } finally { worker.terminate(); }
}
