"use strict";
// Both operations share one bounded scraping worker and page cache.
module.exports = { load: (...args) => require("./exophase-presentation-client").loadGroups(...args) };
