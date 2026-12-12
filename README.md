# IBA
# Intelligent Business Assistant for Township Food Entrepreneurs

**Samsung Innovation Internship — 2027 Intake**
 
**Developer:** Nkanyezi Happy-Angel Mtimkulu

**Status:** Working prototype: five-page app, Node.js backend, and an AI assistant that needs API keys (see below).

## Run locally

### What you need

- **Node.js 18 or newer** (download from nodejs.org, LTS version). Check with `node --version`.
- No npm packages to install. IBA uses only the built-in Node.js libraries.
- A browser: **Chrome or Edge** recommended (voice input works best there).

### Start the app

1. Download or unzip the project and open a terminal in the `IBA` folder (the one that contains `backend` and `frontend`).
2. Start the server:

   ```bash
   node backend/server.js
   ```

   You should see `IBA running at http://localhost:3000`.
3. Open **http://localhost:3000** in your browser.
4. To stop the server, press `Ctrl + C` in the terminal.

To use a different port, set `PORT` first, for example `PORT=8080 node backend/server.js` (Windows PowerShell: `$env:PORT=8080; node backend/server.js`).

The first run creates the demo data file at `backend/data/iba.json`. Your records stay on this computer. Use **Reset demo** in the footer to restore the demo; IBA keeps a backup of the old data first.

### Run the tests

```bash
npm test
```

All tests should pass. This uses Node's built-in test runner and needs no internet or API keys.

### Turn on the AI features (optional)

Without keys, IBA still records sales, expenses, credit and stock, shows the dashboards, and answers a few simple questions with built-in rules.

To turn on the AI, set these **on the server** (never in the frontend files, and never commit them to git):

| Variable | What it enables |
|---|---|
| `ANTHROPIC_API_KEY` | Smart understanding of typed and spoken messages, and answers and advice from your records. |
| `IBA_AI_MODEL` | Claude model name, default `claude-sonnet-5-5`. |
| `GOOGLE_API_KEY` | Server speech-to-text and Sesotho/English translation (Google Cloud, needs billing enabled). |
| `IBA_SPEECH_LANG_ST` | Sesotho speech code, default `st-ZA`. Google's Sesotho support varies by region and model. |

`.env.example` lists these. The server reads variables from its environment; it does not read `.env` by itself. Set them before starting:

- **macOS / Linux:** `export ANTHROPIC_API_KEY="your-key"` then `node backend/server.js`
- **Windows PowerShell:** `$env:ANTHROPIC_API_KEY="your-key"` then `node backend/server.js`
- **Keep them in a file:** on Node 20.6 or newer, run `node --env-file=.env backend/server.js` after copying `.env.example` to `.env`.

Check what is on: open **http://localhost:3000/api/ai/status** in your browser. `advice` and `understand` show whether Claude is set up; `transcribe` shows the server voice service.

Without `GOOGLE_API_KEY`, the microphone uses your browser's built-in speech recognition (Chrome or Edge). IBA does not record or store audio in that case, but the browser sends the speech to its own service.

### Troubleshooting

- **Port already in use:** another program is using port 3000. Stop it or use `PORT=8080`.
- **Microphone does not work:** open the app at `http://localhost:3000` (not an IP address), or use HTTPS, and allow microphone access.
- **Assistant gives the same answer to every question:** the Claude key is not set, so only simple built-in rules run. Set `ANTHROPIC_API_KEY`, restart the server, and check `/api/ai/status`.
- **Voice says it is not set up:** set `GOOGLE_API_KEY`, or use Chrome/Edge for browser speech recognition.
- **Smart service unavailable:** the message after it shows the provider's reason (the key is never shown).

## Overview

IBA is a mobile-first financial assistant for small and informal food entrepreneurs in South African townships. It aims to make everyday financial management accessible through simple bookkeeping, practical recommendations and a conversational assistant that can eventually understand spoken English and Sesotho. Ingredient tracking supports financial and purchasing decisions rather than being the main purpose of the product.

## Problem discovery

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

## Problem statement

Small food entrepreneurs may struggle to understand their financial position when sales, expenses, ingredient purchases and customer debts are recorded inconsistently. Complicated bookkeeping and exact ingredient measurements can introduce more work into already busy routines. IBA seeks to reduce that friction and help owners make informed decisions about spending, pricing, credit and stock.

## Proposed solution

IBA brings together three capabilities:

1. **Financial management:** sales, expenses, payment methods, credit, repayments, estimated profit and financial insights.
2. **Conversational business agent:** planned English and Sesotho speech transcription and natural-language understanding, with confirmed actions that record transactions and recommendations grounded in actual records.
3. **Flexible ingredient tracking:** familiar units, approximate stock levels and optional portion yields to help estimate costs and plan purchases.

