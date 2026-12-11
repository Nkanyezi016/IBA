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

## Run the frontend

No dependencies or build step are required. From the project directory:

```bash
python -m http.server 8000
```

Open http://localhost:8000 in your browser. Use localhost or HTTPS for microphone permissions. The static files can also be deployed to a static hosting provider. A live deployment is not included in this package.

## What works in this prototype

- Responsive interface inspired by the supplied Postcard Pages design: pink accents, serif headings, handwritten-style logo, neutral panels and simple forms.
- Fictional demo data and local browser persistence.
- Create, edit, delete, search and filter transactions; record credit sales and repayments with balance validation.
- Financial totals and a seven-day sales chart, outstanding balances and rule-based recommendations.
- Add, edit and remove ingredients, record approximate stock levels and estimate portion costs.
- Local rule-based text assistant for simple single-amount sales and expenses, plus profit, credit and stock questions; confirmation required before saving.
- Browser microphone recording and playback. No audio is uploaded or transcribed.

## Financial conventions

Sales revenue includes cash, card, EFT and credit sales. Repayments are not new sales. Estimated profit = sales revenue − recorded food cost − operating expenses. Ingredient purchases are cash outflows, not automatically cost of food sold. Missing food costs make profit estimates incomplete. Recorded money received includes card payments before settlement and fees; net cash movement is not a bank balance. All overview totals cover all recorded dates unless explicitly labelled otherwise.

## Remaining work

- Secure backend, authentication, per-business database and authorisation.
- Evaluate speech-to-text support for Sesotho and mixed-language recordings, including accuracy for amounts and payment methods.
- Integrate a multilingual model with validated tool calls, user confirmation and audit history.
- Connect ingredient purchases, recipe estimates and production records without double counting.
- Add demand and budget-based purchase recommendations when sufficient reliable data exists.
- Test with real entrepreneurs using fictional test records, deploy publicly and provide test access.

The current assistant is a transparent rule-based preview, not a functioning multilingual AI agent. No claim is made that speech recognition or free-tier AI deployment has been validated. Browser storage is not suitable for confidential production financial information. Use fictional customer references only. No real customer or personal data should be entered into the public prototype.

## Success criteria

The intended product should help owners record transactions quickly, understand money received versus sales and profit, recover outstanding credit, and plan ingredient purchases with less guesswork. These outcomes must be evaluated through feedback and testing rather than assumed.

## Project structure

```text
IBA/
  index.html  — application shell
  style.css   — responsive visual design
  app.js      — frontend state, views, calculations and interactions
  README.md   — problem research, scope and setup
```

The prototype uses plain HTML, CSS and JavaScript to minimise setup and make future backend integration straightforward. The original design reference informed the styling; no travel-journal functionality is reused.
