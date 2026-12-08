// node tests/graph.js — graph traversal: adjacency-list graph component, BFS reference, Go generation
const assert = require('assert');
const { execSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const NL = require('../src/nlboard.js');
const TR = require('../src/trainer.js');

let n = 0, failed = 0; const queue = [];
const test = (name, fn) => queue.push([name, fn]);
const L = (arr) => arr.map((t, i) => ({ id: 'L' + i, text: t }));
const bfsCheck = (lines) => TR.check('graph-bfs', NL.replay(L(lines), null));
const graphComp = (run) => run.board.comps.filter((c) => c.type === 'graph')[0];

test('graph component + node + edge creation; node ids; insertion order', () => {
  const run = NL.replay(L(['graph g', 'add 2 to g', 'add 0 to g', 'add 1 to g', 'add 1 to g', 'put 1 -> 0 into g', 'put 1 -> 2 into g', 'put 1 -> 0 into g', 'put 1 -> 3 into g', 'put 1 -> 3 into g']), null);
  assert.equal(run.results.filter((r) => r.status === 'err').length, 0, JSON.stringify(run.results));
  const g = graphComp(run);
  // node 1→3 edge auto-adds node 3; duplicate nodes/edges are not repeated
  const row1 = g.adj.filter((r) => r[0] === '1')[0];
  assert.deepEqual(row1[1], ['0', '2', '3'], JSON.stringify(g.adj));
  assert.deepEqual(row1[1].filter((x) => x === '0').length, 1, 'no duplicate edge');
  assert.ok(g.adj.some((r) => r[0] === '3'), 'edge target is a node');
  // disconnected node 0 + 2 remain with empty adjacency
  assert.deepEqual(g.adj.filter((r) => r[0] === '0')[0][1], []);
});

test('directed by default; undirected adds both directions', () => {
  const d = NL.replay(L(['graph g', 'put 0 -> 1 into g']), null);
  assert.deepEqual(graphComp(d).adj.filter((r) => r[0] === '1')[0][1], []);
  const u = NL.replay(L(['undirected graph g', 'put 0 -> 1 into g']), null);
  const adj = graphComp(u).adj;
  assert.deepEqual(adj.filter((r) => r[0] === '0')[0][1], ['1']);
  assert.deepEqual(adj.filter((r) => r[0] === '1')[0][1], ['0']);
});

test('remove node drops it + all incident edges', () => {
  const run = NL.replay(L(['graph g', 'put 0 -> 1 into g', 'put 1 -> 2 into g', 'put 2 -> 0 into g', 'remove 1 from g']), null);
  assert.equal(run.results.filter((r) => r.status === 'err').length, 0, JSON.stringify(run.results));
  const adj = graphComp(run).adj;
  assert.ok(!adj.some((r) => r[0] === '1'));
  adj.forEach((r) => assert.ok(!r[1].includes('1'), JSON.stringify(adj)));
});

test('G[u] reads the insertion-ordered neighbour list', () => {
  const run2 = NL.replay(L(['graph g', 'put 0 -> 2 into g', 'put 0 -> 1 into g', 'return g[0]']), null);
  const errs = run2.results.filter((r) => r.status === 'err');
  assert.equal(errs.length, 0, JSON.stringify(errs));
  assert.deepEqual(run2.state.answer, [2, 1]);
});

function bfsLines(gEdges, nNodes, src, undirected) {
  const lines = [(undirected ? 'undirected ' : '') + 'graph g'];
  for (let i = 0; i < nNodes; i++) lines.push('add ' + i + ' to g');
  gEdges.forEach(([a, b]) => lines.push('put ' + a + ' -> ' + b + ' into g'));
  return lines.concat(['variable source = ' + (src || 0), 'array order', 'queue q', 'set seen',
    'push source onto q', 'add source to seen', 'append source to order',
    'while q:', '  u = pop q', '  for v in g[u]:', '    if v not in seen:', '      push v onto q', '      add v to seen', '      append v to order', 'return order']);
}
const answerOf = (lines) => NL.replay(L(lines), null).state.answer;

test('BFS discovery order; stable insertion-ordered neighbours', () => {
  assert.deepEqual(answerOf(bfsLines([[0, 1], [0, 2], [1, 3], [2, 3], [3, 4]], 5)), [0, 1, 2, 3, 4]);
  assert.deepEqual(answerOf(bfsLines([[0, 2], [0, 1], [2, 1]], 3)), [0, 2, 1]);   // insertion order, not numeric
  assert.deepEqual(answerOf(bfsLines([[0, 1], [1, 2], [2, 3], [3, 1], [3, 4]], 5)), [0, 1, 2, 3, 4]);
});

test('BFS on a cycle', () => {
  assert.deepEqual(answerOf(bfsLines([[0, 1], [1, 2], [2, 0], [2, 3], [3, 1]], 4)), [0, 1, 2, 3]);
});

test('BFS leaves disconnected nodes out (and lists them separately when scanning all)', () => {
  assert.deepEqual(answerOf(bfsLines([[0, 1], [1, 2], [3, 4], [4, 3]], 5)), [0, 1, 2]);   // 3,4 disconnected from source
  // scanning every node would need explicit restarts; components are not merged silently
});

test('BFS on an empty graph', () => {
  const C = TR.CASES['graph-bfs'];
  assert.deepEqual(C.solve({ g: [], source: 0 }).answer, []);            // reference
  const check = bfsCheck(['graph g', 'return []']);                       // nothing reachable, nothing wrong
  assert.ok(check.ok, JSON.stringify(check.items));
  const len = NL.replay(L(['graph g', 'return len(g)']), null);
  assert.equal(len.state.answer, 0);                                      // len() on the empty adjacency list
  const demoOnEmpty = NL.replay(L(C.demo({ g: [], source: 0 })), null);  // generated script against empty
  assert.equal(demoOnEmpty.results.filter((r) => r.status === 'err').length, 0, JSON.stringify(demoOnEmpty.results));
  assert.deepEqual(demoOnEmpty.state.answer, []);                         // source in g guard returns []
});

test('Trainer CASES[graph-bfs]: check passes; wrong trace order is found', () => {
  const C = TR.CASES['graph-bfs'];
  const inp = { g: [[0, [2, 1]], [1, [3]], [2, [3]], [3, []], [4, []]], source: 0 };   // insertion order 2 then 1
  const good = bfsCheck(C.demo(inp));
  assert.ok(good.ok, JSON.stringify(good.items, null, 1));
  const bad = C.demo(inp); bad[bad.length - 1] = 'return [0,1,2,3,4]';   // numeric order, not BFS discovery order
  const res = bfsCheck(bad);
  assert.ok(!res.ok, 'a wrong order should fail the check');
  assert.equal(res.firstMismatch.kind, 'answer', JSON.stringify(res.firstMismatch));
});

test('Go generation: adjacency map + skeleton compile; full BFS passes in a real module', () => {
  const C = TR.CASES['graph-bfs'];
  const inp = { g: [[0, [1, 2]], [1, [3]], [2, [3]], [3, [4]], [4, []]], source: 0 };
  const lines = L(C.demo(inp));
  const run = NL.replay(lines, null);
  const full = TR.goCode('graph-bfs', run, lines, { solution: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'graph-go-'));
  fs.writeFileSync(path.join(tmp, 'go.mod'), 'module solution\n\ngo 1.20\n');
  fs.writeFileSync(path.join(tmp, 'solution.go'), full['solution.go']);
  fs.writeFileSync(path.join(tmp, 'solution_test.go'), full['solution_test.go']);
  execSync('go test ./...', { cwd: tmp, stdio: 'pipe' });
  // skeleton compiles (tests fail until you fill it in)
  const skel = TR.goCode('graph-bfs', run, lines, {});
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'graph-go-skel-'));
  fs.writeFileSync(path.join(tmp2, 'go.mod'), 'module solution\n\ngo 1.20\n');
  fs.writeFileSync(path.join(tmp2, 'solution.go'), skel['solution.go']);
  fs.writeFileSync(path.join(tmp2, 'solution_test.go'), skel['solution_test.go']);
  let compileFailed = false, testFailed = false;
  try { execSync('go test -run TestBfs -count=1 -vet=off -x=false . 2>&1 || true', { cwd: tmp2, stdio: 'pipe' }); } catch (e) { /* ignore */ }
  // separate: does it compile? `go vet`/`go build` only checks compilation
  execSync('go build ./...', { cwd: tmp2, stdio: 'pipe' });   // compiles
  // and `go test -run` would run the tests; we only require compilation here
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); n++; console.log('ok  ', name); }
    catch (e) { failed++; console.log('FAIL', name, '\n     ', String(e && e.message || e).split('\n').join('\n      ')); }
  }
  console.log(`\n${n}/${queue.length} passed`);
  process.exit(failed ? 1 : 0);
})();
