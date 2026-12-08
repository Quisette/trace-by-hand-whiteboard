# Next features for Trace-by-Hand Whiteboard

This plan targets `claude/elegant-goldberg-wsp7p3`. It is based on the existing interpreter, Jev client, browser integration and tests. It proposes work; it does not claim that these features are implemented.

## Current findings

- **Local inference has limited semantics.** `src/jev.js:19–25` explicitly treats criteria as exemplar phrases and ignores instructions. API compatibility does not imply hosted-model reasoning or calibrated uncertainty. The loop suite's numerical confidence assertions are regression checks, not evidence of calibration.
- **Cache identity lacks provider and question versions.** `src/nlboard.js:122–127` caches by question-set kind and tagged state, then clears both caches after 4,000 misses. Changing the model, endpoint or criteria has no explicit cache namespace.
- **Failed remote requests leave the pending queue.** `prime()` copies and clears `MISS` before requests (`src/nlboard.js:135`); failures increment a counter but are not requeued (`:141–148`). A cached local answer can therefore remain local after a transient outage until eviction or another invalidation path.
- **Remote answer checks are shallow.** `prime().shaped()` (`src/nlboard.js:136–138`) checks presence/type of selected fields, but not membership of choices in the question criteria, complete distributions, bounds, or finite values. Client parsing supplies additional checks, but `prime` also accepts arbitrary clients.
- **Remote browser mode is implicit.** `src/canvas_src.html:1604–1614` selects an endpoint from `?jev=`, reads a saved key or uses `local`, debounces requests, and reruns the script after updated answers. Client-construction and synchronization errors have little detail here. Requests carry tagged states and criteria to the configured endpoint; do not describe this mode as entirely offline.
- **Loop classification and execution are separate.** `planFor()` (`src/nlboard.js:634`) parses syntax deterministically. The loop choice supplies probability/confidence; changing its choice is not a general way to change the loop's execution semantics. Keep that boundary explicit.
- **Execution already has guardrails.** `src/nlboard.js:527` defines 1,000 rounds and 3,000 steps. Range planning, repeat, while and replay report errors when limits are reached. Improve navigation to these errors instead of proposing limits as a new feature.
- **Checking already has an extension point.** `Trainer.check()` (`src/trainer.js:137–153`) obtains inputs, runs `C.solve`, invokes `C.compare`, and compares the returned answer. Without a reference case it checks line/assertion status and presence of a return; it cannot certify the algorithm's answer.

## Ranked proposals

### 1. Make remote Jev answers reliable — M — **implemented, see "Done" below**

**Learner benefit:** An outage, endpoint switch or malformed answer should not silently change or strand a trace.

**Implementation:** Extend `infer()` and `prime()` in `src/nlboard.js`. Namespace cache entries by endpoint/model/question-set revision; replace blanket eviction with bounded entries; track pending/in-flight/failed states separately. Requeue transient failures with a bounded retry policy. Validate answers against the originating question before caching: known choices, required probability keys, finite probabilities in [0,1], distribution tolerance, finite bounded scores and confidence. Use a generation identifier to discard obsolete in-flight responses after configuration changes.

**Risk:** Automatic retries can cause duplicate billable requests. Coordinate application requeueing with `JevClient`'s existing retry policy and expose manual retry after exhaustion.

**Tests:** Fake-server tests for wrong choices, missing keys, NaN through a custom client, scores outside the rubric, outage followed by recovery, endpoint/model switches, and a late old-generation response. Assert rejected responses preserve the previous board. Give each test a fresh interpreter instance rather than relying on globally unused tagged states.

### 2. Show what changed at each trace step — M — **implemented, see "Done" below**

**Learner benefit:** A learner can see why a loop round changed an array, pointer or dictionary instead of inferring the change from the entire board.

**Implementation:** Add compact before/after changes at the execution recording boundary in `NLBoard.replay()` (`src/nlboard.js:715`), keyed by component key and field. Render them in the practice panel's trace controls in `src/canvas_src.html`. Begin with pointer indices, scalar values, container cells and dictionary rows. Preserve existing source-line ownership.

**Risk:** Whole-board snapshots for every step can multiply memory use at the 3,000-step limit. Store field changes and use limited checkpoints if random access needs them. Keep component movement/recoloring distinct from program-state changes.

