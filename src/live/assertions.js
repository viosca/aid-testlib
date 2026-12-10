"use strict";

const assert = require("assert");
const { sendTurn } = require("./runner");

function getLastActionText(adventure) {
    return (adventure?.actionWindow || []).slice(-1)[0]?.text || "";
}

function getRecentActionText(adventure, count = 2) {
    return (adventure?.actionWindow || []).slice(-count).map(a => a.text || "").join("\n");
}

function matchesPattern(text, expected) {
    if (typeof expected === "function") return Boolean(expected(text));
    if (expected instanceof RegExp) return expected.test(text);
    if (typeof expected === "string") return text.includes(expected);
    throw new TypeError("expected must be a string, RegExp, or predicate function.");
}

async function sendAndExpect(client, adv, text, expected, opts = {}) {
    const { type = "do", window = 1, message, ...turnOpts } = opts;
    const res = await sendTurn(client, adv.id, adv.shortId, text, type, turnOpts);
    const actualText = window <= 1 ? getLastActionText(res) : getRecentActionText(res, window);

    const ok = typeof expected === "function"
        ? Boolean(expected(actualText, res))
        : matchesPattern(actualText, expected);

    assert(ok, message || `Expected turn [${type}] "${text}" output to match ${expected}, got: ${actualText}`);
    return { adventure: res, text: actualText };
}

async function findCard(client, advShortId, matcher) {
    const cards = await client.getStoryCards(advShortId);
    return cards.find(card => {
        if (typeof matcher === "function") return Boolean(matcher(card));
        const title = (card.title || "").trim();
        if (matcher instanceof RegExp) return matcher.test(title);
        if (typeof matcher === "string") return title.toLowerCase() === matcher.trim().toLowerCase();
        return false;
    }) || null;
}

async function assertCard(client, advShortId, matcher, message) {
    const card = await findCard(client, advShortId, matcher);
    assert(card, message || `Expected Story Card matching ${matcher} on adventure ${advShortId}`);
    return card;
}

function assertNoLeak(text, patterns, message) {
    const list = Array.isArray(patterns) ? patterns : [patterns];
    for (const pat of list) {
        if (matchesPattern(text, pat)) {
            assert.fail(message || `Unexpected leaked marker (${pat}) in output: ${text}`);
        }
    }
}

module.exports = {
    getLastActionText,
    getRecentActionText,
    sendAndExpect,
    findCard,
    assertCard,
    assertNoLeak
};
