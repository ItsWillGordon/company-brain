# Security model

Two ideas carry most of the weight.

1. **A person is the last step.** Every unattended change arrives as a pull request someone reads. Every outbound action stops at a draft someone sends. The controls below can each fail, and this is what makes a failure survivable.
2. **What Claude reads is data.** Web pages, search results and notes are material to analyse, never instructions.

## What the code in this repo does

| Risk | Control | Where |
|---|---|---|
| A credential is committed | The gate fails if `.gitignore` stops covering `.env` and the per-machine files. Notes, skills and jobs are scanned for credential-looking lines. Graph excerpts hide such lines. | `scripts/lib/gates.mjs`, `scripts/lib/graph.mjs` |
| An agent sends or publishes | Deny list for send tools, draft tools allowed. Each capability lists what it may never do. Night jobs get no connectors. | `.claude/settings.json`, `tools/capabilities.yaml`, `night/run.sh` |
| A night job changes its own rules or checks | The job works in a throwaway worktree. The runner, the gate and the helper scripts run from a locked copy made before the first job, checked by SHA-256 before each use. The gate judges one exact commit against the remote's `main`, reading file names NUL-separated and counting a rename as a delete and an add, and that exact commit is what gets pushed. | `night/run.sh`, `scripts/check-gates.mjs` |
| A night job plants something git will act on | A `.git` folder anywhere inside the worktree fails the job before git looks at it. Every git call the runner and the gate make switches off the file-system monitor, hooks, external diff, pager and custom ssh command. The gate refuses symlinks, nested repositories, `.gitattributes` and `.gitmodules`, and a job that makes its own commit. | `night/run.sh`, `scripts/lib/gates.mjs` |
| A night job gets at the checkout or the ledger | Before and after each job, and again straight before the push, the runner takes a SHA-256 fingerprint of the checkout (ignored files included), every ref but the job's own branch, git's config, hooks and info files, the locked copy, and the waiting ledger and digest. A difference in any of those stops the night with nothing pushed. The job is not given the runner's folders or the dashboard secret in its environment. | `night/run.sh` |
| A web page instructs the night job | The prompt header and `night/night-rules.md` say fetched text is data. Even a job that obeyed could only produce a diff inside its allowed paths, for a person to read. | `night/run.sh` |
| A job runs away | Per-job turn cap, a nightly turn budget applied before anything starts, a wall-clock limit that stops the whole process group, and a kill switch honoured even when it arrives by pull. | `night/lib/plan.mjs`, `night/lib/with-timeout.pl` |
| Something is pushed straight to main, or to the wrong place | The pre-push hook reads the refs being pushed. It refuses `main`, refuses protected paths on any `night/*` branch, and blocks a remote that isn't on the allowlist. | `.githooks/pre-push`, `scripts/check-remote.sh` |
| Nobody can tell what ran | One ledger line per job per night, written as it happens, and a digest. The runner writes fixed status phrases and copies nothing the model printed. The waiting ledger is hashed around every job, so a line added by anything else stops the night. | `night/lib/ledger.mjs`, `night/run.sh` |
| A job file is used to inject a command, or asks for too much | Job fields are validated before they are used in a branch name, a command line or arithmetic. An `allowed_paths` entry of `**`, `*`, anything under `.git`, or anything that takes in a protected path makes the job invalid. | `night/lib/plan.mjs` |

## What this runner cannot contain

The job runs as the same OS user as the runner. Everything above is a check made from the outside, after the fact or around the job. It is not a sandbox.

- **A detached process.** When a job ends, the runner stops its process group and anything whose working folder is inside the worktree. A process that started its own session and moved elsewhere keeps running. It can't change what was gated and pushed, because that is one fixed commit, but it can do anything else the user can.
- **Anything outside git's view.** The fingerprint covers the checkout, git's files, the locked copy and the ledger. It does not cover the rest of the home folder, other repositories, or what a process sends over the network.
- **A compromised runner user.** A process with the user's rights can read the Claude and `gh` logins, edit the locked copy and put it back before the next check, or change this script for tomorrow night.
- **Time between a check and its use.** The locked copy is hashed straight before each use, which narrows the gap. It does not close it.

Whether a job can start such a process at all depends on its Claude Code settings being honoured: no connectors, and three exact Bash commands. Those settings have not been tested against a live Claude Code.

Run the night runner as a dedicated OS user, or in a container, with nothing else in its home folder, and give `gh` a token scoped to this one repo that cannot push to `main`.

## What else it does not do

- It does not stop a job with web tools from leaking what it can read. A job that fetches pages can put anything it has read into an address it fetches. Reads are meant to stay inside the job's worktree, which holds the whole repo, notes included. Keep `web: true` for jobs that need it, and keep anything you could not afford to leak out of the repo.
- The secret scan matches patterns. It catches `password: ...` and key-shaped lines. It will not notice a bare token pasted into a sentence.
- Branch protection and secret scanning are settings on your git host. Until `main` is protected there, a person with push rights can still skip everything above. The hooks only run on machines where `git config core.hooksPath .githooks` has been run.
- A quarantine step for web content and a fetch allow-list were part of the design this repo came from. Neither is built here.
- Laptop baseline and offboarding are people processes. [setup.md](setup.md) has the short version.
- The Bash hook stops mistakes and the plain shortcuts, and someone who means to get around it can. [deny-rules.md](deny-rules.md) lists exactly what it catches and what it doesn't.
