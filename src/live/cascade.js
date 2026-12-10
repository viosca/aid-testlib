"use strict";

const {
    REGRESSION_PROMPT,
    resolveStatePath,
    loadSuiteState,
    saveSuiteState,
    resolveHookContent
} = require("./runner");

function resolveSlotHooks(slot) {
    return {
        sharedLibrary: resolveHookContent(slot.hooks?.sharedLibrary ?? slot.libPath),
        onInput: resolveHookContent(slot.hooks?.onInput ?? slot.inputPath),
        onModelContext: resolveHookContent(slot.hooks?.onModelContext ?? slot.contextPath),
        onOutput: resolveHookContent(slot.hooks?.onOutput ?? slot.outputPath)
    };
}

async function ensureDraftScenario(client, { shortId, title, description, prompt, hooks }) {
    let resolvedId = shortId || "";
    if (resolvedId) {
        try {
            const existing = await client.getScenario(resolvedId, false);
            if (!existing || existing.deletedAt) resolvedId = "";
        } catch (_) {
            resolvedId = "";
        }
    }

    if (resolvedId) {
        await client.updateScenario({
            shortId: resolvedId,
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
        resolvedId = scnRes.scenario.shortId;
    }

    if (hooks) {
        await client.updateScenarioScripts(resolvedId, hooks);
    }

    return resolvedId;
}

/**
 * Provision a multi-script waterfall cascade scenario.
 *
 * Each entry in `slots` supports:
 *   - `{ type: "local", key?, title?, hooks?, libPath?, inputPath?, contextPath?, outputPath? }`
 *   - `{ type: "scenario", shortId }`
 */
async function createCascadeTestbed(client, options = {}) {
    const {
        key,
        title,
        description = "Automated multi-script cascade draft testbed (viewPublished: false).",
        prompt = REGRESSION_PROMPT,
        hostHooks,
        slots = [],
        statePath,
        ephemeral = process.argv.includes("--ephemeral"),
        keep = process.argv.includes("--keep"),
        quiet = false
    } = options;

    if (!client) throw new TypeError("createCascadeTestbed requires an AIDClient instance.");
    if (!title) throw new TypeError("createCascadeTestbed requires a scenario title.");
    if (!Array.isArray(slots) || slots.length === 0) {
        throw new TypeError("createCascadeTestbed requires a non-empty slots array.");
    }

    const resolvedStatePath = (!ephemeral && key) ? resolveStatePath(key, statePath) : null;
    const stateObj = resolvedStatePath ? loadSuiteState(resolvedStatePath) : {};
    const slotHostIds = { ...(stateObj.slotHostIds || {}) };

    if (!ephemeral && !keep && stateObj.lastAdvShortId) {
        try {
            await client.deleteAdventure(stateObj.lastAdvShortId);
            if (!quiet) console.log(`  Cleaned up previous cascade adventure: ${stateObj.lastAdvShortId}`);
        } catch (_) {}
    }

    const resolvedHostHooks = hostHooks
        ? resolveSlotHooks({ hooks: hostHooks })
        : { sharedLibrary: "", onInput: "", onModelContext: "", onOutput: "" };

    const hostId = await ensureDraftScenario(client, {
        shortId: !ephemeral ? stateObj.hostId : "",
        title,
        description,
        prompt,
        hooks: resolvedHostHooks
    });

    // Clear any previously attached scripts when reusing a host scenario so waterfall order is deterministic.
    // Never detach the host scenario's own built-in script (builtIn: true / shortId === hostId).
    if (typeof client.getScenarioScripts === "function" && typeof client.detachScenarioScript === "function") {
        const existingScripts = await client.getScenarioScripts(hostId);
        for (const s of existingScripts) {
            if (!s.builtIn && s.shortId !== hostId) {
                await client.detachScenarioScript(hostId, s.shortId);
            }
        }
    }

    const localScenarioIds = [];
    const attachedSlots = [];

    for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const slotType = slot.type || (slot.shortId ? "scenario" : "local");

        let scriptShortId;
        if (slotType === "scenario") {
            if (!slot.shortId) {
                throw new TypeError(`Cascade slot ${i} with type "scenario" requires shortId.`);
            }
            scriptShortId = slot.shortId;
        } else if (slotType === "local") {
            const slotKey = slot.key || `slot_${i}`;
            const slotTitle = slot.title || `${title} [${slotKey}]`;
            const hooks = resolveSlotHooks(slot);
            scriptShortId = await ensureDraftScenario(client, {
                shortId: !ephemeral ? slotHostIds[slotKey] : "",
                title: slotTitle,
                description: `Draft cascade slot (${slotKey}) for ${title}`,
                prompt: slot.prompt || prompt,
                hooks
            });
            slotHostIds[slotKey] = scriptShortId;
            localScenarioIds.push(scriptShortId);
        } else {
            throw new TypeError(`Unsupported cascade slot type "${slotType}" at index ${i}.`);
        }

        await client.attachScenarioScript(hostId, scriptShortId);
        attachedSlots.push({ index: i, type: slotType, shortId: scriptShortId, key: slot.key || null });
    }

    const play = await client.playAdventure(hostId, { viewPublished: false });
    const adv = play.adventure;

    if (typeof client.getAdventureScripts === "function" && typeof client.setAdventureScriptEnabled === "function") {
        const advScripts = await client.getAdventureScripts(adv.shortId);
        for (const s of advScripts) {
            if (!s.enabled) {
                await client.setAdventureScriptEnabled(adv.shortId, s.shortId, true);
            }
        }
    }

    if (resolvedStatePath) {
        saveSuiteState(resolvedStatePath, {
            hostId,
            lastAdvShortId: adv.shortId,
            slotHostIds
        });
    }

    async function cleanup() {
        if (!ephemeral) return;
        if (adv?.shortId) {
            try { await client.deleteAdventure(adv.shortId); } catch (_) {}
        }
        if (typeof client.deleteScenario === "function") {
            for (const sid of localScenarioIds) {
                try { await client.deleteScenario(sid); } catch (_) {}
            }
            if (hostId) {
                try { await client.deleteScenario(hostId); } catch (_) {}
            }
        }
    }

    return { hostId, adv, slots: attachedSlots, cleanup };
}

module.exports = {
    createCascadeTestbed
};
