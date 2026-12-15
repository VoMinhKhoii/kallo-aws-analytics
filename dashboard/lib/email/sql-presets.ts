import type { AudienceInput } from './input';

export interface SqlPreset { id: string; label: string; hint?: string; sql: string }

const live = `u.email IS NOT NULL AND u.email <> ''
  AND u.email_confirmed_at IS NOT NULL
  AND u.deleted_at IS NULL
  AND coalesce(u.is_anonymous, false) = false`;

const accounts = (where: string[] = [], joins: string[] = []) => `SELECT lower(u.email) AS email,
  CASE WHEN p.preferred_locale = 'vi' THEN 'vi' ELSE 'en' END AS locale,
  pp.display_name AS name,
  u.id AS user_id
FROM auth.users AS u
LEFT JOIN public.user_profiles AS p ON p.user_id = u.id
LEFT JOIN public.public_profiles AS pp ON pp.user_id = u.id${joins.map(j => `\n${j}`).join('')}
WHERE ${[live, ...where].join('\n  AND ')}
ORDER BY u.created_at`;

const mission = (status: 'pending' | 'failed' | 'completed') => accounts([
  `EXISTS (
    SELECT 1 FROM public.launch_missions AS m
    WHERE m.user_id = u.id
      AND m.kind = 'log_meals'
      AND m.status = '${status}'
  )`,
]);

export const SQL_PRESETS: SqlPreset[] = [
  {
    id: 'waitlist',
    label: 'Confirmed waitlist',
    hint: 'Uses the account language when available, then the waitlist signup language.',
    sql: `SELECT w.email, coalesce(p.preferred_locale, w.locale) AS locale,
  pp.display_name AS name, u.id AS user_id
FROM public.waitlist_signups AS w
LEFT JOIN auth.users AS u ON lower(u.email) = w.email
  AND ${live}
LEFT JOIN public.user_profiles AS p ON p.user_id = u.id
LEFT JOIN public.public_profiles AS pp ON pp.user_id = u.id
WHERE w.confirmed_at IS NOT NULL
ORDER BY w.created_at`,
  },
  {
    id: 'waitlist-no-account',
    label: 'Confirmed waitlist without an account',
    hint: 'Confirmed waitlist signups with no confirmed Kallo account on the same email yet.',
    sql: `SELECT w.email, w.locale
FROM public.waitlist_signups AS w
WHERE w.confirmed_at IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM auth.users AS u
    WHERE lower(u.email) = w.email
      AND ${live.replace(/\n {2}/g, '\n      ')}
  )
ORDER BY w.created_at`,
  },
  {
    id: 'waitlist-with-account',
    label: 'Confirmed waitlist who already have an account',
    hint: 'The language is the app setting, or the waitlist one when the app has none.',
    sql: `SELECT lower(u.email) AS email,
  coalesce(p.preferred_locale, w.locale) AS locale,
  pp.display_name AS name,
  u.id AS user_id
FROM public.waitlist_signups AS w
JOIN auth.users AS u ON lower(u.email) = w.email
LEFT JOIN public.user_profiles AS p ON p.user_id = u.id
LEFT JOIN public.public_profiles AS pp ON pp.user_id = u.id
WHERE w.confirmed_at IS NOT NULL
  AND ${live}
ORDER BY w.created_at`,
  },
  { id: 'accounts', label: 'All accounts', sql: accounts() },
  {
    id: 'never-logged',
    label: 'Accounts that never logged a meal',
    sql: accounts(['NOT EXISTS (SELECT 1 FROM public.meals AS m WHERE m.user_id = u.id)']),
  },
  {
    id: 'new-7-days',
    label: 'Signed up in the last 7 days',
    hint: 'Change 7 days to another number to widen or narrow it.',
    sql: accounts([`u.created_at > now() - interval '7 days'`]),
  },
  {
    id: 'no-meal-30-days',
    label: 'No meal in 30 days',
    hint: 'Includes accounts that never logged a meal.',
    sql: accounts([`NOT EXISTS (SELECT 1 FROM public.meals AS m WHERE m.user_id = u.id AND m.logged_at > now() - interval '30 days')`]),
  },
  { id: 'lucky-numbers', label: 'Launch: everyone with a lucky number', hint: 'Accounts that joined the launch. People who signed up after the last join date have no number.', sql: accounts([], ['JOIN public.launch_participants AS lp ON lp.user_id = u.id']) },
  { id: 'mission-pending', label: 'Launch: Mission 1 still pending', hint: `Mission 1 is the log_meals mission. Change m.status to 'failed' or 'completed', or m.kind to 'invite_friends'.`, sql: mission('pending') },
  { id: 'mission-failed', label: 'Launch: Mission 1 failed', hint: 'Mission 1 is the log_meals mission.', sql: mission('failed') },
  { id: 'mission-completed', label: 'Launch: Mission 1 completed', hint: 'Mission 1 is the log_meals mission.', sql: mission('completed') },
  {
    id: 'lucky-number',
    label: 'Holders of a lucky number',
    hint: 'Change 42 to the number you want. Several people can hold the same one.',
    sql: accounts(['lp.lucky_number = 42'], ['JOIN public.launch_participants AS lp ON lp.user_id = u.id']),
  },
  { id: 'vietnamese', label: 'Vietnamese-speaking accounts', hint: 'Accounts whose app is set to Vietnamese.', sql: accounts([`p.preferred_locale = 'vi'`]) },
  { id: 'english', label: 'English-speaking accounts', hint: 'Accounts whose app is set to English, or to nothing yet.', sql: accounts([`coalesce(p.preferred_locale, 'en') = 'en'`]) },
  {
    id: 'accounts-not-waitlist',
    label: 'Accounts except the waitlist',
    hint: 'A combination: every account whose email is not on the waitlist, confirmed or not. EXCEPT removes the second list from the first.',
    sql: `SELECT a.*
FROM (
${accounts().split('\n').map(l => `  ${l}`).join('\n')}
) AS a
WHERE a.email IN (
  SELECT lower(u.email) FROM auth.users AS u
  EXCEPT
  SELECT w.email FROM public.waitlist_signups AS w
)`,
  },
];

export function presetAudience(id: string): AudienceInput {
  const p = SQL_PRESETS.find(x => x.id === id)!;
  return { kind: 'sql', sql: p.sql, label: p.label };
}
