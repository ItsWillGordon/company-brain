---
name: meeting-notes
description: Turn rough meeting notes or a transcript into the studio's three-part meeting note (decisions, actions, open questions). Use when someone pastes raw notes and asks for a write-up.
---

# Meeting notes

A toy skill for the demo studio. It shows the shape of a shared skill, with nothing clever in it.

## Steps

1. Read `notes/playbooks/meeting-notes-format.md` and follow it.
2. From the raw notes, pull out:
   - **Decisions**: things that were agreed. One line each.
   - **Actions**: owner, task, date. If no owner was named, write "owner: not named" and leave it for a person to fill in.
   - **Open questions**: anything left unanswered.
3. Link every project or person mentioned with a `[[wikilink]]` to their note, when a note exists.
4. Save the result as a draft at `notes/meetings/YYYY-MM-DD-name.md` and show it to the person who asked.

## Rules

- Write only what the notes say. Never invent a decision, an owner or a date.
- Keep it under 200 words.
- This skill writes a file in the repo. It never emails or posts the note anywhere.
