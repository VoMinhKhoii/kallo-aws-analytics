/** Bounded scalar metadata shared by both trace adapters. */
export const stageStatKeys = ['ingredientCount','matchedCount','unmatchedCount','mealItemCount','chunkCount','failedChunkCount','acceptedParts','failedParts','itemCount','isFood','mealSlot'] as const;
function named<T>(rows: T[]) {
  return rows.filter(row => row && typeof row === 'object' && 'n' in row && typeof row.n === 'string' && row.n.trim());
}
export function dishParts(parts: unknown[]) {
  return Math.max(1, named(parts).length);
}
export function stageStats(...payloads: unknown[]): Record<string, number | string | null> {
  const stats: Record<string, number | string | null> = {};
  for (const payload of payloads) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) continue;
    const data = payload as Record<string, unknown>;
    if (Array.isArray(data.dishes)) {
      const dishes = named(data.dishes);
      stats.mealItemCount = dishes.length;
      if (dishes.every(dish => Array.isArray(dish?.parts))) {
        stats.ingredientCount = dishes.reduce((sum, dish) => sum + dishParts(dish.parts), 0);
      }
    }
    if (Array.isArray(data.accepted) && data.accepted.every(Array.isArray)) {
      stats.acceptedParts = data.accepted.filter(pool => pool.length > 0).length;
    }
    if (Array.isArray(data.failures)) stats.failedParts = data.failures.length;
    const items = data.mealItems ?? data.items;
    if (Array.isArray(items)) {
      stats.mealItemCount = items.length;
      if (items.every(item => item && typeof item === 'object' && Array.isArray(item.ingredients))) {
        stats.ingredientCount = items.reduce((sum, item) => sum + item.ingredients.length, 0);
      }
    }
    for (const key of stageStatKeys) {
      const value = data[key];
      if (value === null || typeof value === 'number' && Number.isFinite(value) || typeof value === 'string' && value.length <= 128) stats[key] = value as number | string | null;
      else if (typeof value === 'boolean') stats[key] = String(value);
    }
  }
  return stats;
}