The intended users include kota sellers, home bakers, takeaways, street food vendors, caterers and other small food businesses. The interface is intentionally limited to five pages: Home, Money, Assistant, Stock and Insights.

## AI assistant (implemented)

- **Languages:** English and Sesotho UI language toggle, Sesotho/English/mixed message handling, automatic language detection option.
- **Voice without a Google key:** the microphone uses the browser's built-in speech recognition (Chrome or Edge). No audio is recorded or uploaded by IBA, but the browser sends the audio to its own speech service. Sesotho in the browser depends on the browser supporting `st-ZA`; otherwise it may fail or use English. Check the words before sending.
- **Voice with `GOOGLE_API_KEY`:** Browser microphone recording (MediaRecorder; Chrome/Android WebM-Opus, Safari MP4 is not supported by the speech service) -> backend `/api/ai/transcribe` -> transcript is put into the editable message box -> user sends or edits first. In Automatic mode the speech service is asked for English and Sesotho; if Sesotho is rejected it retries English-only and shows a note.
- **Natural-language records:** `/api/ai/extract` turns a typed or transcribed message into a proposed sale, expense, customer credit/repayment or batch. It never writes. The card shows the proposal; nothing is saved until the owner confirms. Missing details (product, quantity, amount, customer) are asked for instead of guessed.
- **Questions:** `/api/ai/chat` answers from real IBA data (sales, profit, expenses, debts, stock, busy days). Pricing guidance uses the recorded food cost; if a cost is unknown the answer says so.
- **Intent/action flow:** with AI understanding on, Claude extracts the intent (English, Sesotho or mixed). The proposal goes through the same validation as the rest of IBA. Built-in rules are the fallback when AI is off; they only understand simple questions. Saving happens only after explicit confirmation through the existing validated transaction endpoints.
- **Language:** the Language select (Automatic / English / Sesotho) controls typing and voice. Sesotho answers are translated with Google when `GOOGLE_API_KEY` is set; the English original is shown underneath. Google Translation supports Sesotho (`st`). Google Speech-to-Text Sesotho (`st-ZA`) availability depends on region and model; verify it before relying on it.
- **Financial answers:** deterministic calculations come from existing backend logic (`backend/lib.js`/analysis). AI responses are constrained to provided business data; missing/unknown values are reported as unknown.
- **Safety:** no frontend API keys, request validation, no silent transaction writes, confirmation before save, no fabricated save success, duplicate-submit protection via request IDs on write endpoints.
- **Privacy:** audio is sent to backend only when user records for transcription; raw recordings are not stored by IBA server.

## Demo menu (Skhambane)

The demo includes a township takeaway menu: 11 kota (each with lengola, achaar and slap chips plus the fillings) and 8 extras, with the printed prices. Costs and stock are fictional. Each kota is one product (for example "Vienna, cheese & special kota"), so each sale deducts its own ingredients.

- New or reset demo data includes the menu.
- Existing data: use **Add Skhambane menu (demo)** in the Record section on the Money page. It only adds what is missing and never changes or removes existing items or sales.
- The printed "Vienna, cheese & special" price was written over (R38 crossed out, R30 written). R30 is used; change it in the Stock page if it is wrong.

## Financial conventions

Sales revenue includes cash, card, EFT and credit sales. Repayments are not new sales. Estimated profit = sales revenue - recorded food cost - operating expenses. Ingredient purchases are cash outflows, not automatically cost of food sold. Missing food costs make profit estimates incomplete. Recorded money received includes card payments before settlement and fees; net cash movement is not a bank balance.

## Tests

```bash
npm test
```

The tests cover the domain rules (`lib.test.js`), the AI helpers (`ai.test.js`, with mocked Claude, Google and speech services so they need no keys) and the HTTP server (`server.test.js`). Real Sesotho speech and live provider answers need your own keys and should be checked with real recordings.

## Project structure

```text
IBA/
  package.json       — start and test scripts
  .env.example       — environment variables (copy to .env, never commit real keys)
  backend/
    server.js        — HTTP server and routes under /api
    lib.js           — records, stock, costs, demo data (validation and rules)
    analysis.js      — insights and per-product figures
    ai.js            — Claude, Google translation and speech (keys read from the environment)
    data/            — your data file (created on first run; not for git)
    test/            — automated tests
  frontend/
    index.html       — application shell
    style.css        — responsive visual design
    app.js           — screens, interactions and the assistant
    README.md        — frontend notes
  README.md          — this file: setup, research, scope
```

The app is plain HTML, CSS and JavaScript on the frontend and Node.js with no npm dependencies on the backend.
