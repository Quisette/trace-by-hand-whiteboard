// node tests/jev-loop.js — Jev's typed questions for the for / while mechanism:
// the loop-header question in the real System One wire format, what NLBoard actually
// sends, how well the local model classifies each loop shape, how the answer's
// probability and confidence reach the trace, and how prime() replaces loop answers
// with a real API's answers.
//
// NLBoard caches one answer per tagged state, so every test uses its own component
// names: a state another test already asked is answered from the cache and prime()
// has nothing new to ask.
const assert = require('assert');
const Jev = require('../src/jev.js'), JevClient = require('../src/jev-client.js'), NL = require('../src/nlboard.js');
const { createServer } = require('../tools/jev-server.js');

let n = 0, failed = 0; const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const listen = (server) => new Promise(r => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)));
const close = (server) => new Promise(r => { server.close(() => r()); if (server.closeAllConnections) server.closeAllConnections(); });
const L = (arr) => arr.map((t, i) => ({ id: 'L' + i, text: t }));
const loopSteps = (r) => r.trace.filter(t => t.intent === 'loop');

/* A board holding every component type a loop can walk over. `p` names are unique per call,
 * so the tagged states are new and prime() really asks them. */
let uniq = 0;
function board() {
  const a = 'a' + (++uniq), s = 's' + uniq, d = 'd' + uniq, k = 'k' + uniq, p = 'p' + uniq;
  return {
    lines: [`array ${a} = [1,2,3]`, `string ${s} = "abc"`, `dict ${d}`, `put 2 -> 0 into ${d}`, `put 7 -> 1 into ${d}`,
            `pointer ${p} at ${a}[0]`],
    arr: a, str: s, dict: d, ptr: p,
  };
}
/* the tagged state a header becomes on that board — this is the string Jev is asked about.
 * flowOf splits "for i over nums" into the header "i over nums": Jev is asked about the header.
 * `extra` are headers run before it: a loop variable an earlier header created is tagged as that
 * component (a pointer walking an array reads "PTR in ARR", not "ID in ARR"). */
function loopState(text, b, extra) {
  const st = NL.replay(L(b.lines.concat((extra || []).map(h => h + ':'))), null).state;
  const fl = NL.flowOf(text);
  assert.ok(fl && fl.kind === 'for', `"${text}" is not a for header`);
  return NL.stateText(NL.tag(NL.lex(NL.normFor(fl.head)), st));
}
/* run the script locally (that is what makes Jev answer), then prime() against a server we can watch */
async function primed(lines, onRequest) {
  NL.replay(lines, null);
  const seen = [];
  const server = createServer({ quiet: true, onRequest: (req) => {
    if (req.method !== 'POST') return undefined;
    const body = JSON.parse(req.body.toString()); seen.push(body);
    return onRequest ? onRequest(body) : undefined;
  } });
  const url = await listen(server);
  try { return { seen, out: await NL.prime(new JevClient({ apiKey: 'k', baseUrl: url })) }; }
  finally { await close(server); }
}
const loopBodies = (seen) => seen.filter(b => b.questions && b.questions.loop);

/* ---------- the question NLBoard asks is a real System One choice question ---------- */
let LOOP_CRITERIA = null;
test('NLBoard asks each loop header as one real choice question (type / instructions / criteria)', async () => {
  const b = board();
  const heads = [['for x1 in ' + b.arr, 'each'], ['for c1 in ' + b.str, 'each'], ['for x2 in ' + b.dict, 'each'],
    ['for k1, v1 in ' + b.dict + '.items():', 'each'], ['for i1 over ' + b.arr, 'index'], ['for ' + b.ptr + ' in ' + b.arr, 'index'],
    ['for i2 in range(3)', 'range'], ['for i3 in range(len(' + b.arr + '))', 'range'], ['for i4 from 1 to 5', 'range'],
    ['for i5, x3 in enumerate(' + b.arr + ')', 'enumerate']];   // distinct names: a name a previous header already made is tagged as that component
  const { seen } = await primed(L(b.lines.concat(heads.map(h => h[0] + ':'))));
  const lb = loopBodies(seen);
  assert.equal(lb.length, heads.length, 'one call per header state');
  lb.forEach(q => {
    assert.equal(q.model, 'jev-latest');
    assert.deepEqual(Object.keys(q.questions), ['loop'], 'a header gets the loop question only, not the line questions');
    const question = q.questions.loop;
    assert.deepEqual(Object.keys(question).sort(), ['criteria', 'instructions', 'type']);   // no legacy kind / options / hints
    assert.equal(question.type, 'choice');
    assert.equal(typeof question.instructions, 'string');
    assert.deepEqual(Object.keys(question.criteria).sort(), ['each', 'enumerate', 'index', 'range']);
    Object.values(question.criteria).forEach(v => assert.ok(Array.isArray(v) && v.length && v.every(x => typeof x === 'string'), 'criteria values are example phrases'));
  });
  LOOP_CRITERIA = lb[0].questions.loop.criteria;
  const asked = lb.map(q => q.state);
  heads.forEach(([h], k) => {
    const state = loopState(h, b, heads.slice(0, k).map(x => x[0]));   // same order the script ran in
    assert.ok(asked.includes(state), `"${h}" should have been asked as "${state}"`);
  });
  assert.equal(new Set(asked).size, asked.length, 'each header state asked exactly once');
});
test('a plain line still gets its four questions in one call (intent / ctype / neg / delta)', async () => {
  const b = board();
  const { seen } = await primed(L(b.lines.concat(['while ' + b.arr + ' is not empty:', '  pop ' + b.arr])));
  const line = seen.find(q => q.questions.intent);
  assert.ok(line, 'the body line was asked');
  assert.deepEqual(Object.keys(line.questions).sort(), ['ctype', 'delta', 'intent', 'neg']);
  assert.equal(line.questions.neg.type, 'noul');
  assert.deepEqual(Object.keys(line.questions.neg.criteria).sort(), ['false', 'true']);
  assert.equal(line.questions.delta.type, 'score');
  assert.ok(Array.isArray(line.questions.delta.criteria) && line.questions.delta.criteria.length === 3, 'score levels: left / set / right');
});

