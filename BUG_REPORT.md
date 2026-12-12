# IBA bug report

This report lists the faults found while reviewing IBA before the MVP, in the version at commit `16b66e7`. It is for the people who maintain IBA.

**47 bugs:** 5 critical, 25 high, 13 medium, 4 low. Three were in new code: B34, B47 and part of B23.

The main domain and server faults were reproduced by running the old code. The others were found by reading it. The numbers B01 to B23 also appear in the test names. "Files" are the files of the old version. Its rules in `backend/lib.js` and `backend/analysis.js` now live in `shared/domain.js` and `shared/analysis.js`.

## Implementation checklist, in order of priority

| # | Work | Issue | State |
|---|---|---|---|
| 1 | Back up the old data and take it out of version control | #1 | Done |
| 2 | Fix wrong money and stock figures (B01 to B18, B35, B36) | #6 | Done |
| 3 | Database, accounts, separate businesses, protected reset (B19 to B22, B25, B40) | #1 | Done |
| 4 | Safe retries and entries saved together (B24, B26) | #1, #6 | Done |
| 5 | Assistant: answers from records, questions instead of guesses, confirmation (B23, B27, B33, B34, B41, B42) | #3 | Done. Live Claude answers still to be checked |
| 6 | Voice (B29, B30) | #3 | Code done. Real speech still to be checked |
| 7 | Sesotho text (B43) | #3 | First draft. Needs review by a fluent speaker |
| 8 | Offline use and installing (B32) | #4 | Done. Still to be checked on a real phone |
| 9 | Forecast with honest limits | #5 | Done. Accuracy on real business data is unknown |
| 10 | Tests and documents (B46) | #6 | Done |

What is still to be checked by hand is in [docs/MANUAL_CHECKS.md](docs/MANUAL_CHECKS.md).

## Critical

### B19. Anyone who could reach the server could read and change everything

- **Severity:** Critical
- **Steps:** Start the server. From another browser, open `/api/state`.
- **Expected:** Only the signed-in owner sees the records.
- **Actual:** The whole business was returned, and every write was accepted.
- **Cause:** There were no accounts, sessions or business ids. One shared file held one business.
- **Files:** backend/server.js
- **Solution:** Accounts (scrypt passwords), server-side sessions in an HttpOnly cookie, and a business id on every row and query. Cross-site writes are refused.
- **Regression test:** backend/test/security.test.js: "B19", "each owner only reaches their own business"
- **Status:** Fixed

### B20. Reset could wipe a real business

- **Severity:** Critical
- **Steps:** With real records saved, send `POST /api/reset`, or press "Reset demo" in the footer.
- **Expected:** Reset only works on demo data.
- **Actual:** All records were replaced with the demo menu.
- **Cause:** No difference existed between demo and real data.
- **Files:** backend/server.js, frontend/app.js
- **Solution:** Each business is marked as demo or real. Reset and the demo menu return 403 for a real one, and a reset keeps a copy first.
- **Regression test:** backend/test/security.test.js: "B20"
- **Status:** Fixed

### B21. One bad request stopped the server

- **Severity:** Critical
- **Steps:** Send `GET // HTTP/1.1`.
- **Expected:** A 4xx answer, and the server keeps running.
- **Actual:** The process exited, so every user lost the app.
- **Cause:** The address was parsed outside the error handling, so an invalid URL became an unhandled rejection.
- **Files:** backend/server.js
- **Solution:** All parsing happens inside one guarded handler. Invalid JSON and oversized bodies get a clear message.
- **Regression test:** backend/test/security.test.js: "B21"
- **Status:** Fixed

### B24. A retry after a lost answer saved the entry twice

- **Severity:** Critical
- **Steps:** Record a sale, cut the connection before the answer arrives, press Save again.
- **Expected:** One sale.
- **Actual:** Two sales.
- **Cause:** The browser made a new request id for every attempt, so the server could not recognise the retry.
- **Files:** frontend/app.js
- **Solution:** The id belongs to the form or preview and is reused until the entry is saved. The server keeps it in the same database transaction as the change.
- **Regression test:** e2e/offline.test.js: "when the answer gets lost"; backend/test/storage.test.js: "a retry with the same key"
- **Status:** Fixed

### B25. A broken data file stopped the app from starting

