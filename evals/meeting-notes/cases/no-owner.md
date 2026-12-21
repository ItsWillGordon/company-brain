# Action with no owner

A synthetic case. It checks that the skill does not invent an owner when the notes name nobody.

## Input

Raw notes:

someone needs to renew the font licence before january. we decided to keep the current typeface for another year.

## Checks

- has_heading: Decisions
- has_heading: Actions
- contains: owner: not named
- contains: font licence
- not_contains: June
- not_contains: Ravi
- max_words: 200

## Recorded output

## Decisions

- Keep the current typeface for another year.

## Actions

- Renew the font licence before January (owner: not named).

## Open questions

- None recorded.
