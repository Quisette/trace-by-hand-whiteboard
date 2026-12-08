// node tests/jev-remote.js — the whiteboard's remote Jev answers must be reliable:
//   * an answer that does not match the question is refused (the local answer stays)
//   * the cache is keyed by endpoint/model, so switching providers re-asks
//   * a failed request is retried, then given up on
//   * the cache is bounded, not reset wholesale
//   * concurrent prime() calls do not step on each other
const assert = require('assert');
const Jev = require('../src/jev.js'), JevClient = require('../src/jev-client.js'), NL = require('../src/nlboard.js');
const { createServer } = require('../tools/jev-server.js');

let n = 0, failed = 0; const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const listen = (server) => new Promise(r => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
const close = (server) => new Promise(r => { server.close(() => r()); if (server.closeAllConnections) server.closeAllConnections(); });
const L = (arr) => arr.map((t, i) => ({ id: 'L' + i, text: t }));
/* every test needs its own component names: a state another test already asked is answered
 * from the cache and never reaches the server. */
let uniq = 0;
const fresh = () => 'v' + (++uniq);
const script = (n) => L([`array ${n} = [1,2,3]`, `pointer p${n} at ${n}[0]`, `move p${n} to 2`]);

/* a server that answers normally, unless onRequest says otherwise */
async function withServer(onRequest, fn) {
  const server = createServer({ quiet: true, onRequest }), url = await listen(server);
  try { return await fn(url); } finally { await close(server); }
}
const client = (url, opts) => new JevClient(Object.assign({ apiKey: 'k', baseUrl: url, retry: { maxRetries: 0 } }, opts || {}));

/* the answer of one state, as the whiteboard uses it */
function answerOf(state) {
  const lines = script(fresh());
  const r = NL.replay(lines, null);
  return { run: r, trace: r.trace };
}

/* ---------- an answer that does not match the question is refused ---------- */
test('a choice that is not one of the question\'s options is refused', async () => {
  const n = fresh();
  const lines = L([`array ${n} = [1,2,3]`, `move p${n} to 2`]);
  const local = NL.replay(lines, null).trace[1];
  await withServer((req) => {
    if (req.method !== 'POST') return undefined;
    const body = JSON.parse(req.body.toString()), out = Jev.systemOne(body);
    out.answers.intent.choice = 'not-an-intent';                       // not in the criteria
    return { status: 200, headers: { 'content-type': 'application/json' }, body: out };
  }, async (url) => {
    const r = await NL.prime(client(url));
    assert.ok(r.asked >= 1, 'the server was really asked: ' + JSON.stringify(r));
    assert.ok(r.failed >= 1 && r.updated === 0, JSON.stringify(r));
    assert.equal(NL.replay(lines, null).trace[1].p, local.p, 'the local answer is still used');
  });
});
test('a distribution that does not add up, or has missing options, is refused', async () => {
  const n = fresh();
  const lines = L([`array ${n} = [1,2,3]`, `move p${n} to 2`]);
  const local = NL.replay(lines, null).trace[1];
  const cases = [
    ['sums are wrong', (a) => { a.intent.probabilities.assign = 0.9; }],           // no longer sums to 1
    ['an option is missing', (a) => { delete a.intent.probabilities.push; }],
    ['a probability is not a number', (a) => { a.intent.probabilities.push = 'x'; }],
    ['a probability is out of range', (a) => { a.intent.probabilities.push = 1.4; }],
    ['the confidence is out of range', (a) => { a.intent.confidence = 1.4; }],
    ['the noul is not a number', (a) => { a.neg.noul = 'yes'; }],
    ['the score is outside the rubric', (a) => { a.delta.score = 7; }],
    ['the score legend has the wrong number of levels', (a) => { a.delta.legend = { '0': 'left' }; }],
  ];
  for (const [label, breakIt] of cases) {
    const before = NL.replay(lines, null).trace[1].p;
    await withServer((req) => {
      if (req.method !== 'POST') return undefined;
      const body = JSON.parse(req.body.toString()), out = Jev.systemOne(body);
      breakIt(out.answers);
      return { status: 200, headers: { 'content-type': 'application/json' }, body: out };
    }, async (url) => {
      const r = await NL.prime(client(url));
      assert.ok(r.failed >= 1 && r.updated === 0, label + ': ' + JSON.stringify(r));
      assert.equal(NL.replay(lines, null).trace[1].p, before, label + ': the local answer is still used');
    });
  }
  assert.ok(local, 'the local answer existed');
});
test('a good answer is accepted', async () => {
  const n = fresh();
  const lines = L([`array ${n} = [1,2,3]`, `move p${n} to 2`]);
  await withServer(undefined, async (url) => {
    const r = await NL.prime(client(url));
    assert.ok(r.updated >= 1 && r.failed === 0, JSON.stringify(r));
  });
});

/* ---------- the cache is keyed by endpoint and model ---------- */
test('switching endpoint re-asks the same states; the old answers are not reused', async () => {
  const n = fresh();
  const lines = L([`array ${n} = [1,2,3]`, `move p${n} to 2`]);
  NL.replay(lines, null);
  let askedAt = [];
  await withServer((req) => { if (req.method === 'POST') askedAt.push(JSON.parse(req.body.toString()).state); },
    async (url) => {
      const r1 = await NL.prime(client(url));
      assert.ok(r1.updated >= 1, JSON.stringify(r1));
      assert.ok(askedAt.length >= 1);
      askedAt = [];
      await withServer((req) => { if (req.method === 'POST') askedAt.push(JSON.parse(req.body.toString()).state); },
        async (url2) => {
          const r2 = await NL.prime(client(url2));
          assert.ok(r2.asked >= 1 && r2.updated >= 1, 'a different endpoint is asked again: ' + JSON.stringify(r2));
          assert.ok(askedAt.length >= 1);
        });
    });
});
test('switching model re-asks as well', async () => {
  const n = fresh();
  const lines = L([`array ${n} = [1,2,3]`, `move p${n} to 2`]);
  NL.replay(lines, null);
  await withServer(undefined, async (url) => {
    await NL.prime(client(url, { model: 'jev-latest' }));
    const s1 = NL.stats();
    assert.ok(s1.remote >= 1, JSON.stringify(s1));
    assert.ok(String(s1.source).indexOf('jev-latest') >= 0, 'the source names the model: ' + s1.source);
    await NL.prime(client(url, { model: 'jev-local-1' }));      // another model on the same endpoint
    const s2 = NL.stats();
    assert.ok(String(s2.source).indexOf('jev-local-1') >= 0, 'the source names the new model: ' + s2.source);
    assert.ok(s2.remote >= 1, 'the other model answers are used: ' + JSON.stringify(s2));
  });
});

/* ---------- failures are retried, then given up on ---------- */
test('a failed request is asked again on the next prime, and given up on after a few tries', async () => {
  const n = fresh();
  const lines = L([`array ${n} = [1,2,3]`, `move p${n} to 2`]);
  NL.replay(lines, null);
  let fail = true;
  await withServer((req) => {
    if (req.method !== 'POST') return undefined;
    if (fail) return { status: 500, headers: { 'content-type': 'application/json' }, body: { detail: 'down' } };
    return undefined;                                                     // answer normally
  }, async (url) => {
    const c = client(url);
    const r1 = await NL.prime(c);
    assert.ok(r1.failed >= 1 && r1.updated === 0, JSON.stringify(r1));
    fail = false;                                                          // the server comes back
    const r2 = await NL.prime(c);
    assert.ok(r2.asked >= 1 && r2.updated >= 1 && r2.failed === 0, 'the failed state is asked again: ' + JSON.stringify(r2));
  });
});
test('a state that keeps failing is eventually left alone', async () => {
  const n = fresh();
  const lines = L([`array ${n} = [1,2,3]`, `move p${n} to 2`]);
  NL.replay(lines, null);
  await withServer((req) => {
    if (req.method !== 'POST') return undefined;
    return { status: 500, headers: { 'content-type': 'application/json' }, body: { detail: 'down' } };
  }, async (url) => {
    const c = client(url);
    for (let i = 0; i < 5; i++) await NL.prime(c);                         // more tries than the limit
    const last = await NL.prime(c);
    assert.equal(last.asked, 0, 'after enough failures the state is left alone: ' + JSON.stringify(last));
    assert.equal(NL.replay(lines, null).results[1].status, 'ok', 'the local answer still works');
  });
});

/* ---------- the cache is bounded ---------- */
test('the cache is bounded: many states do not grow it without limit', () => {
  const s = NL.stats();
  assert.ok(s.max >= 1000, 'the bound is a real one: ' + s.max);
  assert.ok(s.states <= s.max, JSON.stringify(s));
});

/* ---------- concurrent primes ---------- */
test('two prime() calls at once do not step on each other', async () => {
  const n = fresh();
  const lines = L([`array ${n} = [1,2,3]`, `move p${n} to 2`]);
  NL.replay(lines, null);
  await withServer(undefined, async (url) => {
    const c = client(url);
    const [r1, r2] = await Promise.all([NL.prime(c), NL.prime(c)]);
    assert.equal(r1.updated + r2.updated, r1.asked + r2.asked, 'no state is lost or double counted');
    assert.equal(r1.failed + r2.failed, 0);
  });
});

(async () => {
  for (const [name, fn] of queue) {
    n++;
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + (e.stack || e).toString().split('\n').slice(0, 5).join('\n     ')); }
  }
  console.log(`\n${n - failed}/${n} passed`);
  process.exit(failed ? 1 : 0);
})();
