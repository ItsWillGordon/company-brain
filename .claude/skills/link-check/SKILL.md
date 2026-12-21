---
name: link-check
description: Find and fix links between notes that point at nothing. Use when someone asks to check links, tidy the notes, or after notes were renamed.
---

# Link check

A toy skill for the demo studio.

## Steps

1. Run `node scripts/check-links.mjs`.
2. For each broken link it lists, look for the note the author most likely meant (a spelling slip, a renamed file).
3. If one note is the clear match, fix the link. If two or more could match, or none does, leave the link alone and list it for a person.
4. Run the script again and report what was fixed and what was left.

## Rules

- Change only the link text. Never rename or delete a note to make a link work.
- Never touch the protected paths listed in `gates/protected-paths.txt`.
- In a night job, use the link check command the prompt gives you.
