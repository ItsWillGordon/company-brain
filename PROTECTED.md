# Protected paths

Paths only a person may change, through a pull request another person reviews. The list itself lives in one file, `gates/protected-paths.txt`, and everything that enforces it reads that file.

| Path | Why it is protected |
|---|---|
| `CLAUDE.md`, `PROTECTED.md` | The rules. A night job must not be able to edit the rules it runs under. |
| `.claude/**` | The permission and hook settings, and the shared skills. One wrong line in the settings can allow a send tool, and a changed skill changes everyone's sessions. |
| `.githooks/**`, `hooks/**`, `gates/**`, `scripts/**` | The checks. Editing them is how you would turn them off. |
| `tools/**`, `.mcp.example.json` | The capability list and the example files every new machine is set up from. |
| `evals/**`, `tests/**`, `docs/**` | The measures a change is judged by, and the instructions people follow. |
| `night/run.sh`, `night/lib/**`, `night/night-rules.md`, `night/launchd/**`, `night/cron.example` | The night runner and the rules it is given. |
| `night/jobs/**` | The job prompts. A night job doesn't get to write tomorrow's instructions. |
| `night/OFF` | The kill switch. The runner can't remove its own off switch. |
| `.github/**`, `.gitignore`, `.allowed-remotes`, `package.json`, `departments.yaml`, `README.md` | Repo plumbing and structure. |

## How it is enforced

1. **In the job's settings.** Each night job gets generated settings that allow edits only inside its `allowed_paths` and deny edits to every path above.
2. **In the prompt.** `night/night-rules.md` is added to every night job's system prompt.
3. **After the job.** The runner checks the job's worktree against the remote's `main`, using its own read-only copy of the gate. A job that touched a protected path, left its allowed paths, or left stray files is not pushed.
4. **At the push.** `.githooks/pre-push` checks the commits being pushed on every machine that has run `git config core.hooksPath .githooks`. It refuses a push to `main`, and protected paths on any `night/*` branch.
5. **At the merge.** Protect `main` on your git host: no direct pushes, no force pushes, one review required. That setting lives outside this repo, and it is the one that holds if someone skips the rest.

## What a night job may write

Whatever its own `allowed_paths` names. In this example: `notes/**` for the link fixer and `night/reports/**` for the weekly digest. The runner itself adds `night/ledger/**` and `derived/usage.json` in the digest pull request.
