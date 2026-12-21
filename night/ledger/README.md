# Ledger

What the night runner did, kept in git next to the work it produced.

| File | Contents |
|---|---|
| `runs-YYYY-MM.jsonl` | One JSON line per job per night. Appended by the runner, never edited by hand. |
| `digest-YYYYMMDD.md` | The morning summary for that night. |

Both arrive in the nightly digest pull request. Until then the lines wait in a file outside the repo (`NIGHT_STATE_DIR`), so a night that fails halfway still leaves a record. This folder is empty in the template because the runner has not been run here.

## One ledger line

```json
{"run_id":"night-20261221-4242","job":"broken-links","date":"2026-12-21","start":"2026-12-21T08:00:04Z","end":"2026-12-21T08:01:40Z","model":"haiku","max_turns":10,"branch":"night/20261221-broken-links","pr_url":"https://github.com/your-org/company-brain/pull/12","status":"success","error":null}
```

`error` is a short fixed phrase written by the runner. The runner copies nothing the model printed into the ledger. That output stays in a file on the runner. The waiting ledger is hashed before and after every job, and a line added by anything else stops the night.

| `status` | Meaning |
|---|---|
| `success` | Branch pushed and pull request opened |
| `no-changes` | The job ran and changed nothing |
| `failed` | Claude exited with an error or ran past the time limit. The branch stays on the runner. |
| `gate-violation` | The job touched a protected path, left its allowed paths or left stray files. Not pushed. |
| `tampered` | Something outside the job's worktree changed while it ran. The night stopped. |
| `push-failed` | The remote refused a plain push, or isn't on the allowlist. Nothing is ever forced. |
| `pushed-no-pr` | The branch is on the remote but the pull request could not be opened |
| `skipped-budget` | Dropped before starting because the night's turn budget was used up |
| `invalid` | The job file failed validation and was not run |

A morning with no digest pull request means the runner did not finish. Check the runner's log first.