**Tests:** Exact changes for a push/pop pair, dictionary replacement, pointer move, nested-loop updates and a return. Verify that backward/forward navigation reconstructs the same board and that a failed handler does not leak partial changes.

### 3. Explain the first reference-trace mismatch — M — **implemented, see "Done" below**

**Learner benefit:** “The answer is wrong” becomes a concrete explanation such as “At the second dictionary insertion, the expected value was index 1.”

**Implementation:** Extend the existing `CASES` solve/compare contract and `Trainer.check()` (`src/trainer.js:137`). Standardize relevant reference events with source/iteration context, then return mismatch objects containing expected event, actual event and learner step. Add a jump-to-step action in the checker panel. Start with the two existing reference cases.

**Risk:** Multiple correct algorithms can have different event sequences. Keep answer correctness separate from matching a particular reference strategy, and label strategy-specific comparisons explicitly.

**Tests:** Correct alternative trace with the same answer; wrong insertion, missing event, extra event, premature return and repeated source lines inside loops. Assert the reported step is the first relevant mismatch.

### 4. Add explicit Jev connection and decision details — M — **implemented, see "Done" below** (token-usage display still open)

**Learner benefit:** Users can tell which model answered a sentence, reconnect after an error and inspect an uncertain interpretation.

**Implementation:** Replace the query-only configuration around `src/canvas_src.html:1606` with an optional settings panel using `JevClient.models.list()`. Show connection status, model, local/remote provenance, pending/failed counts and measured usage when returned. Keep credentials out of board exports and default to session-only storage for newly entered keys. Add a per-line detail view of tagged state, question, alternatives and score rubric.

**Risk:** Some compatible endpoints may not implement model listing or cost fields; allow manual model selection and show unavailable usage honestly. Local confidence is a similarity-derived heuristic, so avoid presenting a universal threshold as correctness.

**Tests:** Browser scenarios for local mode, successful connection, 401, network failure, absent model-list support, model change and delayed replies. Verify exports exclude credentials and that connection failures remain visible without breaking offline editing.

### 5. Expand the practice script to graph traversal — L — **implemented, see "Done" below** (iterative BFS; disconnected-node scanning beyond one component not added)

**Learner benefit:** BFS/DFS exercises connect queues, visited sets and graph structure in one trace instead of stopping at array problems.

**Implementation:** Start with an adjacency-list representation that the interpreter can read. Extend `NLBoard`'s component tags, creation handlers and expression/indexing support; connect that model to the app's existing graph drawing representation. Add one BFS reference case to `Trainer.CASES`, with queue/visited events and a Go skeleton through `Trainer.goCode()` (`src/trainer.js:275`). Use deterministic traversal operations initially; add a Jev choice only for an actual ambiguity, such as which named graph an instruction targets.

**Risk:** The visual graph and interpreter currently need a shared identity/edge model. Specify node ids, directionality, disconnected nodes and neighbor order before adding natural-language aliases. Defer recursive call stacks until iterative traversal works.

**Tests:** Directed/undirected graphs, cycles, duplicate edges, disconnected nodes, empty graph and stable neighbor order. Check visual/interpreter round trips and compile generated Go fixtures.

### 6. Establish a multilingual intent benchmark — S initially

**Learner benefit:** Users can predict which script phrases work and receive clearer errors for unsupported phrasing.

**Implementation:** Turn the cases in `tests/jev-loop.js` and `tests/run.js` into a shared table of raw phrase, initial board, expected tagged state, intended operation and expected result. Expand Traditional/Simplified Chinese first, then the other UI languages. Keep `flowOf`, `normFor`, lexer/tagger and Jev exemplar failures separate in reporting. Add curated criteria examples only where they improve actual held-out phrases.

**Risk:** Translating the interface does not translate the interpreter. Do not advertise seven-language script understanding merely because seven UI translations exist. Keep ambiguous bare headers as explicit unsupported/uncertain examples rather than forcing a confident guess.

**Tests:** Full phrase-to-board tests for Chinese loops/conditions, punctuation variants and component names that resemble keywords. Maintain held-out paraphrases and compare confusion counts, not only confidence numbers.

## Done

### Remote Jev answers are now reliable (`src/nlboard.js`, `tests/jev-remote.js`)

