'use strict';
/* Reads and checks the server settings once, at start. A wrong value stops the server with a clear message instead of
 * failing later. Secret values are never printed. */
const path = require('node:path');

const on = v => /^(1|true|yes|on)$/i.test(v);
const off = v => /^(0|false|no|off)$/i.test(v);

function readConfig(env = process.env) {
  const problems = [];
  const flag = (name, fallback) => {
    const v = (env[name] || '').trim();
    if (!v) return fallback;
    if (!on(v) && !off(v)) problems.push(`${name} must be 1 or 0.`);
    return on(v);
  };
  const port = env.PORT === undefined || env.PORT === '' ? 3000 : Number(env.PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535) problems.push('PORT must be a whole number between 0 and 65535.');
  for (const name of ['IBA_ANTHROPIC_URL', 'IBA_TRANSLATE_URL', 'IBA_SPEECH_URL', 'IBA_VULAVULA_URL']) {
    if (!env[name]) continue;
    try { if (!/^https?:$/.test(new URL(env[name]).protocol)) throw new Error(); } catch { problems.push(`${name} must be a full http or https address.`); }
  }
  for (const name of ['ANTHROPIC_API_KEY', 'GOOGLE_API_KEY', 'VULAVULA_API_KEY'])
    if (env[name] && (/\s/.test(env[name].trim()) || /^(your|xxx|<)/i.test(env[name].trim()))) problems.push(`${name} does not look like a real key. Paste the key from the provider, or leave it empty.`);
  const production = env.NODE_ENV === 'production';
  const demoAccount = flag('IBA_DEMO_ACCOUNT', false);
  if (demoAccount && off((env.IBA_DEMO || '').trim())) problems.push('IBA_DEMO_ACCOUNT=1 needs the demo. Remove IBA_DEMO=0, or turn IBA_DEMO_ACCOUNT off.');
  const dataDir = path.resolve(env.IBA_DATA || path.join(__dirname, 'data'));
  return {
    problems, port, production, dataDir, dbFile: path.join(dataDir, 'iba.db'),
    demoAccount,                                       // npm start also keeps the test account ready, for a deployed demo
    demo: flag('IBA_DEMO', !production || demoAccount), // visitors may open a demo business
    signup: flag('IBA_SIGNUP', !demoAccount),          // new owners may create an account. Off next to the test account, whose password is public
    trustProxy: flag('IBA_TRUST_PROXY', false),        // read the visitor's address from X-Forwarded-For
    secureCookies: flag('IBA_SECURE_COOKIES', production) // sign-in cookie only over HTTPS
  };
}
module.exports = { readConfig };
