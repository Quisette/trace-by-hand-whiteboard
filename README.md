# Trace-by-Hand Whiteboard · 手動跑題白板

A digital whiteboard for tracing algorithm problems by hand — drag in arrays, pointers, stacks, queues, dictionaries, sets, trees, linked lists, graphs and tables, then walk through a LeetCode problem step by step before you write code.

一個「寫 code 之前先手動跑一遍」用的數位白板：把陣列、指標、堆疊、佇列、字典、集合、樹、串列、圖、表格拉到畫布上，一步一步把題目跑一遍。

**Live:** https://draw.prod-stack.com

## Features

- Components: title, text, code, sticky note, array, pointer, stack, queue, dictionary, set, 2D array, variable, tree / list / graph nodes, table
- Drawing tools: pen, eraser, rectangle, circle, line, arrow, connectors
- Multi-select, copy/paste, layers, undo/redo, minimap, zoom
- "My boards": open a board for any LeetCode problem by number or title (3,000+ problems built in)
- Export / import as JSON; everything is saved in your browser (localStorage) — nothing is sent to a server
- 7 languages: 繁體中文, 简体中文, English, 日本語, 한국어, Français, हिन्दी (auto-detected; switch in the top-left, or use `?lang=en`)

## Practice script (natural language → board → Go)

Open **✎ Practice script** in the left panel. It turns a LeetCode problem into three steps:

1. **Say it** — write one sentence per line and the board builds itself:
   `array nums = [2,7,11,15]`, `variable target = 9`, `dict seen`, `pointer i at nums[0]`,
   `x = nums[i]`, `put x -> i into seen`, `move i to 1`, `push c onto st`, `pop st`, `return [seen[need], i]`.
   Chinese works too (`陣列 a = [1,2,3]`, `把 3 推入 st`, `2 在 seen 裡`, `回傳 true`).
2. **Trace it** — step through the script line by line; the board shows the state after the selected line, and
   chips under the step controls spell out what that step changed (`seen[2] = 0`, `st: push 3`, `i: nums[0] → nums[1]`).
   Check lines (`7 is not in seen`, `st is empty`, `x == 2`) are verified against the board, and **Check** replays a
   reference solution on the inputs that are on the board (pointer path, dict / stack contents, answer). When
   something is off, the report leads with the **first wrong step** ("dict seen is {2:5}, the reference has {2:0}")
   and every failing row jumps the trace to its step.
   Built-in cases: 1. Two Sum, 20. Valid Parentheses and Graph BFS (picked from the board's problem, the `title:`
   line, or `graph-bfs`); other problems run in free mode (check lines and the returned value only).
3. **Write it in Go** — a skeleton (or the reference solution) with the board's data structures declared, plus a
   table test that includes the example you traced. `training/go/` holds the output for the two built-in examples.

**Common syntax** (indentation makes a block, a trailing `:` is optional, and a body can also sit on the same line):

| | |
|---|---|
| loops | `for x in nums:` · `for i, x in enumerate(nums):` · `for i over nums:` (a pointer walks the array) · `for i in range(n)` / `range(a, b, step)` · `for i from 1 to 5` · `for k, v in seen.items():` · `while n > 0:` · `while st:` · `repeat 3 times` |
| branches | `if need in seen:` · `elif x > 3:` · `else:` · conditions can use `and` / `or` / `not`, `in` / `not in`, `is empty`, `== != < > <= >=` |
| graphs | `graph g` / `undirected graph g` · `add 3 to g` · `put 1 -> 2 into g` · `remove 3 from g` · `g[u]` (insertion-ordered neighbours) · `for v in g[u]:` · BFS check `graph-bfs`. Integer node ids; disconnected nodes kept. |
| jumps | `break` · `continue` · `return …` (stops the whole script; lines after it are shown as not run) |
| values | `a = st[-1]` · `top = pop st` / `top = st.pop()` · `peek st` · `len(nums)` · `x += 1` / `x++` |
| Chinese | `對每個 x 在 nums 裡` · `如果 … 否則` · `當 n > 0` · `重複 3 次` · `跳出` · `繼續` |

Every executed line is one step, so each round of a loop can be stepped through ("Trace it" shows `i = 1, x = 7 (2/4)`);
the Go skeleton mirrors the script's `for` / `if` / `else` structure with the steps as comments.

Every component made by a line belongs to that line: you can drag it, recolor it or copy it (a copy is an ordinary
component), but it can only be deleted by editing or deleting its line.

