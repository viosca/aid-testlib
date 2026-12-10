"use strict";

const { createDraftTestbed } = require("./runner");
const { createCascadeTestbed } = require("./cascade");
const { createTestRecorder } = require("./recorder");

function getDefaultClient() {
    const { AIDClient } = require("aid-connector");
    return new AIDClient();
}

async function runSuite(suiteName, config, fn) {
    if (typeof config === "function") {
        throw new TypeError("runSuite(suiteName, config, fn) requires a config object.");
    }
    const client = config.client || getDefaultClient();
    const meta = config.meta || {};
    const rec = config.recorder || createTestRecorder(suiteName, meta);

    const bed = config.cascade
        ? await createCascadeTestbed(client, config.cascade)
        : await createDraftTestbed(client, config.testbed);

    let passed = false;
    let activeStep = null;

    async function step(label, stepFn) {
        activeStep = label;
        try {
            const result = await stepFn();
            rec.pass(label);
            activeStep = null;
            return result;
        } catch (err) {
            rec.fail(label, err);
            activeStep = null;
            throw err;
        }
    }

    try {
        await fn({ client, bed, adv: bed.adv, hostId: bed.hostId, rec, meta, step });
        passed = true;
    } catch (err) {
        if (activeStep) {
            rec.fail(activeStep, err);
        } else if (rec.getSteps().length === 0 || !rec.getSteps().some(s => s.startsWith("✖"))) {
            rec.fail("suite", err);
        }
        throw err;
    } finally {
        if (!config.skipResultsCard) {
            await rec.writeResultsCard(client, bed.adv?.shortId, passed);
        }
        await bed.cleanup();
    }

    return { bed, passed, steps: rec.getSteps() };
}

module.exports = {
    runSuite
};
