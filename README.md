# IBA
# Intelligent Business Assistant for Township Food Entrepreneurs

**Samsung Innovation Internship — 2027 Intake**

**Developer:** Nkanyezi Happy-Angel Mtimkulu

IBA is a financial assistant for small food businesses in South African townships. An owner records sales, expenses, credit and ingredient purchases on a phone, by typing or speaking in English or Sesotho. IBA then answers the questions that matter: did I make a profit, who owes me money, what must I buy for tomorrow, and what can I expect next week.

**Status:** working MVP. All automated tests pass. Live answers from Claude and real Sesotho speech have not been tested yet, because that needs keys and recordings ([checks to do by hand](docs/MANUAL_CHECKS.md)). The Sesotho text is a first draft that a fluent speaker must review ([how to review](docs/SESOTHO_REVIEW.md)).

## Live link to app
https://iba-production-195fcd40.up.railway.app/

## Start IBA

You need **Node.js 22.13 or newer** (24 LTS is best) and a browser. Check with `node --version`. There are no packages to install.

1. Open a terminal in the `IBA` folder.
2. Run `npm start`.
3. Open http://localhost:3000.
4. Create a business, or start the [demo account](#the-demo-account) to look around first.

Stop the server with Ctrl + C. The commands are the same on Windows and Linux.

To use another port, copy the settings file and change `PORT` in it:

| Windows PowerShell | Linux and macOS |
|---|---|
| `Copy-Item .env.example .env` | `cp .env.example .env` |

`npm start` reads `.env` by itself. Restart the server after a change.

## The demo account

For a presentation, run:

```bash
npm run demo
```

Open http://localhost:3000 and sign in:

| | |
|---|---|
| User name or email | `testaccount@email.com` |
| Password | `passw@rd` |
| Business | Kido & Sponza, a township food / Skhambane business |

- **The menu is real, the records are not.** The names and prices come from the shop's menu. The six weeks of sales, customers, purchases and ingredient prices are made up, and the app says so on every page. Customers have "(sample)" after their name.
- **To put the sample records back,** press **Reset demo** at the bottom of a page, or run `npm run demo -- --reset`. Starting the demo again keeps what you changed. If nobody changed anything, the records move up to today.
- **It is kept apart from real businesses.** The demo has its own folder, `backend/demo-data`, and new accounts are off there. IBA refuses to create the demo account in a database that holds a real business. `npm start` only creates it when you ask for it (see below). The password is stored as a hash.
- **A kota uses a quarter loaf,** so 4 kotas use 1 loaf, and 8 use 2. Nobody measured the chips, achaar, lengola, polony, cheese and special, so IBA shows those amounts as "not known yet" and does not claim an exact profit. One egg, vienna, russian or burger per kota is marked as an estimate.
- **Two things on the menu must be confirmed:** the R30 price, which was changed by hand, and "Special Cheese" in the R50 kota, which is listed as Special and Cheese.

### The demo account on a deployed server

Set this where your host keeps its environment variables, and start with `npm start` as usual:

```text
IBA_DEMO_ACCOUNT=1
```

IBA then creates the account with its sample records in the server's database, and keeps it there: what somebody records is still there after a restart or a new version. If nobody changed anything, the samples move up to today. New accounts are off, unless you also set `IBA_SIGNUP=1`.

- **Use a disk that stays.** Set `IBA_DATA` to a folder on the permanent disk or volume of your host. Without one, the sign-in still works after a restart, but the records go back to the samples.
- **Use an empty data folder.** If the database already holds another business, IBA does not create the account, and says so in the server log.

This password is public. Do not use the demo account on a server with real customers.

## The problem

Small food entrepreneurs may struggle to understand their financial position when sales, expenses, ingredient purchases and customer debts are recorded inconsistently. Complicated bookkeeping and exact ingredient measurements can introduce more work into already busy routines. IBA seeks to reduce that friction and help owners make informed decisions about spending, pricing, credit and stock.

### My experience

Earlier in 2026, I sold packets of scones on campus. Some hungry students asked to buy on credit and promised to pay later. I sometimes forgot who owed me money. With cash and card payments as well as credit sales, I found it difficult to work out how much I had received and whether I was making a profit.

Demand was unpredictable. On some days I returned with nearly all my packets unsold; on others I sold out and had to turn away customers. Ingredients also ran out at different rates, making it difficult to decide what to buy and how much of my earnings to reinvest.

These experiences showed me that sales alone do not tell a business owner whether their business is financially healthy.

### My cousin's experience

My cousin runs a kota business and identified purchasing too much or too little of her ingredients as a major challenge. Excess purchases can tie up scarce cash and create waste, whereas insufficient purchases can lead to missed sales. Her experience suggests that the financial planning problem extends beyond baking. I intend to explore her workflow further with her permission.

### Research context

The following published sources provide a starting point for understanding the wider problem. National research should not be treated as a Gauteng-only finding, and studies of selected traders do not establish that every township food business experiences the same challenges.

- [Statistics South Africa — Survey of Employers and the Self-Employed, 2023](https://www.statssa.gov.za/publications/P0276/P02762023.pdf): informal business activity and financial recordkeeping.
- [Challenges Facing Smallholder Crop Farmers and Informal Food Traders in the Agri-Food Value Chain in Gauteng Province (2024)](https://scielo.org.za/scielo.php?pid=S0301-603X2024000200006&script=sci_arttext): challenges facing informal food traders in Gauteng.
- [University of Johannesburg — Food waste among selected small businesses in Emfuleni (2024)](https://hdl.handle.net/10210/511938): food waste, stock management and financial consequences.
- [Standard Bank — Township Informal Economy Report (2025)](https://www.standardbank.co.za/southafrica/news-and-media/newsroom/80-percent-of-township-businesses-unregistered-reveals-standard-bank-inaugural-informal-economy-report): informal entrepreneurship, financial access and digital adoption.

The initial online questionnaire received no responses. Current primary evidence consists of my personal experience and my cousin's initial feedback. Further interviews and testing are required; published research does not replace the internship's primary validation requirements. Source links are carried forward from the research draft and should be checked against the original publications before submission.

## Who it is for

Kota sellers, home bakers, takeaways, street food vendors, caterers and other small food businesses. Many owners work alone, on a phone, with little time and expensive data.

## What IBA does

Help with money comes first. Ingredient tracking is there to get the costs and the shopping right.

| Page | What the owner can do |
|---|---|
| **Home** | See today's sales, money received, money spent, estimated profit and money owed, the last seven days, and one or two things to do next |
| **Money** | Tap what was sold, say how many and how it was paid, check it and save. Record money spent, and customers who pay back. Undo a mistake. Save the history as a PDF or for Excel (CSV), for all dates, this month or last month. **Full records** does the same for any dates |
| **Assistant** | Type or speak a question or a sale, in English, Sesotho or a mix |
| **Stock** | Ingredients, products, a shopping list and the stock history. A product is added by describing it. Batches, budgets and packaging costs are under **More options** |
| **Insights** | The sales estimate for next week, what to prepare tomorrow, the busiest day and the best-earning food |

### How the money is counted

Sales revenue includes cash, card, EFT and credit sales. Repayments are not new sales. Estimated profit = sales revenue - recorded food cost - operating expenses. Ingredient purchases are cash outflows, not automatically cost of food sold. Missing food costs make profit estimates incomplete: IBA then shows the profit as "under" an amount, never as an exact figure. Recorded money received includes card payments before settlement and fees; net cash movement is not a bank balance.

All amounts are in South African rand. Dates follow Johannesburg time.

## The assistant, in English and Sesotho

- **It uses the owner's records.** IBA calculates the figures, and Claude explains them. If an answer holds an amount that is not in the records, IBA points it out.
- **It asks when something is unclear.** "Sold 5 kota for R50" can mean R50 each or R50 in total, so IBA asks.
- **Nothing is saved without confirmation.** The assistant only fills in a preview. The owner checks it, changes it and confirms it.
- **It prepares products for the owner.** Say or type "Add product Russian kota R35 with cheese", or use **Stock → Products → Add product** and describe it in your own words. IBA fills in the form, and the owner corrects it and saves. Amounts can be a quarter, a half, one, pieces, spoons, cups, packets, bottles, a little, a handful or an exact amount. What the owner did not say stays "I do not know yet", or is marked "Estimate: check it" when it comes from a similar product, from Claude or from the built-in list of common foods. IBA never guesses a price. A product can be sold before its recipe is complete.
- **It works without keys and without internet.** Simple built-in rules then handle common records and questions, and IBA says so.
- **It does not give advice on loans, tax or investments.** It sends the owner to a qualified person.

For voice, in the Assistant or when describing a product, the owner taps the microphone and speaks for up to 55 seconds. The text appears in the message box to check and change before sending. The recording goes to the speech service only after the owner taps the microphone, and IBA does not store it. Without a speech key, IBA offers the browser's own speech recognition, which sends the sound to the maker of the browser.

### Set up the AI services

Put the keys in `.env` on the server. They never reach the browser.

| Setting | What it turns on | Where to get it |
|---|---|---|
| `ANTHROPIC_API_KEY` | Better understanding, and advice from Claude | [platform.claude.com](https://platform.claude.com) |
| `GOOGLE_API_KEY` | English and Sesotho voice, and translation | [Google Cloud console](https://console.cloud.google.com), with the Speech-to-Text and Translation APIs switched on |
| `VULAVULA_API_KEY` | Voice for South African languages. Used first for Sesotho | [Lelapa AI](https://lelapa.ai) |

These services cost money for each use. [.env.example](.env.example) lists every setting. The Assistant page shows if a service is set up, working or failing.

## Use without internet

Open IBA once with internet, and sign in. After that the app opens offline. New records are kept on the phone and shown as waiting. When the internet is back, they are sent in order, each one only once. If the server refuses a record, for example because the stock is gone, IBA keeps it and lets the owner try again or delete it.

The phone can install IBA as an app from the browser menu. Claude, voice and new sign-ins need internet. On a shared phone, each owner only sees their own records.

## How the sales estimate works

1. IBA adds up the sales for each past day. Days without records are treated as unknown, not as R0. Owners can mark a day as closed.
2. With fewer than **14 days** of recorded sales, IBA gives no estimate and says how many days are missing.
3. It tries six simple methods, such as an average or the same weekday in recent weeks. Each one is tested on the owner's own past, using only the days before the day it predicts.
4. The method with the smallest error wins, but only if it clearly beats a plain average.
5. The screen shows a likely range, how far off past estimates were, and how much data there is.

Estimates are never saved as sales, purchases or batches. They do not know about holidays, weather or paydays.

## How it is built

```mermaid
flowchart LR
  P["Phone browser<br>screens, offline records"] -->|"records, questions, sound"| S["Node.js server<br>sign-in, checks, rules"]
  S --> D[("SQLite<br>one file")]
  S -->|"if a key is set"| A["Claude, Google,<br>Vulavula"]
```

| Part | Technology |
|---|---|
| Screens | Plain HTML, CSS and JavaScript, installable (PWA), IndexedDB for offline records |
| Server | Node.js without packages |
| Database | SQLite, built into Node.js |
| Rules | Plain JavaScript in `shared/`, used by both the server and the browser, so offline checks are the same |
| Tests | Node's test runner, and Playwright for the browser |

```text
shared/     domain.js (money and stock rules), forecast.js, analysis.js, advisor.js, nlu.js and
            recipes.js (assistant without AI),
            i18n.js and sesotho.js (languages)
backend/    server.js, db.js, auth.js, assistant.js, ai.js (Claude), speech.js, demo.js and start-demo.js (the demo
            account), admin.js, config.js, data/ (your database, not in git), test/
frontend/   index.html, style.css, app.js and the page files, store.js (offline), voice.js, pdf.js, sw.js
e2e/        browser tests
docs/       checks to do by hand, Sesotho review
```

## The database

There is nothing to set up. The first start creates `backend/data/iba.db`. A new version of IBA updates the database by itself and makes a copy first. Set `IBA_DATA` to use another folder.

| Task | Command |
|---|---|
| Make a backup now | `npm run admin -- backup` |
| Set a new password for an owner | `npm run admin -- reset-password --user NAME` |

IBA also makes a backup each day and keeps the last 14 in `backend/data/backups`. Copy that folder to another computer regularly. To go back to a backup, stop the server, move `iba.db`, `iba.db-wal` and `iba.db-shm` to another folder, copy the backup to `iba.db`, and start again.

### Move old records

Older versions kept everything in `backend/data/iba.json`. To move it into an account:

1. Start IBA, create a business and stop the server.
2. Run the command below, with your own user name.

   ```bash
   npm run admin -- import backend/data/iba.json --user NAME
   ```

3. Start IBA again.

IBA compares the totals before and after, and does not change the old file. Records that came from the old demo are marked as demo data. If they are really yours, add `--real` at the end. The account must still be empty.

## Run the tests

```bash
npm test
```

This needs no internet, keys or packages. The browser tests need Playwright and Microsoft Edge:

```bash
npm install
npm run test:e2e
```

`npm install` adds only this test tool. For another browser, set `IBA_BROWSER` to `chrome`, or to `chromium` after `npx playwright install chromium`. The browser tests follow an owner from a new account to a forecast, on a computer and on a phone screen, with offline use and lost connections.

[BUG_REPORT.md](BUG_REPORT.md) lists the faults that were found and the test for each one.

## Put IBA online

IBA needs a server that keeps its files, such as a small virtual server, or a hosting service with a permanent disk. Hosting for static files only is not enough.

1. Install Node.js 24 and copy the project to the server.
2. Create `.env` with your keys and these lines:

   ```text
   NODE_ENV=production
   IBA_DATA=/var/lib/iba
   IBA_TRUST_PROXY=1
   ```

3. Put a web server with **HTTPS** in front of it, such as Caddy or nginx, and send the requests to port 3000. Close port 3000 to the outside. Phones only allow the microphone and installing over HTTPS.
4. Keep `npm start` running with systemd or the tools of your host. Run **one** copy only.
5. Create your accounts. Then set `IBA_SIGNUP=0` if nobody else may join.
6. Copy the backups to another place each day.

With `NODE_ENV=production`, the demo is off unless you set `IBA_DEMO=1`. IBA holds financial records and customer names, so read the Protection of Personal Information Act (POPIA) before real customers use it.

These steps have not been tried on a live host yet.

## If something does not work

| Problem | What to do |
|---|---|
| "Port 3000 is already in use" | Stop the other program, or set `PORT` in `.env` |
| The microphone does not work | Use http://localhost:3000 or HTTPS, and allow the microphone in the browser |
| The assistant only gives simple answers | Set `ANTHROPIC_API_KEY` and restart. The Assistant page shows the reason if the key does not work |
| No estimate on the Insights page | Record sales on at least 14 days |
| "Profit not known" | Add the price of the ingredients |

## Known limits

- Live Claude, Google and Vulavula services, real Sesotho speech, and real phones have not been tested yet.
- The Sesotho text and the Sesotho words that IBA understands need review by a fluent speaker.
- The estimate was tested with made-up records, not with a real business.
- One account has one business and one user. There is no password reset by email: the person who runs the server sets a new one.
- IBA runs as one server process, and limits on sign-in attempts start again after a restart.
- Profit is an estimate. It leaves out costs that were not recorded. IBA does no tax or bank reconciliation.

## Next steps

1. Do the checks by hand, with fluent speakers and real phones.
2. Let a few owners use IBA for four weeks, and compare the estimates with their real sales.
3. Add more South African languages, starting with isiZulu.
4. Add reminders for customers who owe money.

IBA succeeds if it helps owners record quickly, see the difference between sales, money received and profit, collect what they are owed, and buy ingredients with less guesswork. That must be measured with real owners.

## Licences

The fonts DM Sans and Patrick Hand are included under the SIL Open Font License ([details](frontend/fonts/README.txt)).
