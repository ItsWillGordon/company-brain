# Claude Code for teams: a shared company brain

A working example of a small team running Claude Code from one git repo. The skills, the CLAUDE.md and the hooks are shared, a human approval gate sits in front of anything outbound, and a night runner drafts work as pull requests for a person to review.

![Terminal output of the night runner's dry run for 2026-12-22: nothing will be changed, pushed or sent, one job would run and end as a pull request into main, one is skipped](docs/img/night-dry-run.png)

A small team gets uneven results from AI when every person sets it up alone. The good prompt lives on one laptop, the rule about never emailing a customer lives in someone's head, and nobody can say what ran overnight. A marketing team running AI agents hits this early. I wanted one copy of the setup, versioned and reviewed like the rest of a team's shared work. I also wanted the rule that a person approves anything outbound to be enforced by settings and scripts, so it doesn't depend on a prompt being obeyed.

So this repo puts the setup in git. A `git pull` gives everyone the same skills and rules, and a change to either is a pull request. Anything addressed to someone outside the team stops at a draft that a person reads and sends.

The company in the example, Northfield Studio, is a six-person design studio with a few dozen demo notes. Northfield Studio is fictional. Any resemblance to a real business is a coincidence. The machinery around it comes from a repo I built to run AI work at a small company. The companion app that draws the knowledge graph is [company-brain-dashboard](https://github.com/ItsWillGordon/company-brain-dashboard).

## Run the Northfield demo

You need Node 22 or newer, git and bash. There is nothing to install, no login and no key.

```bash
git clone https://github.com/ItsWillGordon/company-brain.git
cd company-brain
node scripts/build-graph.mjs
```

```text
build-graph: read 38 markdown files
  nodes: 42 {"department":4,"skill":3,"job":2,"meeting":6,"playbook":9,"project":5,"reference":7,"person":6}
  edges: 123 {"mentions":59,"uses":4,"attended_by":29,"owned_by":17,"related":8,"in_dept":6}
  links that point nowhere: 1 (run scripts/check-links.mjs)
  wrote derived/graph.json
```

One demo note has a typo in a link, left there on purpose. The link checker finds it and exits 1, which is what it does whenever a link is broken:

```bash
node scripts/check-links.mjs
```

```text
check-links: 38 files checked, 1 broken
  notes/meetings/2026-12-14-studio-sync.md:17  [[brand-guidlines]] matches no note
```

Ask the night runner what it would do. A dry run starts no Claude session, makes no network call and changes nothing. The date is fixed so the output matches. It's a Tuesday, so the weekly job is skipped.

```bash
bash night/run.sh --dry-run --date 2026-12-22
```

```text
[dry-run] nothing will be changed, pushed or sent
[dry-run] skipping: git pull, the Claude login and the GitHub CLI
[dry-run] plan for 2026-12-22, budget 120 turns:
[dry-run] job broken-links (night/jobs/broken-links.md)
[dry-run]   would make a worktree of origin/main on branch night/20261222-broken-links
[dry-run]   would run: claude -p --model haiku --max-turns 10, limit 1800s
[dry-run]   tools: Read,Edit,Write,Bash. Connectors (MCP): none
[dry-run]   may write only: notes/**
[dry-run]   then: commit, gate, push that commit, open a pull request into main, delete the worktree
[dry-run] job weekly-digest: skipped (schedule weekly:mon)
[dry-run] digest: would open one more pull request with the ledger lines, the digest and derived/usage.json
[dry-run] dashboard: not configured, nothing would be sent
[dry-run] done: 1 would run, 1 skipped, 0 need attention
```

Then the evals and the tests:

```bash
node evals/run-evals.mjs
node --test tests/*.test.mjs
```

## How the shared skills, CLAUDE.md and hooks fit together

![Diagram of the setup: people with their own logins share one repo, every change passes an approval gate before main, and a night runner opens pull requests a person reviews](docs/img/overview.svg)

| Piece | What it does | Where |
|---|---|---|
| CLAUDE.md | House rules Claude Code reads at the start of every session: drafts only, name your sources, what stays in the repo | `CLAUDE.md` |
| Shared skills | Three small skills everyone gets by pulling. They name a capability such as "mail", and a resolver script maps it to the connector on that machine. | `.claude/skills/`, `scripts/resolve-capability.mjs` |
| Deny rules | The harness refuses send and publish tools, whatever a prompt says | `.claude/settings.json` |
| Claude Code hook | Refuses the plain forms of a force push, a push to `main`, a skipped hook and a merge. It stops mistakes and the plain shortcuts. [What it catches and what it doesn't](docs/deny-rules.md#the-bash-hook). | `hooks/guard-bash.mjs` |
| Approval gate | Reads the commits being pushed: nothing straight to `main`, no protected paths on a night branch, no connector names in skills, no credentials in notes | `scripts/check-gates.mjs`, `.githooks/pre-push` |
| Protected paths | The one list of files only a person may change | `gates/protected-paths.txt`, `PROTECTED.md` |
| Night runner | Headless Claude Code jobs, each in a throwaway worktree, each ending as a pull request. Turn budget, time limit, ledger, kill switch. | `night/` |
| Knowledge graph | Notes, skills, jobs and departments as nodes with typed links | `scripts/build-graph.mjs` |
| Evals | Cases with machine-checkable properties, graded offline or against fresh output | `evals/` |
| Dashboard link | Signs and posts the graph and the night's results to the dashboard. `--dry-run` prints the requests without sending. | `scripts/publish-to-dashboard.mjs` |

Nobody shares a login. Logins, connector sign-ins and the capability mapping stay on each person's machine. [docs/setup.md](docs/setup.md) has the full table of what is shared and what isn't.

## Security model

A person is the last step on every path out: an unattended change arrives as a pull request, and an outbound message stops at a draft. A night job works in a throwaway worktree, the gate that judges it runs from a locked copy of the scripts, and only the one commit the gate judged is pushed. The tests try the ways a job could rewrite the rules or the checks, and each one ends with nothing pushed. None of this is a sandbox. A job that can start a detached process, or that is given web tools, is outside what the runner can contain. [docs/security-model.md](docs/security-model.md) lists what the code does and what it cannot, and says to run it as a dedicated OS user or in a container.

## Claude Code team setup

[docs/setup.md](docs/setup.md) is the checklist for the owner and for each person. [docs/night-runner.md](docs/night-runner.md) covers the runner, the schedule and every setting. The short version:

The source is published to be read, so ask me before using it. These steps describe how a setup like this is put together.

1. A setup like this lives in a private repo with `main` protected on the git host. That setting is the control that counts. The hooks here are a second line.
2. `CLAUDE.md`, `notes/`, `departments.yaml` and the skills hold the team's own content. The ones here are demo content.
3. Each person clones, runs `git config core.hooksPath .githooks`, and copies `tools/tools.local.example.yaml` and `.mcp.example.json` to their local names. Using the same connector names on every machine is what makes one deny list work for everyone.
4. The remote goes in `.allowed-remotes`. Until it is there, the hook blocks every push.
5. The night runner gets a dedicated OS user with its own Claude Code login and a repo-scoped token. A dry run comes first, then one supervised night.

## Where the first version was wrong

The first runner script pushed to `main`. It was written to commit its morning digest straight there and to fall back to a force push when a branch already existed. Both are gone, and a test checks that `main` never moves.

A job could also switch off its own gate, because the gate, the hooks and the helper scripts all ran from the same folder the job was editing. Two more reviews then got past the redesign, through a planted `.git` folder and a file name git quotes. The tests now play each of those.

Three smaller ones:

- Stock macOS bash broke the script. It used bash 4 syntax, and launchd runs `/bin/bash`, which is 3.2.
- Four copies of the protected list disagreed. One guarded a file that didn't exist and left out `CLAUDE.md`. There is one list now.
- A deny rule with the wrong tool name does nothing. An audit found send-capable tools the first list had missed.

[NOTES.txt](NOTES.txt) has the longer list.

## Tests

```bash
node --test tests/*.test.mjs
```

The suite needs no network, no login and no model. The runner tests run `night/run.sh` end to end in a throwaway repository with a local bare remote and stand-in `claude` and `gh` commands. The rest covers the graph builder, the link checker, the gate and pre-push rules, job validation, the ledger, the Bash hook, the capability resolver, the eval harness and the signing shared with the dashboard. GitHub runs the same suite on every push to `main`.

## Limits

- The runner's Claude Code flags were written from the CLI reference and have not been run against a live login. Run one supervised night first.
- The Claude Code hook and the per-job settings have been tested by feeding them sample input, not inside a live session.
- The turn budget counts turns, not dollars.
- The runner is not a sandbox. A job that starts a detached process, or anything outside git's view, is beyond it. Run it as a dedicated OS user or in a container.
- A job with web tools can leak anything it can read, and its worktree holds the notes.
- The secret scan catches patterns such as `password: ...`. It does not catch a bare token.
- Branch protection is a setting on your git host. Hooks only run where someone turned them on.

This project isn't affiliated with Anthropic or GitHub. "Claude", "Claude Code" and "GitHub" are their trademarks.

## How it was built

I decided what the repo had to do and which rules it enforces. Claude Code wrote most of the code and the tests, to my direction.

This copy was published as a snapshot on December 21, 2026, and the private history stays private.

## Licence

All rights reserved. The source is published so it can be read. Please ask before using it. See [LICENSE](LICENSE).
