import type { BarcodeRegion, CodeFormat } from './index.mjs';
export interface DecodedBarcode extends BarcodeRegion {
  value: string; score: number; min: number; margin: number;
  start?: number; end?: number; reverse?: boolean; t?: number;
  elastic?: boolean; reduced?: boolean;
}
export interface EngineOptions {
  tracks?: DecodedBarcode[]; trackOnly?: boolean; format?: CodeFormat;
  adaptive?: boolean; closeUp?: boolean;
}
export declare function initSIMD(bytes?: BufferSource): Promise<boolean>;
export declare function engineType(): 'WASM SIMD' | 'JavaScript';
export declare function scanFrame(gray: Uint8Array, width: number, height: number, options?: EngineOptions): {
  results: DecodedBarcode[]; candidates: BarcodeRegion[]; tracked: boolean;
};
export declare function locate(gray: Uint8Array, width: number, height: number, threshold?: number, minTile?: number): BarcodeRegion[];
export declare function scanRegion(gray: Uint8Array, width: number, height: number, region: BarcodeRegion, seed?: DecodedBarcode | null, format?: CodeFormat, verifyOnly?: boolean): Omit<DecodedBarcode, keyof BarcodeRegion> | null;
export declare function extractProfile(gray: Uint8Array, width: number, height: number, region: BarcodeRegion, format?: CodeFormat): Float32Array;
export declare function decodeProfile(profile: Float32Array, seed?: DecodedBarcode | null, format?: CodeFormat, verifyOnly?: boolean): Omit<DecodedBarcode, keyof BarcodeRegion> | null;
export declare function decodeGeneral(profile: Float32Array): Omit<DecodedBarcode, keyof BarcodeRegion> | null;
export declare function decodeRegionProfile(profile: Float32Array, width: number, height: number, region: BarcodeRegion, seed?: DecodedBarcode | null, format?: CodeFormat, verifyOnly?: boolean): Omit<DecodedBarcode, keyof BarcodeRegion> | null;
