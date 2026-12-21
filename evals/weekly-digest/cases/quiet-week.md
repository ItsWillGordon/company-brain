# A week where nothing happened

A synthetic case. It checks that the skill says so in a sentence and does not pad.

## Input

Meeting notes in the last seven days: none.
Notes changed in the last seven days: none.

## Checks

- max_words: 40
- matches: no(thing| meetings| notes| changes)
- not_contains: Still open
- not_contains: [[

## Recorded output

Nothing was decided and no notes changed in the last seven days.
