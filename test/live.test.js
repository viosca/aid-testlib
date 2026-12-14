"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
    sendTurn,
    driveContinues,
    createDraftTestbed,
    createCascadeTestbed,
    createTestRecorder,
    resolveStatePath,
    sendAndExpect,
    findCard,
    assertCard,
    assertNoLeak,
    runSuite,
    loadEnvFallbacks,
    syncAidConnectorConfig
} = require("aid-testlib/live");

function makeMockClient(overrides = {}) {
    let scenarioSeq = 0;
    const calls = {
        createScenario: [],
        updateScenario: [],
        updateScenarioScripts: [],
        attachScenarioScript: [],
        detachScenarioScript: [],
        setAdventureScriptEnabled: [],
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
            scenarioSeq++;
            calls.createScenario.push(input);
            return { scenario: { shortId: `scn_mock_${scenarioSeq}` } };
        },
        async updateScenario(input) {
            calls.updateScenario.push(input);
            return { scenario: { shortId: input.shortId } };
        },
        async updateScenarioScripts(shortId, scripts) {
            calls.updateScenarioScripts.push({ shortId, scripts });
        },
        async getScenarioScripts() { return []; },
        async attachScenarioScript(scenarioShortId, scriptShortId) {
            calls.attachScenarioScript.push({ scenarioShortId, scriptShortId });
        },
        async detachScenarioScript(scenarioShortId, scriptShortId) {
            calls.detachScenarioScript.push({ scenarioShortId, scriptShortId });
        },
        async getAdventureScripts() { return []; },
        async setAdventureScriptEnabled(adventureShortId, scriptShortId, enabled) {
            calls.setAdventureScriptEnabled.push({ adventureShortId, scriptShortId, enabled });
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

    // 8. Assertion helpers: sendAndExpect, findCard, assertCard, assertNoLeak
    {
        const client = makeMockClient({
            async getAdventure() {
                return { actionWindow: [{ type: "story", text: "You enter the tavern." }] };
            },
            async getStoryCards() {
                return [{ title: "Balin", type: "Person", value: "Dwarf smith." }];
            }
        });
        const { text } = await sendAndExpect(
            client,
            { id: "a1", shortId: "s1" },
            "enter",
            /tavern/i,
            { maxPolls: 1, pollIntervalMs: 1, quiet: true }
        );
        assert.strictEqual(text, "You enter the tavern.");
        assertNoLeak(text, [/ENTITY_BEGIN/, ">>>"]);
        assert.throws(() => assertNoLeak("leaked >>> here", [/>>>/]), /leaked/i);

        const found = await findCard(client, "s1", "balin");
        assert.strictEqual(found.title, "Balin");
        await assertCard(client, "s1", /^Balin$/);
        await assert.rejects(() => assertCard(client, "s1", "Missing"), /Expected Story Card/);
        console.log("  ✔ assertion helpers (sendAndExpect, findCard, assertCard, assertNoLeak) work");
    }

    // 9. createCascadeTestbed: mixed local + scenario slots, order, and ephemeral cleanup
    {
        const client = makeMockClient({
            async getAdventureScripts() {
                return [{ shortId: "scn_mock_2", enabled: false }];
            }
        });
        const cascade = await createCascadeTestbed(client, {
            key: "triad",
            title: "[TEST] Triad",
            ephemeral: true,
            quiet: true,
            slots: [
                { type: "scenario", shortId: "pinned_router_id" },
                { type: "local", key: "mut", hooks: { sharedLibrary: { code: "// MUT" } } },
                { type: "scenario", shortId: "pinned_ie_id" }
            ]
        });

        assert.strictEqual(cascade.hostId, "scn_mock_1");
        assert.deepStrictEqual(
            client.calls.attachScenarioScript.map(c => c.scriptShortId),
            ["pinned_router_id", "scn_mock_2", "pinned_ie_id"]
        );
        assert.deepStrictEqual(client.calls.playAdventure[0], {
            shortId: "scn_mock_1",
            opts: { viewPublished: false }
        });
        assert.deepStrictEqual(client.calls.setAdventureScriptEnabled, [
            { adventureShortId: "adv_mock_1", scriptShortId: "scn_mock_2", enabled: true }
        ]);

        await cascade.cleanup();
        assert.deepStrictEqual(client.calls.deleteAdventure, ["adv_mock_1"]);
        // Only local slot scenario + host scenario deleted; pinned external scenarios untouched
        assert.deepStrictEqual(client.calls.deleteScenario, ["scn_mock_2", "scn_mock_1"]);
        console.log("  ✔ createCascadeTestbed handles mixed slots, order, and safe ephemeral cleanup");
    }

    // 10. createCascadeTestbed reuses persistent state and detaches stale scripts
    {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aid-cascade-"));
        const statePath = path.join(tmpDir, ".testbed-state.cas.json");
        fs.writeFileSync(statePath, JSON.stringify({
            hostId: "existing_host",
            lastAdvShortId: "old_adv",
            slotHostIds: { mut: "existing_mut" }
        }));
        const client = makeMockClient({
            async getScenario(id) { return { shortId: id }; },
            async getScenarioScripts() {
                return [
                    { shortId: "existing_host", builtIn: true },
                    { shortId: "stale_script", builtIn: false }
                ];
            }
        });

        await createCascadeTestbed(client, {
            key: "cas",
            title: "[TEST] Persist Cascade",
            statePath,
            ephemeral: false,
            quiet: true,
            slots: [{ type: "local", key: "mut", hooks: { sharedLibrary: { code: "// v2" } } }]
        });

        assert.deepStrictEqual(client.calls.deleteAdventure, ["old_adv"]);
        assert.deepStrictEqual(client.calls.detachScenarioScript, [
            { scenarioShortId: "existing_host", scriptShortId: "stale_script" }
        ]);
        assert.deepStrictEqual(client.calls.attachScenarioScript, [
            { scenarioShortId: "existing_host", scriptShortId: "existing_mut" }
        ]);
        fs.rmSync(tmpDir, { recursive: true, force: true });
        console.log("  ✔ createCascadeTestbed reuses host/slot scenarios and detaches stale scripts");
    }

    // 11. runSuite records passing & failing steps and writes Test Results card
    {
        const client = makeMockClient();
        await runSuite("Pass Suite", {
            client,
            testbed: { key: "pass", title: "[TEST] Pass", ephemeral: true, quiet: true }
        }, async ({ step }) => {
            await step("step A", async () => "ok");
        });
        assert(client.calls.createStoryCard[0].description.includes("Status: PASS"));
        assert(client.calls.createStoryCard[0].description.includes("✔ step A"));
        assert.deepStrictEqual(client.calls.deleteScenario, ["scn_mock_1"]);

        const failClient = makeMockClient();
        await assert.rejects(() => runSuite("Fail Suite", {
            client: failClient,
            testbed: { key: "fail", title: "[TEST] Fail", ephemeral: true, quiet: true }
        }, async ({ step }) => {
            await step("step B", async () => {
                throw new Error("assertion failed");
            });
        }), /assertion failed/);
        assert(failClient.calls.createStoryCard[0].description.includes("Status: FAIL"));
        assert(failClient.calls.createStoryCard[0].description.includes("✖ step B: assertion failed"));
        console.log("  ✔ runSuite records step pass/fail, writes results card, and cleans up");
    }

    // 12. loadEnvFallbacks respects priority: existing env > cwd/.env > AID_ENV_FILE > ~/.aid.env
    {
        const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "aid-env-"));
        const cwdDir = path.join(tmpRoot, "cwd");
        const homeDir = path.join(tmpRoot, "home");
        fs.mkdirSync(cwdDir);
        fs.mkdirSync(homeDir);
        const explicitFile = path.join(tmpRoot, "custom.env");

        fs.writeFileSync(path.join(cwdDir, ".env"), "AID_EMAIL='cwd@example.com'\nSHARED=from_cwd\n");
        fs.writeFileSync(explicitFile, "SHARED=from_explicit\nEXPLICIT_ONLY=yes\n");
        fs.writeFileSync(path.join(homeDir, ".aid.env"), "AID_EMAIL=home@example.com\nAID_PASSWORD=\"homepass\"\nEXPLICIT_ONLY=no\nHOME_DOT_ENV=aid_env\n");
        fs.writeFileSync(path.join(homeDir, ".env"), "HOME_DOT_ENV=dot_env\nFALLBACK_ONLY=ok\n");

        const envObj = { AID_ACCESS_TOKEN: "preexisting", AID_ENV_FILE: explicitFile };
        loadEnvFallbacks([], { cwd: cwdDir, homeDir, env: envObj });

        assert.strictEqual(envObj.AID_ACCESS_TOKEN, "preexisting");
        assert.strictEqual(envObj.AID_EMAIL, "cwd@example.com");
        assert.strictEqual(envObj.SHARED, "from_cwd");
        assert.strictEqual(envObj.EXPLICIT_ONLY, "yes");
        assert.strictEqual(envObj.AID_PASSWORD, "homepass");
        assert.strictEqual(envObj.HOME_DOT_ENV, "aid_env");
        assert.strictEqual(envObj.FALLBACK_ONLY, "ok");

        const mockConfig = { email: "", password: "", accessToken: "" };
        syncAidConnectorConfig(mockConfig, envObj);
        assert.strictEqual(mockConfig.email, "cwd@example.com");
        assert.strictEqual(mockConfig.password, "homepass");
        assert.strictEqual(mockConfig.accessToken, "preexisting");

        fs.rmSync(tmpRoot, { recursive: true, force: true });
        console.log("  ✔ loadEnvFallbacks & syncAidConnectorConfig respect priority order");
    }

    // 11. createTestRecorder.writeMarkdownReport writes formatted TEST_RESULTS.md
    {
        const { createTestRecorder } = require("../src/live");
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aid-report-"));
        const reportFile = path.join(tmpDir, "TEST_RESULTS.md");
        const rec = createTestRecorder("Inner-Entity (IE)", {
            pkgVersion: "3.2.0",
            branch: "main",
            gitHash: "014302e"
        });
        rec.pass("/ie -v");
        rec.pass("/ie --scene on");
        const written = rec.writeMarkdownReport(reportFile, true, {
            hostId: "TjmtlNhiq34d",
            advShortId: "UxTxRyYUWb_v",
            unitSuites: ["✔ test_lifecycle.js (100%)"]
        });
        assert.strictEqual(written, reportFile);
        const md = fs.readFileSync(reportFile, "utf8");
        assert(md.includes("# Inner-Entity (IE) — Test Results"));
        assert(md.includes("**Status:** PASS"));
        assert(md.includes("✔ /ie --scene on"));
        assert(md.includes("✔ test_lifecycle.js (100%)"));
        fs.rmSync(tmpDir, { recursive: true, force: true });
        console.log("  ✔ createTestRecorder.writeMarkdownReport generates clean TEST_RESULTS.md");
    }

    console.log("\nAll aid-test/live tests passed!");
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
