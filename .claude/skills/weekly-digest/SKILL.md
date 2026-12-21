---
name: weekly-digest
description: Draft a one-page summary of the past week from the notes folder (decisions made, actions open, what changed), and on request turn it into a mail draft. Use for a Monday summary or when someone asks what happened last week.
---

# Weekly digest

A small skill for the demo studio. It writes a file, and it can prepare a mail draft. It never sends.

## Steps

1. List the notes in `notes/meetings/` dated in the last seven days, and the notes changed in that time.
2. Write a digest with three headings:
   - **Decided**: each decision, with a `[[wikilink]]` to the note it came from.
   - **Still open**: actions and questions with no recorded answer.
   - **Changed**: notes added or edited, one line each.
3. Save it as `night/reports/digest-YYYY-MM-DD.md`.

## If the person asks for it as a mail

1. Run `node scripts/resolve-capability.mjs mail`.
2. If it prints `"ok": false`, stop at the file and tell the person mail is not set up on this machine.
3. If it prints `"ok": true`, use the connector it names to create a **draft** addressed to the person who asked. Use only an operation listed under `may`. Never use one listed under `never`.
4. Say where the draft is. The person reads it and sends it.

## Rules

- Every line must trace to a note. Add the source link, or leave the line out.
- If nothing happened, say so in one sentence. Do not pad.
- The digest is a file and, at most, a draft. It is never sent by this skill.
