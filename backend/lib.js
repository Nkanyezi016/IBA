'use strict';
// The domain rules live in shared/domain.js so the server and the offline copy in the browser use the same calculations.
module.exports = { ...require('../shared/domain'), ...require('./demo') };
