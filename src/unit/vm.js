"use strict";

const fs = require("fs");
const vm = require("vm");
const crypto = require("crypto");

const SCRIPT_CACHE = new Map();

function resolveCodeSpec(spec) {
    if (!spec) return "";
    if (typeof spec === "string") return spec;
    if (typeof spec === "object") {
        if (typeof spec.code === "string") return spec.code;
        if (typeof spec.file === "string") return fs.readFileSync(spec.file, "utf8");
    }
    throw new TypeError("Script spec must be a code string, { code }, { file }, or omitted.");
}

function getCompiledScript(code, filename) {
    const hash = crypto.createHash("sha1").update(filename).update("\0").update(code).digest("hex");
    let compiled = SCRIPT_CACHE.get(hash);
    if (!compiled) {
        compiled = new vm.Script(code, { filename });
        SCRIPT_CACHE.set(hash, compiled);
    }
    return compiled;
}

function createStoryCardHelpers(storyCards, nextIdFn) {
    return {
        addStoryCard(...args) {
            const id = String(nextIdFn());
            const card = (args.length === 1)
                ? { id, title: args[0] || "", entry: "", type: "class", keys: "", description: "" }
                : {
                    id,
                    keys: args[0] || "",
                    entry: args[1] || "",
                    type: args[2] || "",
                    title: args[3] || "",
                    description: args[4] || ""
                };
            storyCards.push(card);
            return card;
        },
        removeStoryCard(index) {
            if (index >= 0 && index < storyCards.length) {
                storyCards.splice(index, 1);
            }
        },
        updateStoryCard(index, patch) {
            if (index >= 0 && index < storyCards.length && patch && typeof patch === "object") {
                Object.assign(storyCards[index], patch);
            }
        }
    };
}

/**
 * Create an isolated QuickJS-like Node VM sandbox for a single AI Dungeon script slot.
 */
function createSlotVM(options = {}) {
    const storyCards = options.storyCards || [];
    const history = options.history || [];
    const state = options.state || {};
    const logs = options.logs || [];
    const info = options.info || {
        actionCount: 1,
        characters: [],
        maxChars: 12000,
        useCacheEfficient: false
    };

    let idSeq = storyCards.length;
    const cardHelpers = createStoryCardHelpers(storyCards, () => ++idSeq);

    const sandbox = {
        Math, String, Array, Object, Number, RegExp, Set, Map, JSON,
        parseInt, parseFloat, isNaN, isFinite, Date, Error, TypeError, RangeError,
        console: options.console || { log: () => {}, warn: () => {}, error: console.error },
        log: options.log || (msg => logs.push(String(msg))),
        text: options.text !== undefined ? options.text : "",
        stop: Boolean(options.stop),
        history,
        storyCards,
        info,
        state,
        ...cardHelpers,
        ...(options.globals || {})
    };
    sandbox.globalThis = sandbox;

    const ctx = vm.createContext(sandbox);

    function run(codeOrSpec, filename = "slot-script.js") {
        const code = resolveCodeSpec(codeOrSpec);
        if (!code) return undefined;
        return getCompiledScript(code, filename).runInContext(ctx);
    }

    return { sandbox, ctx, logs, run };
}

/**
 * Run a single hook phase sequentially across an ordered list of script slots,
 * giving every slot/hook invocation a fresh isolated VM globalThis (matching AI Dungeon).
 */
