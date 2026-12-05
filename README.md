# proof-anything

**Don't trust the rewrite. Replay it.**

1 golden trace · every case your users actually hit · stdout + stderr + exit code compared · a verdict a machine can enforce

`proof-anything` is a tiny, language-agnostic verification gate for rewrites, ports and refactors. The workflow:

1. **Record** — run a set of cases against the *original* implementation and store its behaviour (stdout, stderr, exit code) in a golden trace file.
2. **Rewrite** — let whoever (or whatever) writes the new implementation do its work.
3. **Replay** — run the same cases against the *candidate* and diff every output against the golden trace. Any difference fails the gate.

```bash
node proof.js record --config proof.config.json   # capture the reference
# ... write the replacement ...
node proof.js verify --config proof.config.json    # exit 0 = behaviour matches
```

No dependencies, no framework lock-in: reference and candidate can be any
executables, in any languages, as long as they can be run from a shell. See
`proof.config.example.json` for the config format — cases carry args, stdin
and env; `normalize` rules redact volatile output (timestamps, temp paths,
random ids) before comparison.

## Why this exists

Agents now write production code faster than humans can review it, and the
review question that actually matters is rarely "is this code pretty?" — it
is **"does it still behave like the thing it replaces?"** Behaviour is
recordable. So record it *before* the rewrite, and make the comparison a
gate the rewrite cannot pass by being convincing.

This is the discipline we apply to our own ports and matcher rewrites, and
the pattern was popularised for large migrations by
[rust-anything](https://github.com/erkamyaman/rust-anything), which uses
recorded traces to gate a piecemeal migration to Rust. This project is an
independent, minimal implementation of that gate pattern for *any*
language pair — no code is shared with it.

## Honesty box

- A golden trace proves equivalence **on the recorded cases only**. Cases
  you never recorded are behaviour you never specified. Curate the case set
  like you would a contract: typical inputs, edge cases, error paths.
- Exact-output comparison is strict by design. If your program's output is
  legitimately nondeterministic, either seed it, sort it, or redact the
  volatile parts with `normalize` — do not weaken the gate with fuzzy
  matching, or it will pass real regressions too.
- Recording a trace from a buggy original preserves the bugs. That is
  sometimes exactly what a port needs (bug-for-bug compatibility) — say so
  in the commit message when it is.

## Tests

```bash
node --test proof.test.js
```

Records a bash reference slugifier, then replays it against a faithful Node
port (must pass), a subtly buggy port (must fail, naming the case), and a
timestamped pair absorbed by a `normalize` rule (must pass).

## License

MIT © hhelll