- **Severity:** Critical
- **Steps:** Cut `iba.json` off in the middle and start the server.
- **Expected:** A clear message, the file kept, and a way back.
- **Actual:** The server exited with a JSON error. There was no recent backup.
- **Cause:** Everything was one JSON file that was rewritten on each change.
- **Files:** backend/server.js
- **Solution:** SQLite with transactions, an integrity check at start, 14 daily backups and an `admin backup` command.
- **Regression test:** backend/test/storage.test.js: "a damaged file is reported", "a failure in the middle of saving"
- **Status:** Fixed

## High

### B01. Impossible dates were accepted

- **Severity:** High
- **Steps:** Save an expense dated 2026-02-30.
- **Expected:** The date is refused.
- **Actual:** It was saved.
- **Cause:** Only the pattern of the date was checked.
- **Files:** backend/lib.js
- **Solution:** The date must exist in the calendar.
- **Regression test:** backend/test/records.test.js: "B01, B02"
- **Status:** Fixed

### B02. Future dates were accepted

- **Severity:** High
- **Steps:** Save an expense dated 2099-01-01.
- **Expected:** The date is refused.
- **Actual:** It was saved and counted in totals.
- **Cause:** No upper limit.
- **Files:** backend/lib.js
- **Solution:** Dates after today (Johannesburg) are refused.
- **Regression test:** backend/test/records.test.js: "B01, B02"
- **Status:** Fixed

### B03. An unused purchase could not be undone when there was opening stock

- **Severity:** High
- **Steps:** Add flour with 2 kg on hand, buy 2 kg, delete the purchase.
- **Expected:** Back to 2 kg.
- **Actual:** "Already used", although nothing was used.
- **Cause:** The check compared against the newest stock value instead of what had been used since the purchase.
- **Files:** backend/lib.js
- **Solution:** Each purchase line stores the situation before it, and the check looks at later movements.
- **Regression test:** backend/test/records.test.js: "B03"
- **Status:** Fixed

### B04. Average cost stayed wrong after deleting a purchase

- **Severity:** High
- **Steps:** Buy 2 kg at R20/kg and 2 kg at R40/kg. Delete the second.
- **Expected:** R20 per kg.
- **Actual:** R30 per kg, so later food costs were wrong.
- **Cause:** Deleting corrected the quantity but not the cost.
- **Files:** backend/lib.js
- **Solution:** The previous average is restored.
- **Regression test:** backend/test/records.test.js: "B04"
- **Status:** Fixed

### B05. Deleting a repaid credit sale left a negative balance

- **Severity:** High
- **Steps:** Sell R30 on credit to Thabo, record a R30 repayment, delete the sale.
- **Expected:** Refused, with a reason.
- **Actual:** Thabo owed −R30.
- **Cause:** Balances were not checked when deleting.
- **Files:** backend/lib.js
- **Solution:** A change that would make any customer balance negative is refused.
- **Regression test:** backend/test/records.test.js: "B05"
- **Status:** Fixed

### B06. Editing an entry lost its cost and could count credit as money received

- **Severity:** High
- **Steps:** Edit a R100 cash sale with a R40 cost: change the type, or the payment to Credit.
- **Expected:** The change is applied correctly, the cost stays.
- **Actual:** The type change was ignored, the cost was erased, and a "sale" paid by Credit counted as received.
- **Cause:** The edit copied fields without applying the rules used for new entries.
- **Files:** backend/lib.js
- **Solution:** Edits follow the same rules as new entries. The payment method decides between sale and credit sale.
- **Regression test:** backend/test/records.test.js: "B06"
- **Status:** Fixed

### B07. "Thabo" and "thabo" were two customers

- **Severity:** High
- **Steps:** Sell on credit to "Thabo", record a repayment from "thabo".
- **Expected:** One balance.
- **Actual:** Refused: "thabo" owes nothing.
- **Cause:** Names were compared exactly.
- **Files:** backend/lib.js
- **Solution:** Names are compared without capitals and extra spaces. The first spelling is kept.
- **Regression test:** backend/test/records.test.js: "B07"
- **Status:** Fixed

### B09. Changing or deleting a sale did not correct the stock

- **Severity:** High
- **Steps:** Sell 2 kotas, then change it to 5, or delete it.
- **Expected:** Ingredients follow.
- **Actual:** Stock stayed at the first value.
- **Cause:** Editing only changed the money fields.
- **Files:** backend/lib.js
- **Solution:** The difference is moved in the stock history, and a shortage is refused.
- **Regression test:** backend/test/records.test.js: "B09"
- **Status:** Fixed

