"use strict";

function createTestRecorder(suiteName, meta = {}) {
    const startedAt = new Date().toISOString();
    const steps = [];

    return {
        pass(label) {
            steps.push(`✔ ${label}`);
        },
        fail(label, err) {
            const msg = err?.message ? String(err.message).split("\n")[0] : String(err || "failed");
            steps.push(`✖ ${label}: ${msg}`);
        },
        getSteps() {
            return [...steps];
        },
        async writeResultsCard(client, advShortId, passed) {
            if (!advShortId) return;
            const finishedAt = new Date().toISOString();
            const lines = [
                `Suite: ${suiteName}`,
                `Status: ${passed ? "PASS" : "FAIL"}`,
                `Timestamp: ${finishedAt} (started ${startedAt})`,
                `Module: v${meta.pkgVersion || "?"} | Branch: ${meta.branch || "?"} | Git: ${meta.gitHash || "?"}`,
                ...(meta.buildStamp ? [`Build: ${meta.buildStamp}`] : []),
                ...(meta.runtimeVersion ? [`Runtime: ${meta.runtimeVersion}`] : []),
                "",
                "Checks:",
                ...steps
            ];
            const description = lines.join("\n");
            try {
                const cards = await client.getStoryCards(advShortId);
                const existing = cards.find(c => /^Test Results$/i.test((c.title || "").trim()));
                if (existing) {
                    await client.updateStoryCard(advShortId, existing, {
                        type: "Test",
                        keys: "test_results_do_not_trigger",
                        value: "Automated live regression summary (see Notes).",
                        description
                    });
                } else {
                    await client.createStoryCard({
                        shortId: advShortId,
                        contentType: "adventure",
                        title: "Test Results",
                        keys: "test_results_do_not_trigger",
                        value: "Automated live regression summary (see Notes).",
                        type: "Test",
                        description
                    });
                }
                console.log(`  📋 Wrote 'Test Results' Story Card on adventure ${advShortId}`);
            } catch (e) {
                console.warn(`  ⚠️ Could not write 'Test Results' Story Card: ${e.message}`);
            }
        }
    };
}

module.exports = {
    createTestRecorder
};
