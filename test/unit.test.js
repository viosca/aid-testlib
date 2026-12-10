"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
    createSlotVM,
    runHookCascade,
    createAdventureSimulator
} = require("aid-testlib/unit");

// 1. createSlotVM: 1-arg and 5-arg addStoryCard, updateStoryCard, removeStoryCard, globalThis isolation
{
    const sharedCards = [];
    const vm1 = createSlotVM({ storyCards: sharedCards, state: { a: 1 } });
    const vm2 = createSlotVM({ storyCards: sharedCards, state: { b: 2 } });

    vm1.run("globalThis.secret = 42; addStoryCard('Balin');");
    vm2.run("addStoryCard('elena', 'A scout.', 'Person', 'Elena', 'Notes');");

    assert.strictEqual(vm2.sandbox.secret, undefined, "Slots must have isolated globalThis");
    assert.strictEqual(sharedCards.length, 2);
    assert.strictEqual(sharedCards[0].title, "Balin");
    assert.strictEqual(sharedCards[0].type, "class");
    assert.strictEqual(sharedCards[1].keys, "elena");
    assert.strictEqual(sharedCards[1].entry, "A scout.");

    vm1.run("updateStoryCard(0, { entry: 'Dwarf smith.' });");
    assert.strictEqual(sharedCards[0].entry, "Dwarf smith.");

    vm2.run("removeStoryCard(0);");
    assert.strictEqual(sharedCards.length, 1);
    assert.strictEqual(sharedCards[0].title, "Elena");
    console.log("  ✔ createSlotVM isolates globalThis and models Story Card APIs");
}

// 2. createSlotVM supports { file } and { code } script specs and log capture
{
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aid-unit-"));
    const scriptFile = path.join(tmpDir, "lib.js");
    fs.writeFileSync(scriptFile, "log('loaded from file'); globalThis.val = 99;", "utf8");

    const vm1 = createSlotVM();
    vm1.run({ file: scriptFile }, "lib.js");
    assert.strictEqual(vm1.sandbox.val, 99);
    assert.deepStrictEqual(vm1.logs, ["loaded from file"]);

    fs.rmSync(tmpDir, { recursive: true, force: true });
    console.log("  ✔ createSlotVM loads { file } specs and captures log()");
}

// 3. runHookCascade: threads text & stop across slots with fresh VM per slot
{
    const slots = [
        {
            name: "router",
            lib: "const tag = '[R]';",
            context: "({ text: text + ' ' + tag, stop: false })"
        },
        {
            name: "mod2",
            context: "({ text: text + (typeof tag === 'undefined' ? ' [ISOLATED]' : ' [LEAK]'), stop: true })"
        }
    ];
    const res = runHookCascade(slots, "context", "Base", false);
    assert.strictEqual(res.text, "Base [R] [ISOLATED]");
    assert.strictEqual(res.stop, true);
    assert.strictEqual(res.slotSnapshots.router.stop, false);
    assert.strictEqual(res.slotSnapshots.mod2.stop, true);
    console.log("  ✔ runHookCascade threads text/stop cleanly across isolated slots");
}

// 4. discardContextStateMutations protects state during context phase
{
    const state = { persistent: "keep" };
    const slots = [
        {
            name: "ctxWriter",
            context: "state.ephemeralCtx = true; state.persistent = 'mutated'; ({ text, stop })"
        }
    ];
    runHookCascade(slots, "context", "Base", false, { state, discardContextStateMutations: true });
    assert.strictEqual(state.ephemeralCtx, undefined);
    assert.strictEqual(state.persistent, "keep");
    console.log("  ✔ discardContextStateMutations prevents context-phase state leaks");
}

// 5. createAdventureSimulator: full input -> context -> model -> output turn & dynamic setSlots
{
    const sim = createAdventureSimulator({
        slots: [
            {
                name: "s1",
                input: "({ text: text.replace('foo', 'bar') })",
                context: "({ text: '[CTX1] ' + text, stop: false })",
                output: "({ text: text + ' [OUT1]' })"
            }
        ]
    });

    const t1 = sim.runTurn("Look at foo", {
        modelOutput: ({ ctxText }) => (ctxText.includes("[CTX1]") ? "You see bar." : "Missing ctx")
    });

    assert.strictEqual(t1.inputText, "Look at bar");
    assert(t1.contextText.startsWith("[CTX1] "));
    assert.strictEqual(t1.outputText, "You see bar. [OUT1]");
    assert.strictEqual(sim.history.length, 2);
    assert.strictEqual(sim.actionCount, 1);

    // Swap slots dynamically for turn 2
    sim.setSlots([
        {
            name: "s2",
            output: "({ text: text.toUpperCase() })"
        }
    ]);
    const t2 = sim.runTurn("/help", { modelOutput: "ok" });
    assert.strictEqual(sim.history[2].type, "story");
    assert.strictEqual(t2.outputText, "OK");
    console.log("  ✔ createAdventureSimulator runs multi-phase turns and supports dynamic setSlots");
}

console.log("\nAll aid-test/unit tests passed!");