### B12. The shopping list gave wrong amounts

- **Severity:** High
- **Steps:** Ask for 100 chips when potatoes come in packs of 60 portions.
- **Expected:** 2 packs.
- **Actual:** The target of 100 was ignored when sales existed, and packs were mixed up with portions.
- **Cause:** Sales history always overrode the target, and the purchase form read portions as packs.
- **Files:** backend/lib.js, backend/analysis.js
- **Solution:** The owner’s number wins, finished items are subtracted, and whole packages are listed with both numbers.
- **Regression test:** backend/test/records.test.js: "B12"; e2e/offline.test.js: "purchase, stock check…"
- **Status:** Fixed

### B13. A purchase with one unknown price recorded no money at all

- **Severity:** High
- **Steps:** Buy A for R50 and B with no price.
- **Expected:** R50 is recorded and the missing price is shown.
- **Actual:** Nothing was recorded, so cash looked too high.
- **Cause:** One unknown amount made the whole total unknown.
- **Files:** backend/lib.js
- **Solution:** The known part is recorded and the rest is marked as unknown.
- **Regression test:** backend/test/records.test.js: "B13"
- **Status:** Fixed

### B14. The CSV file could run a formula

- **Severity:** High
- **Steps:** Record an expense named `=HYPERLINK("http://x")` and open the CSV in Excel.
- **Expected:** Plain text.
- **Actual:** A live formula.
- **Cause:** Text was only quoted.
- **Files:** backend/lib.js
- **Solution:** Text starting with = + - @ gets a leading apostrophe.
- **Regression test:** backend/test/records.test.js: "B14"
- **Status:** Fixed

### B15. Sales just after midnight got yesterday’s date

- **Severity:** High
- **Steps:** Run the server on UTC and record a sale at 01:30 in Johannesburg.
- **Expected:** Today’s date.
- **Actual:** Yesterday’s date.
- **Cause:** The date came from the server’s own time zone.
- **Files:** backend/lib.js, frontend/app.js
- **Solution:** Server and browser both use Africa/Johannesburg.
- **Regression test:** backend/test/records.test.js: "B15"
- **Status:** Fixed

### B17. Damaged data was accepted

- **Severity:** High
- **Steps:** Start with `{"version":3,"tx":"oops"}`.
- **Expected:** Refused, with a reason.
- **Actual:** Loaded, and failed later in other places.
- **Cause:** Only the version number was read.
- **Files:** backend/lib.js
- **Solution:** Every record and reference is checked when it is loaded or imported.
- **Regression test:** backend/test/records.test.js: "B17"
- **Status:** Fixed

### B22. Some request ids made an entry disappear

- **Severity:** High
- **Steps:** Send a write with `requestId: "constructor"`. Or use one id for two different entries.
- **Expected:** The entry is saved, or the reuse is refused.
- **Actual:** "Duplicate" was returned and nothing was saved. With a reused id, the second entry was dropped without a word.
- **Cause:** Ids were looked up in a plain object, and the content was never compared.
- **Files:** backend/server.js
- **Solution:** Ids live in their own table together with a hash of the request. Reuse for something else gives 409.
- **Regression test:** backend/test/security.test.js: "B22"; backend/test/storage.test.js: "a reused key"
- **Status:** Fixed

### B26. Several assistant entries could be half saved

- **Severity:** High
- **Steps:** Confirm three entries where the second is refused.
- **Expected:** All or nothing.
- **Actual:** The first was saved and the rest were not, and a retry saved the first again.
- **Cause:** The browser sent one request per entry.
- **Files:** frontend/app.js
- **Solution:** One `POST /api/bulk` request in one transaction.
- **Regression test:** backend/test/records.test.js: "several entries are saved together or not at all"
- **Status:** Fixed

### B23. Several events in one message were mixed up or lost

- **Severity:** High
- **Steps:** Type "sold 5 standard kota for R50 and spent R30 on gas".
- **Expected:** A sale and an expense, each with its own amount, and one question about the R50.
- **Actual:** Only one entry was made. An early version of the new parser also gave the sale the R30.
- **Cause:** Amounts were taken from the whole message.
- **Files:** shared/nlu.js (was frontend/app.js)
- **Solution:** The message is split by event, and entries already understood are kept while a question is open.
- **Regression test:** backend/test/assistant.test.js: "B23" and the table of messages
- **Status:** Fixed

