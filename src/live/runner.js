"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execSync } = require("child_process");

const REGRESSION_PROMPT = [
    "You are Detective Miller at Larion Precinct, standing beside the rain-streaked window of the squad room with your partner, Sergeant Vance.",
    "\"The coroner just called from the Dockside Warehouse,\" Vance says, tossing a manila folder onto the desk. \"Victim's name is Marcus Vale. No forced entry, and the night watchman, Charlie, claims he saw Elena slip out the back alley ten minutes before the shots.\"",
    "You pick up the brass shell casing sealed in the evidence bag, weighing Vance's words as thunder rolls across Larion."
].join("\n\n");

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function sanitizeKey(key) {
    return String(key || "default").replace(/[^a-zA-Z0-9._-]/g, "_");
}

function resolveStatePath(key, statePath) {
    if (statePath) return path.resolve(statePath);
    return path.join(process.cwd(), `.testbed-state.${sanitizeKey(key)}.json`);
}

function loadSuiteState(filePath) {
    try {
        if (fs.existsSync(filePath)) {
            return JSON.parse(fs.readFileSync(filePath, "utf8")) || {};
        }
    } catch (_) {}
    return {};
}

function saveSuiteState(filePath, stateObj) {
    fs.writeFileSync(filePath, JSON.stringify(stateObj, null, 2), "utf8");
}

function resolveHookContent(hookSpec) {
    if (!hookSpec) return "";
    if (typeof hookSpec === "string") {
        return fs.readFileSync(hookSpec, "utf8");
    }
    if (typeof hookSpec === "object") {
        if (typeof hookSpec.code === "string") return hookSpec.code;
        if (typeof hookSpec.file === "string") return fs.readFileSync(hookSpec.file, "utf8");
    }
    throw new TypeError("Hook spec must be a file path string, { file }, { code }, or omitted.");
}

function getRepoBuildMeta(repoRoot, libPath) {
    let gitHash = "unknown";
    let branch = "unknown";
    try {
        gitHash = execSync("git rev-parse --short HEAD", {
            cwd: repoRoot,
            stdio: ["ignore", "pipe", "ignore"]
        }).toString().trim();
        branch = execSync("git rev-parse --abbrev-ref HEAD", {
            cwd: repoRoot,
            stdio: ["ignore", "pipe", "ignore"]
        }).toString().trim();
    } catch (_) {}

    let pkgVersion = "unknown";
    try {
        const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
        pkgVersion = pkg.version || "unknown";
    } catch (_) {}

    let buildStamp = "";
    if (libPath) {
        try {
            const head = fs.readFileSync(libPath, "utf8").slice(0, 2000);
            const m = head.match(/Build Generation:\s*([^\n\r]+)/i) || head.match(/Built:\s*([^\n\r]+)/i);
            if (m) buildStamp = m[1].trim();
        } catch (_) {}
    }

    return { gitHash, branch, pkgVersion, buildStamp };
}

async function sendTurn(client, advId, advShortId, text, type = "do", opts = {}) {
    const { maxPolls = 40, pollIntervalMs = 1500, quiet = false } = opts;
    const key = crypto.randomUUID();
    if (!quiet) console.log(`\n  >>> Action: [${type}] "${text}"`);
    await client.actionRequest({ adventureId: advId, type, text, key });

    let completed = false;
    for (let i = 0; i < maxPolls; i++) {
        await sleep(pollIntervalMs);
        const chk = await client.checkActionRequest({ adventureId: advId, key });
        if (!chk.isProcessing && chk.processingState !== "request_received") {
            if (chk.processingState === "failed") {
                throw new Error(`AID actionRequest failed for [${type}] "${text}"`);
            }
            completed = true;
            break;
        }
    }

    if (!completed) {
        throw new Error(
            `AID actionRequest timed out after ${maxPolls * pollIntervalMs}ms for [${type}] "${text}"`
        );
    }

    const updated = await client.getAdventure(advShortId);
    if (!quiet) {
        const lastActions = (updated.actionWindow || []).slice(-2);
        for (const a of lastActions) {
            console.log(`  <<< [${a.type}]: ${(a.text || "").trim()}`);
        }
    }
    return updated;
}

