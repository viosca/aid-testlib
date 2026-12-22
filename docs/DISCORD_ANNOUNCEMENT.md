# Discord Release Announcement — `aid-testlib`

## Title
```text
aid-testlib — Offline Multi-VM & Live Draft Regression Testing for AI Dungeon Scripts
```

## Body (< 2,000 chars)
```markdown
🧪 **aid-testlib — Automated Testing for AI Dungeon Scripts (MIT)**

Stop copy-pasting code into AI Dungeon's web editor or burning public publishes just to test a change. **aid-testlib** gives script creators both a fast local `vm` harness and an automated **live draft** runner against AI Dungeon's real QuickJS + LLM backend.

**What's Included:**
• **Offline `vm` Harness (`aid-testlib/unit`):** Simulates isolated QuickJS script slots (`onInput` → `onModelContext` → `onOutput`), `storyCards`, `state`, `history`, and `Optimized Context` (`useCacheEfficient`) locally in milliseconds.
• **Live Draft Regression (`aid-testlib/live`):** Pushes your built scripts to an unpublished `[TEST-Regression]` draft scenario (`viewPublished: false`), runs turns with `sendTurn` / `sendAndExpect`, checks `assertCard` / `assertNoLeak`, and cleans up old test adventures automatically.
• **Multi-Slot Waterfalls & 3rd-Party Interop:** Test 1-slot, 3-slot, or 4-slot stacks and attach published scripts in `cascade` suites.
• **Auto Reporting:** Writes `TEST_RESULTS.md` locally and a `'Test Results'` Story Card inside the test adventure.

**Install:**
`npm i -D aid-testlib aid-connector`

🔗 **GitHub:** <https://github.com/viosca/aid-testlib>
```

---

## Follow-Up Reply (Quickstart & Real AID Quirks Caught)
```markdown
**Quickstart (`test/live/run.js`):**
```js
const { runSuite, sendAndExpect, assertCard, REGRESSION_PROMPT } = require("aid-testlib/live");

runSuite("My Script", {
  testbed: {
    key: "my-script",
    title: "[TEST-Regression] My Script",
    prompt: REGRESSION_PROMPT,
    hooks: {
      sharedLibrary: "src/library.js",
      onInput: "src/input.js",
      onModelContext: "src/context.js",
      onOutput: "src/output.js"
    }
  }
}, async ({ client, adv, step }) => {
  await step("Version command", async () => {
    await sendAndExpect(client, adv, "/mycmd -v", /v1\.0\.0/);
    await assertCard(client, adv.shortId, /^My Config \[ON\]$/);
  });
});
```
*(Catches real AID quirks local mocks miss: unbound `stop` in `onModelContext`, Do-mode `-i` → `-you` rewrites, Optimized Context 1-turn StoryCard snapshot lag, and `state.message` truncation.)*
```
