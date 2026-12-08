// node tests/trace-diff.js — per-step changes, first-mismatch location, Jev provenance/retry
const assert = require('assert');
const NL = require('../src/nlboard.js');
const TR = require('../src/trainer.js');
const Jev = require('../src/jev.js');

let n = 0, failed = 0; const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const L = (arr) => arr.map((t, i) => ({ id: 'L' + i, text: t }));
const desc = (run) => run.trace.map((r) => NL.describeChanges(r.changes));

test('each step records what changed: create, assign, pointer, dict, return', () => {
  const run = NL.replay(L(['array nums = [2,7,11,15]', 'variable target = 9', 'dict seen', 'pointer i at nums[0]',
    'x = nums[i]', 'need = target - x', 'put x -> i into seen', 'move i to 1', 'x = nums[i]', 'return [seen[x], i]']), null);
  const d = desc(run);
  assert.deepEqual(d[0], ['nums = [2,7,11,15]']);
  assert.deepEqual(d[2], ['seen = {}']);
  assert.deepEqual(d[3], ['i → nums[0]']);
  assert.deepEqual(d[4], ['x = 2']);
  assert.deepEqual(d[5], ['need = 7']);
  assert.deepEqual(d[6], ['seen[2] = 0']);
  assert.deepEqual(d[7], ['i: nums[0] → nums[1]']);
  assert.deepEqual(d[8], ['x: 2 → 7']);
  assert.ok(d[9].some((x) => x.indexOf('answer:') >= 0), JSON.stringify(d[9]));
  // aggregated per-line results carry the (last) changes too
  assert.deepEqual(NL.describeChanges(run.results[6].changes), ['seen[2] = 0']);
});

test('push/pop/dict-replace/remove/array-assign read naturally', () => {
  const run = NL.replay(L(['stack st', 'push 3 onto st', 'push 4 onto st', 'top = pop st', 'pop st',
    'dict d', 'put 1 -> 9 into d', 'put 1 -> 8 into d', 'remove 1 from d', 'array a = [1,2,3]', 'a[1] = 9']), null);
  const d = desc(run);
  assert.deepEqual(d[1], ['st: push 3']);
  assert.ok(d[3].indexOf('top = 4') >= 0 && d[3].indexOf('st: pop 4') >= 0, JSON.stringify(d[3]));
  assert.deepEqual(d[4], ['st: pop 3']);
  assert.deepEqual(d[6], ['d[1] = 9']);
  assert.deepEqual(d[7], ['d[1]: 9 → 8']);
  assert.deepEqual(d[8], ['d[1] removed']);
  assert.deepEqual(d[10], ['a[1]: 2 → 9']);
});

test('loop rounds are steps with their own changes (enumerate)', () => {
  const run = NL.replay(L(['array nums = [2,7]', 'dict seen', 'for i, x in enumerate(nums):', '  put x -> i into seen']), null);
  const d = desc(run);
  assert.deepEqual(d[2], ['i → nums[0]', 'x = 2']);
  assert.deepEqual(d[3], ['seen[2] = 0']);
  assert.deepEqual(d[4], ['i: nums[0] → nums[1]', 'x: 2 → 7']);
  assert.deepEqual(d[5], ['seen[7] = 1']);
});

test('a line that fails leaks no changes', () => {
  const run = NL.replay(L(['array a = [1,2]', 'a[0] = nosuchvar', 'return true']), null);
  const bad = run.trace[1];
  assert.equal(bad.status, 'err');
  assert.deepEqual(bad.changes, []);
  assert.deepEqual(run.board.comps.filter((c) => c.name === 'a')[0].cells, ['1', '2']);
});

test('stepping back reconstructs the board at that step', () => {
  const lines = L(['array nums = [2,7]', 'dict seen', 'pointer i at nums[0]', 'put 2 -> 0 into seen', 'move i to 1']);
  const at2 = NL.replay(lines, 2).board;
  const ptr = at2.comps.filter((c) => c.type === 'pointer')[0];
  const dict = at2.comps.filter((c) => c.type === 'dict')[0];
  assert.equal(ptr.idx, 0);
  assert.deepEqual(dict.rows, []);
  const end = NL.replay(lines, null).board;
  assert.equal(end.comps.filter((c) => c.type === 'pointer')[0].idx, 1);
  assert.deepEqual(end.comps.filter((c) => c.type === 'dict')[0].rows, [['2', '0']]);
});

/* ---------- first mismatch ---------- */

test('correct traces have no first mismatch', () => {
  const lines = TR.CASES['two-sum'].demo({ nums: [2, 7, 11, 15], target: 9 });
  const res = TR.check('two-sum', NL.replay(L(lines), null));
  assert.equal(res.ok, true, JSON.stringify(res.items));
  assert.equal(res.firstMismatch, null);
});