function runHookCascade(slots, phase, initialText, initialStop = false, shared = {}) {
    let text = initialText;
    let stop = Boolean(initialStop);
    const slotSnapshots = {};
    const stateObj = shared.state || {};
    const storyCards = shared.storyCards || [];
    const history = shared.history || [];
    const info = shared.info || {
        actionCount: 1,
        characters: [],
        maxChars: 12000,
        useCacheEfficient: false
    };
    const logs = shared.logs || [];

    for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const slotName = slot.name || `slot_${i}`;
        const phaseState = shared.discardContextStateMutations && phase === "context"
            ? JSON.parse(JSON.stringify(stateObj))
            : stateObj;

        const { sandbox, run } = createSlotVM({
            storyCards,
            history,
            info,
            state: phaseState,
            logs,
            text,
            stop,
            log: msg => logs.push(`[${slotName}:${phase}] ${String(msg)}`),
            console: shared.console,
            globals: slot.globals
        });

        const libCode = resolveCodeSpec(slot.lib ?? slot.sharedLibrary);
        if (libCode) {
            run(libCode, `${slotName}/library.js`);
        }

        const hookCode = resolveCodeSpec(slot[phase]);
        const ret = hookCode ? run(hookCode, `${slotName}/${phase}.js`) : undefined;

        text = (ret && typeof ret.text === "string") ? ret.text : sandbox.text;
        stop = (ret && typeof ret.stop === "boolean") ? ret.stop : Boolean(sandbox.stop);
        slotSnapshots[slotName] = { text, stop };
    }

    return { text, stop, slotSnapshots };
}

/**
 * Create a multi-turn AI Dungeon adventure simulator supporting multi-script cascades.
 */
function createAdventureSimulator(options = {}) {
    const sim = {
        useCacheEfficient: Boolean(options.useCacheEfficient),
        maxChars: options.maxChars || 12000,
        discardContextStateMutations: Boolean(options.discardContextStateMutations),
        storyCards: options.storyCards ? [...options.storyCards] : [],
        history: options.history ? [...options.history] : [],
        state: options.state ? { ...options.state } : {},
        actionCount: options.actionCount || 0,
        logs: [],
        slots: options.slots ? [...options.slots] : [],

        setSlots(nextSlots) {
            this.slots = [...nextSlots];
        },

        runPhase(phase, text, stop = false) {
            return runHookCascade(this.slots, phase, text, stop, {
                storyCards: this.storyCards,
                history: this.history,
                state: this.state,
                logs: this.logs,
                discardContextStateMutations: this.discardContextStateMutations,
                info: {
                    actionCount: this.actionCount,
                    characters: [],
                    maxChars: this.maxChars,
                    useCacheEfficient: this.useCacheEfficient
                }
            });
        },

        runTurn(userInput, opts = {}) {
            this.actionCount += 1;

            const inRes = this.runPhase("input", userInput, false);
            const inputText = inRes.text;

            const isSlash = /^\s*(?:>\s*(?:You\s+(?:say,?\s*["“]?)?)?)?\//i.test(userInput);
            if (inputText && !opts.skipHistoryPush) {
                this.history.push({
                    type: opts.actionType || (isSlash ? "story" : "do"),
                    text: inputText,
                    rawText: inputText
                });
            }

            const baseContext = opts.baseContext || (
                "World Lore:\n\nRecent Story:\n" +
                this.history.slice(-6).map(h => h.text).join("\n") +
                "\n\n[Continue the story.]"
            );

            const ctxRes = this.runPhase("context", baseContext, false);

            let rawModelOutput = "";
            if (typeof opts.modelOutput === "function") {
                rawModelOutput = opts.modelOutput({
                    ctxText: ctxRes.text,
                    stop: ctxRes.stop,
                    storyCards: this.storyCards,
                    state: this.state
                });
            } else if (typeof opts.modelOutput === "string") {
                rawModelOutput = opts.modelOutput;
            }

            const outRes = this.runPhase("output", rawModelOutput, false);
            const outputText = outRes.text;

            if (outputText && !opts.skipOutputHistoryPush) {
                this.history.push({
                    type: "continue",
                    text: outputText,
                    rawText: outputText
                });
            }

            return {
                inputText,
                contextText: ctxRes.text,
                stop: ctxRes.stop,
                slotContextSnapshots: ctxRes.slotSnapshots,
                rawModelOutput,
                outputText
            };
        }
    };

    return sim;
}

module.exports = {
    resolveCodeSpec,
    createSlotVM,
    runHookCascade,
    createAdventureSimulator
};
