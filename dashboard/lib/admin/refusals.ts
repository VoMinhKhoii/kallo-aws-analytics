import { sql, type SQL } from 'drizzle-orm';

/** Error codes of a text Kallo turned away on purpose: the pipeline working, not failing. `input_screen_unchecked` is a failure, so it is not here. */
const REFUSED_CODES = ['non_food_input', 'input_screen_attack', 'input_screen_no_food'];
const notRefused = (code: SQL) => sql`coalesce(${code}, '') NOT IN (${sql.join(REFUSED_CODES.map((c) => sql`${c}`), sql`, `)})`;
/** A request that really failed. `r` is its `pipeline_requests` row; replays and refusals are left out. */
export const failedRequest = (r: SQL) => sql`${r}.status='error' AND ${notRefused(sql`to_jsonb(${r})->>'error_code'`)} AND to_jsonb(${r})->>'replay_of_request_id' IS NULL`;
