export type RefusalReason = 'attack' | 'no_food' | 'unchecked';
/** One bucket of the chart: a UTC day, or a UTC hour in the 24h window. */
export interface SafetyBucket { date: string; checks: number; attack: number; no_food: number; unchecked: number; p50: number | null; p95: number | null; p99: number | null; backupRate: number | null; costPer1k: number | null; [key: string]: string | number | null }
export interface SafetyText { id: string; at: string; text: string; reason: RefusalReason | null; score: number | null }
export interface SafetySummary { checks: number; refused: number; refusedRate: number | null; p95: number | null; backupRate: number | null; costPer1k: number | null }
export interface SafetyReport { current: SafetySummary; previous: SafetySummary; series: SafetyBucket[]; refused: SafetyText[]; letIn: SafetyText[] }