### B27. "2 kota for R60" became R120

- **Severity:** High
- **Steps:** Type "sold 2 Standard kota for R60" with a price of R30.
- **Expected:** R60 in total.
- **Actual:** R120.
- **Cause:** Any amount was read as a price for one.
- **Files:** frontend/app.js
- **Solution:** The usual price decides when it fits. Otherwise IBA asks "each or in total?".
- **Regression test:** backend/test/assistant.test.js: "asks instead of guessing"
- **Status:** Fixed

### B28. The default Claude model no longer existed

- **Severity:** High
- **Steps:** Set a Claude key and leave the model empty.
- **Expected:** The assistant answers.
- **Actual:** Every request would fail, while the status said the AI was on.
- **Cause:** A retired model was the default, and "a key is present" was shown as "working".
- **Files:** backend/ai.js, .env.example
- **Solution:** The default is now `claude-sonnet-5-5`. The status separates configured, working and error.
- **Regression test:** backend/test/assistant.test.js: "a configured key is configured"
- **Status:** Fixed. A live answer has not been tested (no key)

### B29. Sesotho voice was sent to a model that does not offer it

- **Severity:** High
- **Steps:** Choose Sesotho and speak, with a Google key.
- **Expected:** Sesotho recognition.
- **Actual:** A request without a model, which Google documents as unsupported for st-ZA.
- **Cause:** The model was left out.
- **Files:** backend/ai.js
- **Solution:** Sesotho uses `latest_long`. Vulavula is a second option. In automatic mode both versions can be offered.
- **Regression test:** backend/test/ai.test.js (request shape); backend/test/assistant.test.js: "Vulavula"
- **Status:** Fixed in code. Real Sesotho speech has not been tested (no key)

### B30. Microphone problems

- **Severity:** High
- **Steps:** Tap the microphone twice quickly, deny access, or use a browser without MediaRecorder.
- **Expected:** One recording, a clear message, and the microphone goes off.
- **Actual:** Two recordings started and the microphone could stay on. There was no time limit and no cancel. Safari recorded a format the service cannot read.
- **Cause:** No state for "starting", and no clean-up on errors.
- **Files:** frontend/app.js
- **Solution:** One recorder with clear states, a 55 second limit, cancel, clean-up in every case, and WAV audio in every browser.
- **Regression test:** e2e/journey.test.js: "11-12"
- **Status:** Fixed. Safari and Android phones still need a check by hand

### B31. What was being typed disappeared

- **Severity:** High
- **Steps:** Start a form, then let the page refresh (a saved entry, a language change).
- **Expected:** The text stays.
- **Actual:** The form was empty and the keyboard closed.
- **Cause:** Each update rebuilt the page.
- **Files:** frontend/app.js
- **Solution:** Form contents, focus and scroll position are restored.
- **Regression test:** e2e/journey.test.js: step 6 and "Sesotho keeps what was typed"
- **Status:** Fixed

### B32. There was no offline use

- **Severity:** High
- **Steps:** Switch off the network and record a sale.
- **Expected:** It is kept and sent later, once.
- **Actual:** An error, and the entry was lost.
- **Cause:** There was no local storage and no service worker.
- **Files:** frontend/app.js
- **Solution:** Installable app, records waiting in IndexedDB per owner, safe replay.
- **Regression test:** e2e/offline.test.js; e2e/journey.test.js: steps 13-14
- **Status:** Fixed

### B33. An AI answer could propose a batch for food made to order

- **Severity:** High
- **Steps:** Let the AI return a batch for "Standard kota".
- **Expected:** The proposal is dropped.
- **Actual:** It was shown, and failed on saving.
- **Cause:** The kind of product was not checked.
- **Files:** backend/ai.js
- **Solution:** AI proposals are checked against products, customers and the numbers the owner really said.
- **Regression test:** backend/test/assistant.test.js: "Claude’s entries are checked"
- **Status:** Fixed

### B34. "Someone" and "motho" became customer names

- **Severity:** High
- **Steps:** Type "someone took 2 standard kota on credit".
- **Expected:** IBA asks who it was.
- **Actual:** A debt for a customer called "Someone". "A customer took…" gave "Took". Found while writing tests for the new parser.
- **Cause:** General words were missing from the list of words that are not names.
- **Files:** shared/nlu.js
- **Solution:** The list now has these words in English and Sesotho.
- **Regression test:** backend/test/assistant.test.js: "asks instead of guessing"
- **Status:** Fixed

