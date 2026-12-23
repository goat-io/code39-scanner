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
export declare class Code39Scanner {
  constructor(options: ScannerOptions);
  get running(): boolean;
  get results(): readonly Barcode[];
  get camera(): MediaStreamTrack | null;
  start(): Promise<void>;
  stop(): void;
  clear(): void;
  dispose(): void;
  setTorch(enabled: boolean): Promise<void>;
  setZoom(value: number): Promise<number>;
}
export declare function createScanner(options: ScannerOptions): Code39Scanner;
export declare function scanImage(image: HTMLImageElement | HTMLCanvasElement | ImageBitmap, options?: ImageOptions): Promise<Barcode[]>;