Sentences are understood by **Jev**, TypeSafe's "System One" model, which never writes text: it answers typed questions
about some content (a **Choice** of intent and component type, a **Noul** yes/no for negation, a **Score** for which way a
pointer steps) with probabilities, all in one call. The whiteboard asks Jev in its real API format
(`POST /v1/systemone`, see [docs/jev-api.md](docs/jev-api.md) for the survey of that API), and ships a local engine
that implements the same contract so everything works offline: `src/jev.js` is an exemplar matcher over tokens and
character trigrams (no network, no weights) and `tools/jev-server.js` serves it over HTTP, so the **official
`typesafe-sdk`** (or any Jev client) can point at it:

```bash
node tools/jev-server.js --port 8787                       # Jev-compatible API on http://127.0.0.1:8787
open public/index.html?jev=http://127.0.0.1:8787           # the whiteboard asks that API; local answers show first, the API's replace them
TYPESAFE_BASE_URL=http://127.0.0.1:8787 TYPESAFE_API_KEY=x python your_script.py   # the official Python SDK
```

`?jev=` accepts any compatible base URL, including the hosted `https://api.typesafe.ai` (the browser needs the
service's CORS policy to allow the call). The **Jev 設定** panel in the Say tab does the same job without editing the
URL: endpoint, model (filled from the endpoint's `GET /v1/models` when offered) and API key, with connect status,
a **Retry now** button for failed questions and a switch back to fully local answering. Keys entered there live in
session storage only — never in the board save or exports. Each line also carries a small badge showing whether the
local or a remote Jev answered it (click it for the tagged sentence and the alternatives). Remote answers are
validated against the questions they answer, cached per endpoint+model, and retried before being given up on.
`src/nlboard.js` turns the answers into board operations; `src/trainer.js` holds the cases, the checker and the Go generator.

## Project structure

```
src/canvas_src.html   # the app (single file: HTML + CSS + JS)
src/jev.js            # Jev's System One API contract + a local engine behind it (validation, answers, HTTP surface)
src/jev-client.js     # JevClient: fetch client with the official SDK's behaviour (auth, retries, typed errors)
tools/jev-server.js   # zero-dependency HTTP server for the local engine (POST /v1/systemone, GET /v1/models)
docs/jev-api.md       # survey of the real Jev API, assumptions, how the local engine reads a question
src/nlboard.js        # practice script: sentence → typed questions → board operations
src/trainer.js        # LeetCode cases, trace checker, Go generator
tests/run.js          # node tests (interpreter, checker, generated Go via go test)
tests/jev-api.js      # Jev API tests: wire format, validation, server + client, NLBoard.prime, official models / SDK (SDK_PYTHON)
tests/jev-loop.js     # Jev's loop questions: the header choice question, loop kinds, prime() over a real API
tests/jev-remote.js   # remote answers: validation, cache keyed by endpoint/model, retries, bounds
tests/trace-diff.js   # per-step changes, first-mismatch steps, Jev provenance and retryNow
tests/graph.js        # graph component, BFS reference, generated Go for graph traversal
tests/e2e.js          # browser test of the practice script (Playwright)
training/go/          # Go generated from the built-in example traces
i18n/                 # UI translations; keys are the Traditional Chinese source strings
data/problems.csv     # LeetCode problem list (id, title, slug, difficulty)
build.py              # builds public/index.html (embeds problems, translations and the JS modules)
public/index.html     # built, self-contained page
wrangler.jsonc        # Cloudflare Workers static-assets deploy config
```

## Build & deploy

```bash
python3 build.py          # -> public/index.html
npx wrangler deploy       # deploy to Cloudflare (needs your own account / domain)
```

Opening `public/index.html` directly in a browser also works.

```bash
node tests/run.js                                   # add --write to refresh training/go/
node tests/jev-api.js                               # SDK_PYTHON=/path/to/python adds the official models and SDK
node tests/jev-loop.js                              # Jev's for/while questions
node tests/jev-remote.js                            # remote Jev answers: validation, cache, retries
node tests/trace-diff.js                            # per-step changes, first-mismatch steps, provenance
node tests/graph.js                                 # graph component, BFS reference, generated Go
python3 build.py && NODE_PATH=$(npm root -g) node tests/e2e.js
(cd training/go && go test ./...)
```

## Adding UI text

Wrap any new user-facing string in `_T('…')` in `src/canvas_src.html`, add the same key to `i18n/source_zh-TW.json`, and add translations to each `i18n/<lang>.json`.

---

LeetCode is a trademark of LeetCode LLC. This project is not affiliated with LeetCode; problem titles are only used to link to the original problems.
