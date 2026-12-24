export type RefusalReason = 'attack' | 'no_food' | 'unchecked';
export type SafetyStats = { checks: number; refused: number; attack: number; no_food: number; unchecked: number; refusedRate: number | null; backupRate: number | null; p50: number | null; p95: number | null; p99: number | null; costPer1k: number | null };
/** One bucket of the chart: a UTC day, or a UTC hour in the 24h window. */
export type SafetyBucket = SafetyStats & { date: string };
export interface SafetyText { id: string; at: string; text: string; reason: RefusalReason | null; score: number | null }
export interface SafetyReport { current: SafetyStats; previous: SafetyStats; series: SafetyBucket[]; refused: SafetyText[]; letIn: SafetyText[] }