async function driveContinues(client, advId, advShortId, maxTurns = 6, opts = {}) {
    if (!opts.quiet) {
        console.log("\n  Driving continue turns for background generation/thought cycles...");
    }
    let updated = null;
    for (let i = 1; i <= maxTurns; i++) {
        updated = await sendTurn(client, advId, advShortId, "", "continue", opts);
        const lastAction = (updated.actionWindow || []).slice(-1)[0];
        if (lastAction && !lastAction.text.includes('please select "continue"')) {
            break;
        }
    }
    return updated;
}

async function createDraftTestbed(client, options = {}) {
    const {
        key,
        title,
        description = "Persistent unpublished [TEST-Regression] draft scenario (viewPublished: false).",
        prompt = REGRESSION_PROMPT,
        hooks,
        libPath,
        inputPath,
        contextPath,
        outputPath,
        statePath,
        ephemeral = process.argv.includes("--ephemeral"),
        keep = process.argv.includes("--keep"),
        quiet = false
    } = options;

    if (!client) throw new TypeError("createDraftTestbed requires an AIDClient instance.");
    if (!title) throw new TypeError("createDraftTestbed requires a scenario title.");

    const resolvedHooks = {
        sharedLibrary: resolveHookContent(hooks?.sharedLibrary ?? libPath),
        onInput: resolveHookContent(hooks?.onInput ?? inputPath),
        onModelContext: resolveHookContent(hooks?.onModelContext ?? contextPath),
        onOutput: resolveHookContent(hooks?.onOutput ?? outputPath)
    };

    const resolvedStatePath = (!ephemeral && key) ? resolveStatePath(key, statePath) : null;
    const stateObj = resolvedStatePath ? loadSuiteState(resolvedStatePath) : {};

    if (!ephemeral && !keep && stateObj.lastAdvShortId) {
        try {
            await client.deleteAdventure(stateObj.lastAdvShortId);
            if (!quiet) console.log(`  Cleaned up previous regression adventure: ${stateObj.lastAdvShortId}`);
        } catch (_) {}
    }

    let hostId = (!ephemeral && stateObj.hostId) ? stateObj.hostId : "";
    if (hostId) {
        try {
            const existing = await client.getScenario(hostId, false);
            if (!existing || existing.deletedAt) hostId = "";
        } catch (_) {
            hostId = "";
        }
    }

    if (hostId) {
        await client.updateScenario({
            shortId: hostId,
            title,
            description,
            prompt,
            scriptsEnabled: true
        });
    } else {
        const scnRes = await client.createScenario({
            title,
            description,
            prompt,
            scriptsEnabled: true
        });
        hostId = scnRes.scenario.shortId;
    }

    await client.updateScenarioScripts(hostId, resolvedHooks);

    const play = await client.playAdventure(hostId, { viewPublished: false });
    const adv = play.adventure;

    if (resolvedStatePath) {
        saveSuiteState(resolvedStatePath, { hostId, lastAdvShortId: adv.shortId });
    }

    async function cleanup() {
        if (!ephemeral) return;
        if (adv?.shortId) {
            try { await client.deleteAdventure(adv.shortId); } catch (_) {}
        }
        if (hostId && typeof client.deleteScenario === "function") {
            try { await client.deleteScenario(hostId); } catch (_) {}
        }
    }

    return { hostId, adv, cleanup };
}

module.exports = {
    REGRESSION_PROMPT,
    sleep,
    resolveStatePath,
    loadSuiteState,
    saveSuiteState,
    resolveHookContent,
    getRepoBuildMeta,
    sendTurn,
    driveContinues,
    createDraftTestbed
};
