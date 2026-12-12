# Reviewing the Sesotho in IBA

All Sesotho in IBA is a first draft. It was written without a fluent speaker. A fluent speaker of **South African Sesotho** must check it before real customers use it, because a wrong word about money can lead to a wrong decision.

## What to review

| File | What is in it |
|---|---|
| [shared/sesotho.js](../shared/sesotho.js) | Every text on the screens, every answer and every error message, next to the English |
| [shared/nlu.js](../shared/nlu.js) | The words that IBA understands when an owner types or speaks |

## How to change a line

1. Open `shared/sesotho.js`. Each line looks like this: `'English text': 'Sesotho text',`
2. Change only the Sesotho on the right.
3. Keep the parts in curly brackets, such as `{amount}` and `{name}`. IBA puts the figures there. You may move them in the sentence.
4. Write an apostrophe as ’ and not as '.
5. Run `npm test`. It tells you if a line or a bracket is missing.

You can also see the words in place: start IBA, open the demo and press **Sesotho** at the top.

## Words to settle first

These words come back in many lines. Decide on them first, then use them everywhere.

| English | Used now | Question |
|---|---|---|
| profit | phaello | Do owners say "phaello" or "profit"? |
| sale, to sell | thekiso, rekisa | Is it clearly different from buying, "ho reka"? |
| credit, on credit | mokitlane for the sale, sekoloto for the debt | Are these the right two words, and does a customer understand them the same way? |
| owes | o kolota / o nkolota | Is it always clear who owes whom? |
| stock | setoko | Or "thepa"? |
| estimate, forecast | kakanyo | Is it clear that it is not a promise? |
| money received | tjhelete e amohetsweng | Right for card payments that arrive later? |

## Spelling

Use South African spelling, not the spelling of Lesotho: **tjhelete** (not chelete), **kajeno**, **hosane**, **Mantaha**, **Moqebelo**, **di-** (not li-).

## Ask the speaker

- Which lines would a customer laugh at, or not understand?
- Is the tone friendly and respectful for an older owner?
- Which English words do owners really use, so that IBA should keep them in English?

Write the name of the reviewer and the date here when the review is finished.

| Reviewer | Date | Files |
|---|---|---|
| | | |
