import type { Barcode, CodeFormat } from './index.mjs';
interface Evidence { ids: Set<number>; groups: number; raw: number; strong: number; time: number; epoch: number }
export declare function confirmEvidence(previous: Evidence | null | undefined, result: Barcode, now: number, epoch: number, format?: CodeFormat, checkDigit?: boolean, windowMs?: number): { record: Evidence | null; confirmed: boolean };
