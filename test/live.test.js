"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
    sendTurn,
    driveContinues,
    createDraftTestbed,
    createTestRecorder,
    resolveStatePath
} = require("aid-test/live");

function makeMockClient(overrides = {}) {
    const calls = {
        createScenario: [],
        updateScenario: [],
        updateScenarioScripts: [],
        playAdventure: [],
        deleteAdventure: [],
        deleteScenario: [],
        actionRequest: [],
        createStoryCard: [],
        updateStoryCard: []
    };
    return {
        calls,
        async getScenario() { return null; },
        async createScenario(input) {
            calls.createScenario.push(input);
            return { scenario: { shortId: "scn_mock_1" } };
        },
        async updateScenario(input) {
            calls.updateScenario.push(input);
            return { scenario: { shortId: input.shortId } };
        },
        async updateScenarioScripts(shortId, scripts) {
            calls.updateScenarioScripts.push({ shortId, scripts });
        },
        async playAdventure(shortId, opts) {
            calls.playAdventure.push({ shortId, opts });
            return { adventure: { id: "adv_id_1", shortId: "adv_mock_1" } };
        },
        async deleteAdventure(shortId) {
            calls.deleteAdventure.push(shortId);
        },
        async deleteScenario(shortId) {
            calls.deleteScenario.push(shortId);
        },
        async actionRequest(input) {
            calls.actionRequest.push(input);
        },
        async checkActionRequest() {
            return { isProcessing: false, processingState: "done" };
        },
        async getAdventure() {
            return { actionWindow: [{ type: "story", text: "Hello world." }] };
        },
        async getStoryCards() {
            return [];
        },
        async createStoryCard(input) {
            calls.createStoryCard.push(input);
        },
        async updateStoryCard(shortId, existing, patch) {
            calls.updateStoryCard.push({ shortId, existing, patch });
        },
        ...overrides
    };
}

async function run() {
    // 1. sendTurn throws on timeout
    {
        const client = makeMockClient({
            async checkActionRequest() {
                return { isProcessing: true, processingState: "request_received" };
            }
        });
        await assert.rejects(
            () => sendTurn(client, "a1", "s1", "look", "do", { maxPolls: 2, pollIntervalMs: 1, quiet: true }),
            /timed out/i
        );
        console.log("  ✔ sendTurn throws explicit timeout error");
    }

    // 2. sendTurn throws on failed processingState
    {
        const client = makeMockClient({
            async checkActionRequest() {
                return { isProcessing: false, processingState: "failed" };
            }
        });
        await assert.rejects(
            () => sendTurn(client, "a1", "s1", "look", "do", { maxPolls: 2, pollIntervalMs: 1, quiet: true }),
            /failed/i
        );
        console.log("  ✔ sendTurn throws on failed processingState");
    }

    // 3. driveContinues stops when continue prompt clears
    {
        let turn = 0;
        const client = makeMockClient({
            async checkActionRequest() {
                return { isProcessing: false, processingState: "done" };
            },
            async getAdventure() {
                turn++;
                return {
                    actionWindow: [{
                        type: "story",
                        text: turn === 1 ? 'Generating... please select "continue"' : "Finished prose."
                    }]
                };
            }
        });
        const res = await driveContinues(client, "a1", "s1", 5, { maxPolls: 1, pollIntervalMs: 1, quiet: true });
        assert.strictEqual(turn, 2);
        assert.strictEqual(res.actionWindow[0].text, "Finished prose.");
        console.log("  ✔ driveContinues stops once generation completes");
    }

    // 4. createDraftTestbed: optional hooks, per-key state path, viewPublished: false
    {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aid-test-"));
        const statePath = path.join(tmpDir, ".testbed-state.demo.json");
        const client = makeMockClient();

        const bed = await createDraftTestbed(client, {
            key: "demo",
            title: "[TEST] Demo",
            hooks: { onInput: { code: "const modifier = t => ({ text: t });" } },
            statePath,
            ephemeral: false,
            quiet: true
        });

        assert.strictEqual(bed.hostId, "scn_mock_1");
        assert.deepStrictEqual(client.calls.playAdventure[0], {
            shortId: "scn_mock_1",
            opts: { viewPublished: false }
        });
        assert.deepStrictEqual(client.calls.updateScenarioScripts[0].scripts, {
            sharedLibrary: "",
            onInput: "const modifier = t => ({ text: t });",
            onModelContext: "",
            onOutput: ""
        });
        const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
        assert.deepStrictEqual(saved, { hostId: "scn_mock_1", lastAdvShortId: "adv_mock_1" });
        fs.rmSync(tmpDir, { recursive: true, force: true });
        console.log("  ✔ createDraftTestbed enforces viewPublished:false, optional hooks, and per-key state");
    }

    // 5. createDraftTestbed ephemeral cleanup deletes adventure and scenario
    {
        const client = makeMockClient();
        const bed = await createDraftTestbed(client, {
            key: "eph",
            title: "[TEST] Ephemeral",
            ephemeral: true,
            quiet: true
        });
        await bed.cleanup();
        assert.deepStrictEqual(client.calls.deleteAdventure, ["adv_mock_1"]);
        assert.deepStrictEqual(client.calls.deleteScenario, ["scn_mock_1"]);
        console.log("  ✔ createDraftTestbed ephemeral cleanup deletes adventure & scenario");
    }

    // 6. resolveStatePath defaults to process.cwd()
    {
        const p = resolveStatePath("my/suite");
        assert.strictEqual(p, path.join(process.cwd(), ".testbed-state.my_suite.json"));
        console.log("  ✔ resolveStatePath isolates per-key state in process.cwd()");
    }

    // 7. createTestRecorder writes Test Results Story Card
    {
        const client = makeMockClient();
        const rec = createTestRecorder("Demo Suite", { pkgVersion: "1.0.0", branch: "main", gitHash: "abc1234" });
        rec.pass("step 1");
        rec.fail("step 2", new Error("boom\ndetail"));
        await rec.writeResultsCard(client, "adv_mock_1", false);
        assert.strictEqual(client.calls.createStoryCard.length, 1);
        const card = client.calls.createStoryCard[0];
        assert.strictEqual(card.title, "Test Results");
        assert(card.description.includes("Status: FAIL"));
        assert(card.description.includes("✔ step 1"));
        assert(card.description.includes("✖ step 2: boom"));
        console.log("  ✔ createTestRecorder writes formatted Test Results Story Card");
    }

    console.log("\nAll aid-test/live tests passed!");
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
