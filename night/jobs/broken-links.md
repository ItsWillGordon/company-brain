---
id: broken-links
schedule: daily
priority: 1
model: haiku
max_turns: 10
enabled: true
web: false
skill: link-check
allowed_paths:
  - notes/**
---

# Fix broken links

A demo job. It does what the `link-check` skill describes.

1. Run the link check command given at the top of this prompt.
2. If it reports nothing broken, stop without changing any file.
3. For each broken link, look in `notes/` for the note the author most likely meant.
   - One clear match: fix the link text.
   - No match, or more than one: leave it alone.
4. Run the link check again.
5. End with a short list: what you fixed, what you left and why.

Change only link text inside `notes/`. Never rename, move or delete a note.
