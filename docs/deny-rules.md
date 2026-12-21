# Checking the deny rules on your machine

`.claude/settings.json` denies the tools that send or publish. Claude Code matches a deny rule against the exact tool name. If the name in the file is different from the name your connector registers, the rule matches nothing and the tool stays available. Nothing warns you.

## Make the names the same on every machine

A connector's tool names start with the name it is registered under. If each person registers their mail connector under a different name, no shared deny list can match them all. So share the registration too: copy `.mcp.example.json` to `.mcp.json`, fill in how each connector starts, and have everyone use the same server names (`mail`, `chat`, `site`). `.mcp.json` is git-ignored here because the commands in it differ per machine. If yours are the same for everyone and hold no secrets, commit it instead.

## Check it

The three `mcp__...` entries in the template are examples. Every person does this once, and again whenever a connector is added or reinstalled:

1. Start Claude Code in the repo and ask it to list every tool it has, with full names.
2. For each tool that sends, posts, publishes, deletes or writes to an outside system, make sure its exact name is in `permissions.deny`. Look for variants too: a "schedule" tool sends later, and a general "run action" tool may be able to do anything.
3. Ask Claude to do each denied thing (send a test mail to yourself, publish a draft page). The right result is a permission error from the harness. A polite refusal from the model proves nothing about the rule.
4. Check that the draft tools on the allow list still work.
5. Commit any change to `settings.json` through a pull request. It is a protected path.

An audit of the first deny list found send-capable tools it had missed.

## Why there are two layers

`CLAUDE.md` says "drafts only" in words, and words can be argued with by a clever prompt or a poisoned web page. The deny list is enforced by the harness before the model's choice matters. Keep both: people read the first, and the second still applies when a prompt goes wrong.

## The Bash hook

`hooks/guard-bash.mjs` runs before every Bash command in a session and reads the command as text. This is the whole list of what it refuses:

- `git push` with `--force`, `--force-with-lease`, `--force-if-includes`, `-f` (also inside a cluster such as `-fu`), or a refspec starting with `+`
- `git push` with `--mirror`, `--all`, `--branches`, `--delete`, `--prune` or `-d`
- `git push` where a refspec's destination is `main`, `master`, `refs/heads/main` or `refs/heads/master`, including `HEAD:main`, `x:main` and `:main`
- `git push` with no branch named, or with `HEAD` or `@`, while the current branch is `main` or can't be worked out
- `git push --no-verify`, and `git commit` with `--no-verify` or `-n`
- Long flags cut short the way git accepts them, such as `--no-verif` or `--mirr`
- `git -c core.hooksPath=...` and `git config core.hooksPath`
- `gh pr merge`, with flags such as `-R` anywhere in the command
- `gh api` calls to a path ending in `/merge` or `/merges`, and GraphQL calls that name `mergePullRequest`, `mergeBranch` or `enablePullRequestAutoMerge`
- Any of the above after `&&`, `;`, `|`, a shell keyword such as `then`, or as the quoted command of `sh -c`, `bash -lc` or `eval`

What it does not catch:

- A command built from a variable (`git push origin "HEAD:$B"`), from command substitution or from an alias
- A command inside a script file, a Makefile or a git alias
- Other tools that can push or merge, and other spellings it doesn't know
- `git push -n`, which is a dry run and is let through

So it stops mistakes and the plain shortcuts. Someone who means to get around it can. Treat it as a seatbelt. The control that counts is a protected `main` on your git host.
