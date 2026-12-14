"use strict";

const fs = require("fs");
const path = require("path");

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
        formatMarkdownReport(passed, extra = {}) {
            const finishedAt = new Date().toISOString();
            const lines = [
                `# ${suiteName} — Test Results`,
                "",
                `- **Status:** ${passed ? "PASS" : "FAIL"}`,
                `- **Timestamp:** \`${finishedAt}\` (started \`${startedAt}\`)`,
                `- **Version:** \`v${meta.pkgVersion || "?"}\` | **Branch:** \`${meta.branch || "?"}\` | **Git:** \`${meta.gitHash || "?"}\``
            ];
            if (meta.buildStamp) lines.push(`- **Build:** ${meta.buildStamp}`);
            if (meta.runtimeVersion) lines.push(`- **Runtime:** ${meta.runtimeVersion}`);
            if (extra.hostId || extra.advShortId) {
                lines.push(`- **Draft Testbed:** Scenario \`${extra.hostId || "?"}\` / Adventure \`${extra.advShortId || "?"}\``);
            }
            if (Array.isArray(extra.unitSuites) && extra.unitSuites.length > 0) {
                lines.push("", "## Unit Suites", ...extra.unitSuites.map(s => `- ${s}`));
            }
            lines.push("", "## Live Regression Checks", ...(steps.length > 0 ? steps.map(s => `- ${s}`) : ["- *(no steps recorded)*"]));
            if (Array.isArray(extra.notes) && extra.notes.length > 0) {
                lines.push("", "## Notes", ...extra.notes.map(n => `- ${n}`));
            }
            lines.push("");
            return lines.join("\n");
        },
        writeMarkdownReport(reportPath, passed, extra = {}) {
            if (!reportPath) return null;
            const resolved = path.resolve(reportPath);
            fs.mkdirSync(path.dirname(resolved), { recursive: true });
            const content = this.formatMarkdownReport(passed, extra);
            fs.writeFileSync(resolved, content, "utf8");
            console.log(`  📝 Wrote Markdown test report to ${resolved}`);
            return resolved;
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
