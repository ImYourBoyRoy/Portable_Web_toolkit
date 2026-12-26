import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { pageStateFrom, reportUnusedClicks } from '../src/lib/page-state.mjs';
import { mapPool, resolveConcurrency } from '../src/lib/pool.mjs';
import { parseCliArgs } from '../../shared/lib/cli.mjs';

test('mapPool keeps input order and never exceeds the limit', async () => {
  let running = 0;
  let peak = 0;
  const results = await mapPool([40, 5, 20, 1, 10], 2, async (ms, index) => {
    running += 1;
    peak = Math.max(peak, running);
    await sleep(ms);
    running -= 1;
    return index;
  });
  assert.deepEqual(results, [0, 1, 2, 3, 4]);
  assert.equal(peak, 2);
  assert.deepEqual(await mapPool([], 4, async () => 1), []);
});

test('mapPool stops starting work after a failure, lets running work finish, then throws', async () => {
  const started = [];
  let finished = false;
  await assert.rejects(mapPool([0, 1, 2, 3], 2, async (item) => {
    started.push(item);
    if (item === 0) throw new Error('boom');
    await sleep(20);
    finished = true;
  }), /boom/);
  assert.deepEqual(started, [0, 1]);
  assert.equal(finished, true);
});

test('--concurrency defaults to 4 and rejects nonsense', () => {
  assert.equal(resolveConcurrency({}), 4);
  assert.equal(resolveConcurrency({ concurrency: '2' }), 2);
  for (const concurrency of ['0', '17', '1.5', 'many', true]) assert.throws(() => resolveConcurrency({ concurrency }), /whole number from 1 to 16/);
});

test('--click repeats in order, --open-details never swallows the next word, and an unused click is reported', () => {
  const { command, flags } = parseCliArgs(['--open-details', 'layout', '--click', '#a', '--click=#b'], { repeatableFlags: ['click'] });
  assert.deepEqual(command, ['layout']);
  const state = pageStateFrom(flags);
  assert.deepEqual(state, { openDetails: true, clicks: ['#a', '#b'] });
  assert.deepEqual(pageStateFrom({ click: '#one' }).clicks, ['#one']);
  assert.throws(() => pageStateFrom(parseCliArgs(['--click'], { repeatableFlags: ['click'] }).flags), /needs a selector/);
  assert.deepEqual(reportUnusedClicks(state, [[true, false], [false, false]]), ['#b']);
});