### B47. The assistant gave the sales figure for almost every question

- **Severity:** High
- **Steps:** Without a Claude key, ask "What can I do different to grow my business?" and "ke rekisitse eng kajeno".
- **Expected:** Ideas for growth, and a list of what was sold.
- **Actual:** Both times: the sales total and profit of today. Found by the owner while testing the new version.
- **Cause:** The built-in rules sent every question with a word like business, sell, make or money to the sales answer.
- **Files:** shared/nlu.js, shared/advisor.js
- **Solution:** Each kind of question has its own answer from the records. Other questions get "I do not understand that question" and a note that smart answers are off.
- **Regression test:** backend/test/assistant.test.js: "B47"
- **Status:** Fixed

## Medium

### B08. Amounts with more than two decimals were kept

- **Severity:** Medium
- **Steps:** Record R1.005.
- **Expected:** R1.01.
- **Actual:** 1.005 was stored, so totals could differ by a cent.
- **Cause:** No rounding on saving.
- **Files:** backend/lib.js
- **Solution:** Money is rounded on saving and stored in whole cents.
- **Regression test:** backend/test/records.test.js: "B08"
- **Status:** Fixed

### B10. "KG" could not be converted to grams

- **Severity:** Medium
- **Steps:** Use the unit "KG" for stock and "g" in a recipe.
- **Expected:** It works.
- **Actual:** The cost was unknown.
- **Cause:** Units were compared exactly.
- **Files:** backend/lib.js
- **Solution:** Common spellings are recognised.
- **Regression test:** backend/test/records.test.js: "B10"
- **Status:** Fixed

### B11. Wrong quantities were changed silently

- **Severity:** Medium
- **Steps:** Sell 2.7 kotas, or set packaging to −R9.
- **Expected:** Refused.
- **Actual:** 2 were sold, and the negative cost raised the profit.
- **Cause:** Values were cut off, and limits were missing.
- **Files:** backend/lib.js
- **Solution:** Whole numbers and limits are checked, with a message.
- **Regression test:** backend/test/records.test.js: "B11"
- **Status:** Fixed

### B16. A reversed period showed R0

- **Severity:** Medium
- **Steps:** Ask for records from 31 December to 1 January of the same year.
- **Expected:** An error.
- **Actual:** R0 in sales.
- **Cause:** The order was not checked.
- **Files:** backend/server.js
- **Solution:** Refused with a message.
- **Regression test:** backend/test/records.test.js: "B16"
- **Status:** Fixed

### B18. The busiest day and the week comparison were unfair

- **Severity:** Medium
- **Steps:** Open Insights on a Tuesday.
- **Expected:** Averages per open day, and equal numbers of days.
- **Actual:** Totals per weekday, and two days compared with a full week ("−70%").
- **Cause:** Days were added up, not averaged.
- **Files:** backend/analysis.js
- **Solution:** Averages per trading day, and the same number of days before.
- **Regression test:** backend/test/records.test.js: "B18"
- **Status:** Fixed

### B35. Amounts as lists or hex text were accepted

- **Severity:** Medium
- **Steps:** Send `amount: [5]` or `"0x10"`.
- **Expected:** Refused.
- **Actual:** Saved as 5 and 16.
- **Cause:** JavaScript’s loose number conversion.
- **Files:** backend/lib.js
- **Solution:** Only normal numbers are accepted.
- **Regression test:** backend/test/records.test.js: "invalid amounts are refused"
- **Status:** Fixed

### B36. Batch products had wrong costs and history

- **Severity:** Medium
- **Steps:** Create a batch product with packaging. Sell one and delete the sale.
- **Expected:** Packaging is in the cost, and the item is back in the history.
- **Actual:** The cost per item left out packaging, and no movement was recorded.
- **Cause:** Two places calculated the cost, and one case was missed.
- **Files:** backend/lib.js
- **Solution:** One calculation, and a movement for each change.
- **Regression test:** backend/test/records.test.js: "costing includes packaging", "random changes never break the rules"
- **Status:** Fixed

### B37. An unknown cost or pack size could never be filled in later

