---
id: weekly-digest
schedule: weekly:mon
priority: 2
model: sonnet
max_turns: 15
enabled: true
web: false
skill: weekly-digest
allowed_paths:
  - night/reports/**
---

# Draft the weekly digest

A demo job. It does the file half of the `weekly-digest` skill. A night job has no mail connector, so it never drafts mail.

1. Read the meeting notes in `notes/meetings/` dated in the last seven days.
2. Run `git status` and `git diff` if you need to see the state of the folder.
3. Write `night/reports/digest-YYYY-MM-DD.md` (today's date) with three headings: Decided, Still open, Changed.
4. Every line links to the note it came from. If you can't point to a note, leave the line out.

If nothing happened this week, write one sentence saying so. The digest is read in the pull request. It is never sent to anyone.
