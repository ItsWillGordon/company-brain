# Notes

Demo content for a made-up six-person design studio called Northfield Studio. Northfield Studio is fictional. Any resemblance to a real business is a coincidence. It exists so the graph builder, the link checker, the night jobs and the evals have something to run on.

| Folder | What goes in it |
|---|---|
| `team/` | One note per person: role and what they own |
| `projects/` | One note per project: status, owner, decisions |
| `playbooks/` | How the studio does a recurring thing |
| `meetings/` | Dated meeting notes |
| `reference/` | Lists and facts people look up |

Notes link to each other with `[[wikilinks]]`. Frontmatter fields the graph builder reads: `title`, `owner`, `department`, `attendees`, `related`, `uses_skills`, `skill`, `tags`. `uses_skills` (a list) and `skill` (one name, used by night jobs) both draw a "uses" link to a skill in `.claude/skills/`.