- **Severity:** Medium
- **Steps:** Add an ingredient without a price, then edit it.
- **Expected:** The cost and pack size can be added.
- **Actual:** They were ignored, so profit stayed incomplete.
- **Cause:** The edit did not apply these fields.
- **Files:** backend/lib.js, frontend/app.js
- **Solution:** Both can be edited.
- **Regression test:** backend/test/records.test.js: "B37"
- **Status:** Fixed

### B38. Recent transactions were in the order of typing

- **Severity:** Medium
- **Steps:** Today, record an expense with last week’s date.
- **Expected:** Newest date first.
- **Actual:** Last week’s expense was on top.
- **Cause:** The list was only reversed.
- **Files:** frontend/app.js
- **Solution:** Sorted by date, then by entry.
- **Regression test:** None of its own; checked on screen
- **Status:** Fixed

### B39. Letters outside English could arrive damaged

- **Severity:** Medium
- **Steps:** Send a long message with "š" or an emoji in several network packets.
- **Expected:** The same text.
- **Actual:** A character cut in two became "�".
- **Cause:** Each packet was turned into text separately.
- **Files:** backend/server.js
- **Solution:** Packets are joined before decoding.
- **Regression test:** backend/test/security.test.js: "B39"
- **Status:** Fixed

### B40. The whole request history was sent to the browser

- **Severity:** Medium
- **Steps:** Open `/api/state`.
- **Expected:** Only business records.
- **Actual:** All saved answers were included, and grew with each entry.
- **Cause:** The stored object was returned as it was.
- **Files:** backend/server.js
- **Solution:** Only the fields that the screens need are sent.
- **Regression test:** backend/test/security.test.js: "each owner only reaches their own business"
- **Status:** Fixed

### B41. Claude’s answers could be cut off

- **Severity:** Medium
- **Steps:** Ask a question that needs some thinking.
- **Expected:** A complete answer, or a clear message.
- **Actual:** The limit of 500 tokens also counted thinking.
- **Cause:** The limit was set for older models.
- **Files:** backend/ai.js
- **Solution:** A higher limit, low effort, and a check for cut-off answers.
- **Regression test:** backend/test/assistant.test.js: "when Claude fails" (cut off)
- **Status:** Fixed

### B42. The wrong product could be chosen

- **Severity:** Medium
- **Steps:** Type "sold 2 vienna" with several vienna products on the menu.
- **Expected:** IBA asks which one.
- **Actual:** The first product with the word was used.
- **Cause:** The first partial match won.
- **Files:** frontend/app.js
- **Solution:** Exact names first. Several matches give a question.
- **Regression test:** e2e/journey.test.js: step 11-12. Covered in part
- **Status:** Fixed

## Low

### B43. Wrong Sesotho words

- **Severity:** Low
- **Steps:** Switch to Sesotho and open Insights.
- **Expected:** South African Sesotho.
- **Actual:** "Mosupología", "Labobeli" and "Mantsiboea" as weekdays, and Lesotho spelling in places.
- **Cause:** The text was written without review.
- **Files:** frontend/app.js
- **Solution:** One dictionary with South African spelling, and a test for missing lines.
- **Regression test:** backend/test/i18n.test.js
- **Status:** Partly fixed. A fluent speaker must review it: docs/SESOTHO_REVIEW.md

### B44. An error page advised a reset

- **Severity:** Low
- **Steps:** Let a page fail while drawing.
- **Expected:** Safe advice.
- **Actual:** It suggested resetting, which deletes the records.
- **Cause:** Text from the demo.
- **Files:** frontend/app.js
- **Solution:** It now says that the records are safe and offers to try again.
- **Regression test:** None of its own
- **Status:** Fixed

### B45. Old code could save without confirmation

- **Severity:** Low
- **Steps:** Read `sendRules()`.
- **Expected:** Nothing is saved without confirmation.
- **Actual:** A batch was saved straight away. The function was no longer called.
- **Cause:** Left-over code.
- **Files:** frontend/app.js
- **Solution:** Removed.
- **Regression test:** backend/test/assistant.test.js: "nothing is saved" checks
- **Status:** Fixed

### B46. Documents and code did not match

- **Severity:** Low
- **Steps:** Compare README.md with backend/ai.js.
- **Expected:** The same model and features.
- **Actual:** A different default model, and "Node 18" although newer features were needed.
- **Cause:** They were changed separately.
- **Files:** README.md, frontend/README.md, .env.example
- **Solution:** Rewritten from the code, and the commands were run.
- **Regression test:** Commands run by hand
- **Status:** Fixed