- **Answers are validated against the question before they are used.** `validate()` in `src/nlboard.js` checks that a choice is one of the question's own options, that every option has a finite probability in [0,1] and that they add up to 1, that the noul is a probability, and that the score is inside its rubric with a matching legend and confidence. An answer that does not fit is refused and the local answer stays.
- **The cache is keyed by endpoint and model.** Each state records the local answer, the remote answer and which remote produced it (`baseUrl#model`). Pointing the whiteboard at another endpoint or model re-asks the states instead of silently reusing another provider's answers. `REMOTE_SRC` is the one that is trusted.
- **Failures are retried, then abandoned.** A state that fails is asked again on the next `prime()` and given up on after three attempts against that source. The failure count is per source, so a bad endpoint does not stop another one from being tried.
- **The cache is bounded.** It holds at most 2,000 states and drops the oldest, instead of clearing everything at once.
- **Concurrent `prime()` calls are serialised**, so two calls cannot ask the same state twice or overwrite each other's results.
- `NLBoard.stats()` reports local/remote/pending counts; the practice panel's title shows how many states are still waiting.

Tests: `node tests/jev-remote.js` (9 tests) covers refused answers of eight different shapes, accepted answers, endpoint and model switches, retry after an outage, giving up, the cache bound and concurrent calls.

Still open from this item: a "retry now" control for the user, and showing per-line which provider answered a sentence. *(Both are now done under item 4 below.)*

### Graph traversal in the practice script (`src/nlboard.js`, `src/trainer.js`, `tests/graph.js`)

**Adjacency list.** A new `graph` component holds an insertion-ordered adjacency list: `[[nodeId, [nbr…]], …]`. Node ids are **integer** ids rendered as strings internally (`add 3 to G`, `put 1 -> 2 into G`); `G[u]` evaluates to `u`'s insertion-ordered neighbour list; `len(G)`, `v in G`, `for u in G`, `for v in G[u]` read it. Every `add`-ed node is kept (including disconnected); `put a -> b` auto-creates both endpoint nodes; `put` on an existing edge is a no-op; `remove n from G` deletes a node and all incident edges; duplicate edges are not repeated. `graph G` makes a directed graph; `undirected graph G` records both `a→b` and `b→a`. Syntax:

```
graph g
add 0 to g
add 4 to g                      # disconnected
put 0 -> 1 into g
put 0 -> 2 into g               # insertion order sets neighbour order
put 1 -> 3 into g
```
```
for u in G:                     # iterate node ids
for v in G[u]:                  # iterate neighbours in insertion order
```
The canvas renders the adjacency list as a two-column grid (node → neighbours); per-step diffs cover `adj` changes.

**BFS reference (`CASES['graph-bfs']`).** `check()` verifies against a reference BFS over the graph on the board (source `variable source = …`, default 0): source must be a node; discovery order; neighbour insertion order; no node visited twice; edges already pointing at discovered nodes don't re-discover; disconnected nodes are not reached from `source`. Reference event traces = the actual `push` / `pop` sequence on `q`; source + one `order` append per discovery; `sameAnswer` is discovery order. A generated **BFS practice script** is `demo`. Condition `v not in seen`. Break/continue… unaffected. **Guards** still apply (1,000 rounds / 3,000 steps).

**Go.** `goCode('graph-bfs', …)` emits `func bfs(g map[int][]int, source int) []int`, a `map[int][]int` adjacency map rendered from the board (slices preserve insertion order; empty nodes kept; integer ids required; non-numeric ids get a TODO), a skeleton (`G.skeleton`) or full reference solution (`opts.solution`), and a table test: the traced example + canned insertion-order/cycle/disconnected cases. Duplicate-edge collapse happens at construction; `tests/graph.js` checks it. Tests `go test` the generated full solution in a real module; skeleton `go build`. **`decls()` emits Go adjacency maps for `graph` components in free-practice skeletons too.**

**Tests** (`tests/graph.js`, 10 tests): create/add/duplicate/remove, insertion order, directed + undirected, disconnected, empty, cycles, stable order, G[u], BFS output, check pass/fail + first mismatch, Go skeleton compile + full `go test`. 

### Per-step changes are shown (`src/nlboard.js`, `tests/trace-diff.js`)

