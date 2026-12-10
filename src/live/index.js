"use strict";

const runner = require("./runner");
const recorder = require("./recorder");

module.exports = {
    ...runner,
    ...recorder
};
