# Evals

A shared skill changes what happens on every machine, so a change to one should be measured before it is merged. Each skill gets a few cases. A case is an input, a list of checks, and a reference answer.

```bash
node evals/run-evals.mjs
```

With no options the harness grades the reference answers that are saved in the case files. That needs no model and no login. It proves the checks themselves work, and it runs in CI.

To grade fresh output, give it a command. The case's prompt goes in on stdin and whatever comes out on stdout is graded:

```bash
node evals/run-evals.mjs --cmd 'claude -p --max-turns 5'
```

## Checks

| Check | Passes when |
|---|---|
| `contains: text` | The output includes the text (case ignored) |
| `not_contains: text` | It doesn't |
| `has_heading: Name` | A markdown heading with that exact name exists |
| `max_words: 200` | The output is no longer than that |
| `min_words: 20` | The output is at least that long |
| `matches: regex` | The regular expression matches (case ignored) |

Checks describe properties of a good answer. They don't compare against one exact text, because two good answers rarely match word for word.

## Adding a case

Create `evals/<skill>/cases/<name>.md` with `## Input`, `## Checks` and `## Recorded output`. Write cases for the ways the skill has gone wrong. The three here are synthetic: the people and events in them are invented, and the recorded outputs were written by hand.

`evals/` is a protected path, so a night job can't lower the bar it is measured against.
