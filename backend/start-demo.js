'use strict';
/* Starts IBA for a presentation:  npm run demo            keeps what was changed in the demo account
 *                                  npm run demo -- --reset puts the sample records back
 * It uses its own data folder, so the demo account never sits next to real businesses. New accounts are off here. */
const path = require('node:path');
process.env.IBA_DATA = process.env.IBA_DEMO_DATA || path.join(__dirname, 'demo-data');
process.env.IBA_DEMO = '1';
process.env.IBA_SIGNUP = process.env.IBA_SIGNUP || '0';
require('./server').start({ demoAccount: process.argv.includes('--reset') ? 'reset' : 'keep' });
