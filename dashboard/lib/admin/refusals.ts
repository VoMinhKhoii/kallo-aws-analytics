import { sql, type SQL } from 'drizzle-orm';

/** Error codes of a text Kallo turned away on purpose: the pipeline working, not failing. `input_screen_unchecked` is a failure, so it is not here. */
export const REFUSED_CODES = ['non_food_input', 'input_screen_attack', 'input_screen_no_food'];
export const notRefused = (code: SQL) => sql`coalesce(${code}, '') NOT IN (${sql.join(REFUSED_CODES.map((c) => sql`${c}`), sql`, `)})`;
