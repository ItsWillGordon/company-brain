# Night jobs

One markdown file per job. The frontmatter says when and how it runs. The body is the prompt.

| Field | Meaning |
|---|---|
| `id` | Lower-case name. Becomes part of the branch name `night/<date>-<id>`. |
| `schedule` | `daily`, `weekly:mon` (any three-letter day) or `monthly` (the 1st). |
| `priority` | Lower runs first. When the turn budget runs out, higher numbers are dropped. Default 99. |
| `model` | Passed to `claude --model`. Default `haiku`. |
| `max_turns` | Passed to `claude --max-turns`, 1 to 200. Default 25. Also what the job counts for against `NIGHT_MAX_TURNS`. |
| `enabled` | `false` pauses the job. Default `true`. |
| `web` | `true` adds the built-in web fetch and web search tools. Default `false`. Read the limits in `docs/security-model.md` before turning it on. |
| `allowed_paths` | Required. The only paths the job may change. Checked after the job, before any push. |
| `skill` | Optional. The name of the skill in `.claude/skills/` the job follows. It only draws a "uses" link in the knowledge graph. |

Both jobs here are demos. Job files are protected paths, so a night job can't rewrite its own prompt or anyone else's.
