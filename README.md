# IBA
# Intelligent Business Assistant for Township Food Entrepreneurs

**Samsung Innovation Internship — 2027 Intake**
 
**Developer:** Nkanyezi Happy-Angel Mtimkulu

**Status:** Functional frontend prototype; backend and multilingual AI integration planned.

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

## Run locally

Requires Node.js 18+ (no npm dependencies).

```bash
node backend/server.js
```

Open http://localhost:3000 in your browser. Use localhost or HTTPS for microphone permissions.

### Optional AI setup

Copy `.env.example` to your environment and set keys on the server (never in frontend code):

- `ANTHROPIC_API_KEY` - enables AI financial guidance/chat responses grounded in business data.
- `GOOGLE_API_KEY` - enables translation and speech-to-text endpoints.
- `IBA_SPEECH_LANG_ST` - Sesotho speech language code (default `st-ZA`). Verify real Sesotho support/accuracy with your provider before production. Provider error messages (without keys) are shown in the app so you can see why a transcription failed.

Without keys, IBA still runs: sales/expense/stock recording, dashboards, and local rule-based assistant parsing/confirmation flows work.

## AI assistant (implemented)

- **Languages:** English and Sesotho UI language toggle, Sesotho/English/mixed message handling, automatic language detection option.
- **Voice without a Google key:** the microphone uses the browser's built-in speech recognition (Chrome or Edge). No audio is recorded or uploaded by IBA, but the browser sends the audio to its own speech service. Sesotho in the browser depends on the browser supporting `st-ZA`; otherwise it may fail or use English. Check the words before sending.
- **Voice with `GOOGLE_API_KEY`:** Browser microphone recording (MediaRecorder; Chrome/Android WebM-Opus, Safari MP4 is not supported by the speech service) -> backend `/api/ai/transcribe` -> transcript is put into the editable message box -> user sends or edits first. In Automatic mode the speech service is asked for English and Sesotho; if Sesotho is rejected it retries English-only and shows a note.
- **Natural-language records:** `/api/ai/extract` turns a typed or transcribed message into a proposed sale, expense, customer credit/repayment or batch. It never writes. The card shows the proposal; nothing is saved until the owner confirms. Missing details (product, quantity, amount, customer) are asked for instead of guessed.
- **Questions:** `/api/ai/chat` answers from real IBA data (sales, profit, expenses, debts, stock, busy days). Pricing guidance uses the recorded food cost; if a cost is unknown the answer says so.
- **Intent/action flow:** with AI understanding on, Claude extracts the intent (English, Sesotho or mixed). The proposal goes through the same validation as the rest of IBA. Local rule-based parsing is the fallback when AI is off. Saving happens only after explicit confirmation through the existing validated transaction endpoints.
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
node --test backend/test/lib.test.js
node --test backend/test/ai.test.js
node --test backend/test/server.test.js
```

External-provider transcription/translation/AI tests are mocked for determinism; real Sesotho audio/provider validation requires configured credentials.

## Project structure

```text
IBA/
  index.html  — application shell
  style.css   — responsive visual design
  app.js      — frontend state, views, calculations and interactions
  README.md   — problem research, scope and setup
```

The prototype uses plain HTML, CSS and JavaScript to minimise setup and make future backend integration straightforward. The original design reference informed the styling; no travel-journal functionality is reused.
