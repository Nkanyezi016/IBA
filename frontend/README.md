# IBA screens

The browser part of IBA. The server in `backend/` serves these files, so start IBA with `npm start` in the main folder. They do not work on their own. The [main README](../README.md) explains the project, the research and the setup.

There is no build step. The scripts load in the order of `index.html`, after the shared rules from `shared/`:

| File | Task |
|---|---|
| `core.js` | Small helpers: text, money, dates, safe HTML |
| `store.js` | Talks to the server, keeps records for offline use and sends waiting entries |
| `voice.js` | Microphone |
| `pdf.js` | Makes the PDF of the history on the device |
| `pages.js`, `stock.js` | What each page looks like |
| `app.js` | What happens when the owner taps, types or sends |
| `sw.js` | Lets the app open without internet. It never stores answers from `/api/` |

Write new text in English with `T('…')` and add the Sesotho to `shared/sesotho.js`. `npm test` fails if it is missing.
