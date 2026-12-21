# Claude Code team setup

## Once, by whoever owns the repo

1. Copy this template into a private repo and make the first push. Replace the demo notes, `departments.yaml` and the three small skills with your own.
2. Rewrite `CLAUDE.md` for your company. Keep it short: it is read at the start of every session.
3. On your git host, protect `main`: no direct pushes, no force pushes, one review required. Turn on secret scanning if your plan has it. This is the control everything else leans on.
4. Add the repo's remote to `.allowed-remotes`.
5. Decide the connector names everyone will use and fill in `.mcp.example.json`. See [deny-rules.md](deny-rules.md).
6. Decide who reviews night pull requests and changes to protected paths.

## Once per person

```bash
git clone <your repo> && cd company-brain
git config core.hooksPath .githooks
cp tools/tools.local.example.yaml tools/tools.local.yaml
cp .mcp.example.json .mcp.json
```

Then:

1. Log in to Claude Code with your own account. Logins are never shared.
2. Fill in `.mcp.json` and `tools/tools.local.yaml` for your connectors.
3. Do the deny-rule check in [deny-rules.md](deny-rules.md).
4. Run `node scripts/check-gates.mjs` and `node scripts/resolve-capability.mjs mail`. The first should pass. The second should name your mail connector.

With the hooks on, a push to `main` is refused on your machine. Work goes up on a branch.

## Every day

- `git pull --rebase` before you start. That is how you get new skills and rule changes.
- Write lasting facts into `notes/`, then commit and push a branch.
- Change a skill or a rule through a pull request, like any other shared file.

## What is shared and what stays on your machine

| Shared through git | Stays on each person's machine |
|---|---|
| `CLAUDE.md` house rules | The Claude Code login |
| `.claude/skills/` | Connector sign-ins (mail, chat, website) |
| `.claude/settings.json` deny rules and hooks | `.mcp.json`, how each connector starts |
| `tools/capabilities.yaml` | `tools/tools.local.yaml`, the capability mapping |
| `notes/`, `departments.yaml` | `.claude/settings.local.json`, `.env` and any keys |
| `night/` jobs, ledger and digests | Claude's own memory, which is a cache |
| `evals/`, `gates/`, `scripts/`, `hooks/` | The runner's log and state folder |

## How capabilities work

A skill says "use the mail capability". It runs `node scripts/resolve-capability.mjs mail`, which reads the team's list (`tools/capabilities.yaml`: what mail may do and may never do) and your own mapping (`tools/tools.local.yaml`: which connector that is here), and prints both. If the capability isn't set up on your machine, the script exits 1 and the skill stops. The `weekly-digest` skill is the worked example.

## When someone leaves

Remove their access to the repo and to each connected account. Nothing about the brain lived in their Claude account, because the repo is the memory. Rotate any shared key they could read.
