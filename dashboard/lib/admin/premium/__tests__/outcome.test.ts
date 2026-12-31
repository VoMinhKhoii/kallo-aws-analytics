import test from 'node:test';
import assert from 'node:assert/strict';
import { giveOutcome } from '../grants/outcome';

const now = Date.parse('2027-01-01T00:00:00.000Z');
const free = { plan: 'free', freeUntil: null } as const;
const dated = { plan: 'complimentary', freeUntil: '2027-01-11T00:00:00.000Z' } as const;
const lifetime = { plan: 'complimentary', freeUntil: null } as const;
const days = { unit: 'days', days: 7 } as const;

test('the After line matches what the server gives', () => {
  const end = (...args: [Parameters<typeof giveOutcome>[0], Parameters<typeof giveOutcome>[1], boolean]) => {
    const r = giveOutcome(...args, now); return r instanceof Date ? r.toISOString() : r;
  };
  assert.equal(end(free, days, false), '2027-01-08T00:00:00.000Z');
  assert.equal(end(dated, days, false), '2027-01-18T00:00:00.000Z');
  assert.equal(end(dated, days, true), '2027-01-08T00:00:00.000Z');
  assert.equal(end(dated, { unit: 'until', until: '2027-01-05' }, false), 'already-longer');
  assert.equal(end(dated, { unit: 'until', until: '2027-01-05' }, true), '2027-01-05T23:59:59.999Z');
  assert.equal(end(free, { unit: 'until', until: '' }, false), null);
  for (const a of [free, dated]) assert.equal(end(a, { unit: 'lifetime' }, false), 'lifetime');
  assert.equal(end(lifetime, { unit: 'lifetime' }, false), 'already-lifetime');
  assert.equal(end(lifetime, days, false), 'already-lifetime');
  assert.equal(end(lifetime, days, true), '2027-01-08T00:00:00.000Z');
});