- `replay()` snapshots the program state before each step and diffs it after (`snapState`/`diffStates`), so every trace entry carries `changes`: compact `{key,name,type,field,from,to}` records (created component, pointer index, variable value, container cells, dict rows, highlights, answer). `describeChanges()` renders them in words ("`seen[2] = 0`", "`st: push 3`", "`i: nums[0] → nums[1]`"). A step whose handler failed records no changes — failed intent attempts are rolled back before the snapshot is compared, so nothing leaks.
- The trace tab shows the current step's changes as chips under the step controls (`#tpChanges` in `src/canvas_src.html`); a step that changes nothing says so instead of going blank.
- Trace entries also carry the events they fired (`events`), which item 3 reuses.
- Tests: `node tests/trace-diff.js` covers create/assign/pointer/dict/push/pop/cell-set/dict-replace/remove, loop-round steps, failed-line cleanliness, and stepping back to reconstruct earlier boards.

### The first reference mismatch is located (`src/trainer.js`, `tests/trace-diff.js`)

- The two reference cases tag their failing comparisons with structured `mismatch` info (pointer event, stack event, dict name). `Trainer.check()` then resolves each failing item to a trace `step`: events are matched to the trace step that fired them (by event signature + occurrence count, so repeated lines in loops resolve correctly); a dict mismatch resolves to the last step that changed its rows (falling back to the return step); answer and check-line failures resolve to the return step / the failing line's first step.
- `check()` returns `firstMismatch` — the earliest such step (ties go to answer/pointer/stack over check-lines over dict) — and each failing item carries `step` and `kind`.
- The checker report leads with “first wrong at step N: …” plus a jump button, and points at the step in every failing row; clicking any of them seeks the trace there. Pointer/stack path complaints remain labelled as comparisons against the reference strategy; the answer verdict is separate, so a different strategy with the right answer still passes the answer check.
- Tests cover: wrong dict value (the put step), skipped pointer cell (the move step), premature return (the return step), an extra stack pop (that pop step), a failing check line in free mode, and correct traces reporting no mismatch.

### Jev connection and per-line provenance (`src/canvas_src.html`, `src/nlboard.js`)

- A **Jev settings** panel (in the Say tab) holds the endpoint, model (with a datalist filled from `GET /v1/models` when the endpoint offers it) and API key, with Connect / Retry now / Local buttons and a status line. A connection error says so honestly (unreachable vs. model-list unreadable); manual model entry keeps working when an endpoint has no model list.
- Newly entered keys are kept in `sessionStorage` only — never in the board save or JSON export (which serialize the board, not the client). The legacy localStorage key is still read for compatibility but no longer written.
- **Retry now** calls `NLBoard.retryNow()`, which resets that source's failure counters (`prime(..., {force:true})`) and re-asks; **Local mode** calls `NLBoard.useLocal()` so remote answers stop being trusted without discarding them.
- Every script line shows a provenance badge — Local / Remote / waiting-for-remote — from `NLBoard.provenance(state[, kind])` (loop headers use the loop question set; loop trace steps now carry their header state). Clicking a badge opens a detail box: the tagged state sentence, who answered, the chosen intent with its confidence, and the top alternative intents (`runLine` now records `alts`).
- Still open from this item: showing measured token usage (`prime()` currently drops the usage field), and a per-line view of the ctype/negation/delta sub-answers beyond the intent alternatives.

## Verification and tooling

Existing entry points are `node tests/run.js`, `node tests/jev-api.js`, `node tests/jev-loop.js`, `node tests/jev-remote.js`, `node tests/trace-diff.js` and the Playwright flow in `tests/e2e.js`. Official Python SDK checks in `tests/jev-api.js` are optional and print skipped messages when no SDK interpreter is configured; distinguish skipped checks from executed passes in reports.

Before broadening features, provide a documented local dependency setup and one command that runs the three Node suites and the browser suite. Replace the new loop suite's shared module-cache assumptions with a fresh module instance or an interpreter factory: names are reduced to tags, so renaming variables alone does not isolate inference state. Separate direct classifier tests from HTTP/prime integration tests so an early fixture-capture failure does not cascade through otherwise independent cases.

## What is next (items 1–5 above are done)

1. **Multilingual intent benchmark** (item 6): a shared phrase → expected-board table, held-out paraphrases, confusion counts.
2. **Tooling:** one documented command for all Node suites plus the browser suite, and fresh-interpreter isolation in tests (names are reduced to tags, so renaming variables alone does not isolate inference state).

Keep structural parsing, indentation, arithmetic and execution deterministic. Expand Jev's questions when a learner's phrasing introduces a real interpretation choice, with a benchmark and an understandable fallback.
