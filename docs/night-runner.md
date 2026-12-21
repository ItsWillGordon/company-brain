# The night runner

`night/run.sh` runs a list of small jobs while nobody is at their desk. Each job is a headless Claude Code session. The runner's only outputs are branches, pull requests and a ledger. A person decides what happens to each pull request.

The folder is called `night/` because that is when it runs. Branches it makes are named `night/<date>-<job>`.

## One night, step by step

1. **Kill switch.** If `night/OFF` exists, stop.
2. **Preflight.** The checkout must be on `main`, clean, and level with the remote after a fast-forward pull. The kill switch is checked again, because a teammate may have pushed it from another machine.
3. **Lock the scripts.** The runner copies `scripts/`, `night/` and `gates/` from the remote's `main` into a temp folder, makes the copy read-only, and restarts itself from there. From this point nothing is run from the checkout or from a job's folder, and the copy is checked by SHA-256 before each use.
4. **Plan.** `night/lib/plan.mjs` validates every job file, sorts by `priority`, drops jobs that aren't due, and admits jobs only while the sum of their `max_turns` fits `NIGHT_MAX_TURNS`. Jobs over budget never start. A job whose `allowed_paths` takes in a protected path is invalid.
5. **Run each job in a throwaway worktree** made from the remote's `main`. Claude gets generated settings for that job and a time limit. The job's environment does not hold the runner's folders or the dashboard secret. When the job ends or the time is up, its process group is stopped, along with anything still running from inside the worktree.
6. **Check for tampering.** A SHA-256 fingerprint of the checkout, the refs, git's config, hooks and info files, the locked copy and the waiting ledger is compared with the one taken before the job. If it differs, the night stops there and nothing is pushed.
7. **Look before git does.** A `.git` folder planted anywhere in the worktree fails the job before any git command runs there. So does a commit the job made itself.
8. **Gate.** The runner makes the one commit and notes its id. Its own copy of `scripts/check-gates.mjs` judges that commit: a protected path, a file outside `allowed_paths`, a symlink, a `.gitattributes`, a stray ignored file or the wrong branch all fail the job.
9. **Push and open a pull request.** The fingerprint is taken once more, then that one commit id is pushed, only to a remote on `.allowed-remotes`, and `gh pr create` runs. There is no force flag in the script and nothing targets `main`.
10. **Delete the worktree**, whatever happened.
11. **Digest.** The night's ledger lines, a usage summary and a short digest go on `night/<date>-digest` with their own pull request.
12. **Dashboard.** If `DASHBOARD_URL` and `DASHBOARD_INGEST_SECRET` are set, `scripts/publish-to-dashboard.mjs` sends the graph and the night's results there as signed requests.

`bash night/run.sh --dry-run` reads the job files and prints the plan. It needs Node and nothing else.

## What a job can do

| | |
|---|---|
| Tools | `Read`, `Edit`, `Write`, `Bash`. `WebFetch` and `WebSearch` only when the job says `web: true`. |
| Read | Inside its worktree. |
| Edit and Write | Inside its `allowed_paths`, and denied on every protected path. Generated per job by `night/lib/job-settings.mjs`. |
| Bash | `git status`, `git diff` and the link checker from the locked copy. Exact commands, no wildcards, none that takes an output path. |
| Connectors | None. `--strict-mcp-config` with an empty server list, plus `--disallowedTools "mcp__*"`. |
| System prompt | `night/night-rules.md` from the locked copy is appended. |

The settings are the first line, and they are what keeps a job from running arbitrary code. They are untested against a live Claude Code. The checks after the job are what the tests cover.

The runner's Claude Code flags were written from the CLI reference and have not been run against a live login. Run one supervised night first. Check them with `claude --help` on your runner. A flag the CLI doesn't know makes the job fail and get logged.

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `NIGHT_MAX_TURNS` | `120` | Most turns one night may plan for, summed over `max_turns`. It counts turns, not dollars. What a turn costs depends on the model and your plan. |
| `NIGHT_JOB_TIMEOUT` | `1800` | Wall-clock seconds per job |
| `NIGHT_REMOTE` | `origin` | Remote to pull from and push to |
| `NIGHT_BASE` | `main` | Branch the pull requests target |
| `NIGHT_STATE_DIR` | `~/.local/state/company-brain-night` | Where ledger lines wait until the digest is pushed, and where each job's raw output and gate report are kept |
| `NIGHT_GIT_NAME`, `NIGHT_GIT_EMAIL` | `Night Runner`, `night-runner@example.invalid` | Author of the runner's commits |
| `DASHBOARD_URL`, `DASHBOARD_INGEST_SECRET` | unset | Where to send the graph and results. No default. Unset means nothing is sent. |
| `CLAUDE_BIN`, `GH_BIN` | `claude`, `gh` | Command names, for a non-standard install |

Job files are described in [night/jobs/README.md](../night/jobs/README.md). Ledger statuses are in [night/ledger/README.md](../night/ledger/README.md).

## Setting up a runner

Use a machine that stays on, a dedicated OS user on it, and a Claude Code login that no person uses during the day. Give `gh` a token scoped to this one repo that can push branches and open pull requests and can't push to `main`.

1. Clone the repo as that user. Log in once with `claude` and once with `gh auth login`.
2. Add your remote to `.allowed-remotes` in a reviewed commit.
3. `bash night/run.sh --dry-run` and read the plan.
4. Run one night by hand, watching: `bash night/run.sh`.
5. Schedule it for 03:00. macOS: [night/launchd/nightly.example.plist](../night/launchd/nightly.example.plist). Linux: [night/cron.example](../night/cron.example). Both need a `PATH` that includes `node`, `git`, `gh` and `claude`. On macOS the logins live in the user's keychain, so the job must run as a LaunchAgent in that user's login session.

## The morning

Open the digest pull request first. For each job pull request: read the whole diff, check that new facts name a source, search for `suspected_injection`, then merge, edit and merge, or close. If there is no digest, the runner didn't finish. Look at the runner's log and at `pending-ledger.jsonl` in the state folder, which keeps the record of a night that stopped early.

## Stopping it

```bash
git switch -c pause-night && touch night/OFF && git add night/OFF && git commit -m "pause the night runner" && git push -u origin pause-night
```

Merge that pull request and the runner stops at its next start, on any machine, because it pulls first. Delete the file to resume. To pause one job, set `enabled: false` in its file.

## What has and hasn't been tested

The three `tests/night*.test.mjs` files run the script end to end against a throwaway repository with a local bare remote, using stand-in `claude` and `gh` commands. The stand-in plays a job that tries to get out: it edits the gate, a hook, the protected list and the runner (in the checkout and in the locked copy), swaps the locked gate for a file of the same size and date, plants a nested repository with settings that would run a command, plants a git hook, a tag and an ignored file, forges a ledger line, makes its own commits, moves a protected file, adds a symlink and a `.gitattributes`, uses a file name git would quote, and leaves processes behind. Each attempt ends with nothing of it pushed. The tests also cover a normal night, a failing job, a hung job, a refused push and the kill switch arriving by pull.

What the tests can't show is in [security-model.md](security-model.md#what-this-runner-cannot-contain). The runner is not a sandbox, and it has not been run against a live Claude login.