/* ---------- the local model classifies every loop shape ---------- */
test('jev picks the right loop kind for every header form, with calibrated probabilities', () => {
  assert.ok(LOOP_CRITERIA, 'criteria captured from NLBoard itself');
  const b = board();
  const cases = [['for x4 in ' + b.arr, 'each'], ['for c2 in ' + b.str, 'each'], ['for x5 in ' + b.dict, 'each'],
    ['for k2, v2 in ' + b.dict + '.items():', 'each'], ['for i6 over ' + b.arr, 'index'], ['for ' + b.ptr + ' in ' + b.arr, 'index'],
    ['for i7 in range(3)', 'range'], ['for i8 in range(len(' + b.arr + '))', 'range'], ['for i9 from 1 to 5', 'range'],
    ['for i10, x6 in enumerate(' + b.arr + ')', 'enumerate']];
  cases.forEach(([h, kind], k) => {
    const state = loopState(h, b, cases.slice(0, k).map(x => x[0]));
    const a = Jev.systemOne({ state, model: 'jev-latest', questions: { loop: { type: 'choice', instructions: 'What kind of for loop is this header?', criteria: LOOP_CRITERIA } } }).answers.loop;
    assert.deepEqual(Object.keys(a).sort(), ['choice', 'confidence', 'probabilities', 'type']);
    assert.equal(a.choice, kind, `"${h}" (${state})`);
    assert.ok(a.probabilities[kind] > 0.9, `"${h}": probability ${a.probabilities[kind]}`);
    assert.ok(a.confidence > 0.9, `"${h}": confidence ${a.confidence}`);
    assert.ok(Math.abs(Object.values(a.probabilities).reduce((s, p) => s + p, 0) - 1) < 0.01, 'probabilities sum to 1');
  });
});
test('loop kinds stay apart on near-identical states', () => {
  const ask = (state) => Jev.systemOne({ state, model: 'jev-latest', questions: { loop: { type: 'choice', instructions: 'What kind of for loop is this header?', criteria: LOOP_CRITERIA } } }).answers.loop.choice;
  assert.equal(ask('ID in ARR'), 'each');                       // value loop
  assert.equal(ask('PTR in ARR'), 'index');                     // an existing pointer walks indices
  assert.equal(ask('ID over ARR'), 'index');
  assert.equal(ask('ID in range ( NUM )'), 'range');
  assert.equal(ask('ID , ID in enumerate ( ARR )'), 'enumerate');
  assert.equal(ask('ID , ID in MAP . ID ( )'), 'each');
});
test('a bare Chinese header still gets a kind, but an honest low confidence', () => {
  const b = board();
  const a = Jev.systemOne({ state: loopState('遍歷 ' + b.arr, b), model: 'jev-latest',
    questions: { loop: { type: 'choice', instructions: 'What kind of for loop is this header?', criteria: LOOP_CRITERIA } } }).answers.loop;
  assert.equal(a.choice, 'each', 'it still guesses the most likely shape');
  assert.ok(a.confidence < 0.2, 'and says it is unsure: ' + a.confidence);
});