test('wrong dict value: first mismatch is the put step', () => {
  const lines = ['title: 1. Two Sum', 'array nums = [2,7,11,15]', 'variable target = 9', 'dict seen', 'pointer i at nums[0]',
    'x = nums[i]', 'need = target - x', 'put x -> 5 into seen', 'move i to 1', 'x = nums[i]', 'need = target - x', 'return [seen[need], i]'];
  const run = NL.replay(L(lines), null);
  const res = TR.check('two-sum', run);
  assert.equal(res.ok, false);
  assert.equal(res.firstMismatch.kind, 'dict');
  assert.equal(res.firstMismatch.step, 7);           // the 'put x -> 5' step
  assert.equal(run.trace[7].intent, 'put');
});

test('skipped pointer cell: first mismatch is the move step', () => {
  const lines = ['title: 1. Two Sum', 'array nums = [2,7,11,15]', 'variable target = 9', 'dict seen', 'pointer i at nums[0]',
    'x = nums[i]', 'need = target - x', 'put x -> i into seen', 'move i to 2', 'x = nums[i]', 'need = target - x', 'put x -> i into seen', 'return [0, 2]'];
  const run = NL.replay(L(lines), null);
  const res = TR.check('two-sum', run);
  assert.equal(res.firstMismatch.kind, 'pointer');
  assert.equal(res.firstMismatch.step, 8);           // 'move i to 2'
});

test('premature return: first mismatch is the return step', () => {
  const run = NL.replay(L(['title: 1. Two Sum', 'array nums = [2,7,11,15]', 'variable target = 9', 'dict seen', 'pointer i at nums[0]', 'return [0, 3]']), null);
  const res = TR.check('two-sum', run);
  assert.equal(res.firstMismatch.kind, 'answer');
  assert.equal(res.firstMismatch.step, 5);
  assert.equal(res.firstMismatch.step, run.trace.length - 1);
});

test('extra stack pop: first mismatch is that pop step', () => {
  const lines = ['title: 20. Valid Parentheses', 'string s = "([)]"', 'stack st', 'pointer i at s[0]',
    'c = s[i]', 'push c onto st', 'move i to 1', 'c = s[i]', 'push c onto st', 'move i to 2', 'c = s[i]', 'pop "[" from st',
    'move i to 3', 'c = s[i]', 'pop "(" from st', 'return false'];
  const run = NL.replay(L(lines), null);
  const res = TR.check('valid-parentheses', run);
  assert.equal(res.ok, false);
  assert.equal(res.firstMismatch.kind, 'stack');
  assert.equal(res.firstMismatch.step, 14);          // the second pop the reference never does
  assert.equal(run.trace[14].intent, 'pop');
});

test('a failing check line is located at its own step (free mode)', () => {
  const run = NL.replay(L(['array nums = [1,2]', 'dict seen', 'put 1 -> 0 into seen', '5 is in seen', 'return true']), null);
  const res = TR.check(null, run);
  assert.equal(res.ok, false);
  assert.equal(res.firstMismatch.kind, 'check');
  assert.equal(res.firstMismatch.step, 3);
});

/* ---------- provenance + retryNow ---------- */

function fakeClient(baseUrl, model, fail) {
  return {
    baseUrl, model,
    systemOne(req) {
      if (fail) return Promise.reject(new Error('down'));
      return Promise.resolve(Jev.systemOne({ state: req.state, model: Jev.ALIAS, questions: req.questions }));
    }
  };
}
const stateOf = (run, i) => run.results[i].state;

test('provenance: local → remote after prime → local after useLocal', async () => {
  const run = NL.replay(L(['array nums = [2,7,11,15]', 'pointer i at nums[0]', 'move i to 1']), null);
  const st = stateOf(run, 2);
  assert.equal(NL.provenance(st).origin, 'local');
  const c = fakeClient('http://jevtest-a', 'm1', false);
  const r = await NL.prime(c);
  assert.ok(r.updated >= 1, JSON.stringify(r));
  const pv = NL.provenance(st);
  assert.equal(pv.origin, 'remote');
  assert.equal(pv.src, 'http://jevtest-a#m1');
  NL.useLocal();
  assert.equal(NL.provenance(st).origin, 'local');
});

test('retryNow re-asks states that failed / were given up on', async () => {
  const run = NL.replay(L(['array wnums = [4,5]', 'pointer wp at wnums[1]', 'move wp to 0']), null);
  const st = stateOf(run, 2);
  const down = fakeClient('http://jevtest-b', 'm2', true);
  const r1 = await NL.prime(down);
  assert.ok(r1.failed >= 1, JSON.stringify(r1));
  assert.equal(NL.provenance(st).pending, true);
  for (let i = 0; i < 3; i++) await NL.prime(down);          // exhaust the tries
  assert.equal(NL.provenance(st).pending, false);
  const up = fakeClient('http://jevtest-b', 'm2', false);    // same source, now answering
  const r2 = await NL.retryNow(up);
  assert.ok(r2.updated >= 1, JSON.stringify(r2));
  assert.equal(NL.provenance(st).origin, 'remote');
  NL.useLocal();
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); n++; console.log('ok  ', name); }
    catch (e) { failed++; console.log('FAIL', name, '\n     ', String(e && e.message || e).split('\n').join('\n      ')); }
  }
  console.log(`\n${n}/${queue.length} passed`);
  process.exit(failed ? 1 : 0);
})();