/* ---------- a loop variable is a component, so it changes the next question ---------- */
test('a loop variable an earlier header created is tagged as that component, and Jev reads it', () => {
  const b = board();
  // "for i11 over a2" makes i11 a pointer walking the array; the next header reusing i11 is a pointer loop
  const first = loopState('for i11 over ' + b.arr, b);
  const second = loopState('for i11 in range(3)', b, ['for i11 over ' + b.arr]);
  assert.equal(first, 'ID over ARR');
  assert.equal(second, 'PTR in range ( NUM )', 'i11 is already a pointer on the board');
  const kind = (s) => Jev.systemOne({ state: s, model: 'jev-latest', questions: { loop: { type: 'choice', instructions: 'What kind of for loop is this header?', criteria: LOOP_CRITERIA } } }).answers.loop.choice;
  assert.equal(kind(first), 'index'); assert.equal(kind(second), 'range');
});

/* ---------- the answer reaches the trace ---------- */
test('every round of a loop reports the header question\'s probability and confidence', () => {
  const b = board();
  const r = NL.replay(L(b.lines.concat(['for i over ' + b.arr + ':', '  x = i'])), null);
  const steps = loopSteps(r);
  assert.equal(steps.length, 3, 'one step per round');
  assert.ok(steps.every(t => t.p > 0.9 && t.confidence > 0.9), JSON.stringify(steps.map(t => [t.p, t.confidence])));
  assert.ok(steps.every(t => t.p === steps[0].p && t.confidence === steps[0].confidence), 'one question per header, shared by its rounds');
  assert.ok(steps.every(t => t.of === 3 && t.iter >= 1 && t.iter <= 3), 'round counters');
});
test('the loop question is asked once per header state, not once per round', async () => {
  const lines = L(['array wide = [1,2,3,4,5,6,7]', 'for i in range(0, 21, 2):', '  t = i']);
  assert.equal(loopSteps(NL.replay(lines, null)).length, 11, '11 rounds run locally');
  const { seen, out } = await primed(lines);
  const state = 'ID in range ( NUM , NUM , NUM )';
  assert.equal(loopBodies(seen).filter(q => q.state === state).length, 1, '11 rounds, one loop question');
  assert.equal(out.failed, 0);
});

/* ---------- prime(): a real API's loop answers replace the local ones ---------- */
test('prime replaces a loop answer from the API, and the trace uses it', async () => {
  const lines = L(['stack box1', 'push 3 onto box1', 'push 4 onto box1', 'for x in box1:', '  y = x']);
  assert.ok(loopSteps(NL.replay(lines, null))[0].p > 0.9, 'the local answer is confident');
  const { out } = await primed(lines, (body) => {
    if (!body.questions.loop) return undefined;
    const r = Jev.systemOne(body);
    r.answers.loop = { type: 'choice', choice: 'index', probabilities: { each: 0.1, index: 0.6, range: 0.2, enumerate: 0.1 }, confidence: 0.4 };
    return { status: 200, headers: { 'content-type': 'application/json' }, body: r };
  });
  assert.equal(out.failed, 0, JSON.stringify(out));
  const after = loopSteps(NL.replay(lines, null))[0];
  assert.equal(after.p, 0.6, 'the API\'s probability for its own choice');
  assert.equal(after.confidence, 0.4);
});
test('a malformed loop answer is refused; the local answer stays', async () => {
  const lines = L(['set uniq2', 'add 1 to uniq2', 'for v in uniq2:', '  z = v']);
  const before = loopSteps(NL.replay(lines, null))[0].p;
  const { out } = await primed(lines, (body) => {
    if (!body.questions.loop) return undefined;
    const r = Jev.systemOne(body);
    r.answers.loop = { type: 'choice', choice: 'index' };   // a choice answer without probabilities
    return { status: 200, headers: { 'content-type': 'application/json' }, body: r };
  });
  assert.ok(out.failed >= 1, JSON.stringify(out));                       // the bad loop answer was refused
  assert.equal(loopSteps(NL.replay(lines, null))[0].p, before, 'still the local answer');
});

/* ---------- while / if conditions: the noul question decides negation ---------- */
test('loop conditions ask the noul question: "is not empty" reads as negated', () => {
  assert.ok(NL.decide('STK is not empty').neg.noul > 0.5);
  assert.ok(NL.decide('STK is empty').neg.noul < 0.5);
  assert.ok(NL.decide('NUM in MAP').neg.noul < 0.5);
  assert.ok(NL.decide('NUM not in MAP').neg.noul > 0.5);
  const r = NL.replay(L(['stack box', 'push 5 onto box', 'push 6 onto box', 'while box is not empty:', '  pop box']), null);
  assert.deepEqual(loopSteps(r).map(t => t.status), ['ok', 'ok', 'ok'], 'two rounds, then the condition turns false');
  assert.equal(r.state.comps.find(c => c.name === 'box').cells.length, 0, 'the loop ran to empty');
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
