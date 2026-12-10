"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

function parseEnvFile(filePath) {
    const content = fs.readFileSync(filePath, "utf8");
    const parsed = {};
    for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx === -1) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        if (key) parsed[key] = val;
    }
    return parsed;
}

/**
 * Populate unset process.env keys from candidate .env files in priority order:
 *   1. Already-set process.env variables (never overwritten)
 *   2. <cwd>/.env (repo-local credentials win)
 *   3. process.env.AID_ENV_FILE (explicit override path)
 *   4. ~/.aid.env (shared user-level AI Dungeon credentials)
 *   5. ~/.env (fallback user-level .env)
 */
function loadEnvFallbacks(extraPaths = [], opts = {}) {
    const cwd = opts.cwd || process.cwd();
    const homeDir = opts.homeDir || os.homedir();
    const envTarget = opts.env || process.env;

    const candidates = [
        path.join(cwd, ".env"),
        ...(envTarget.AID_ENV_FILE ? [path.resolve(envTarget.AID_ENV_FILE)] : []),
        path.join(homeDir, ".aid.env"),
        path.join(homeDir, ".env"),
        ...extraPaths.filter(Boolean).map(p => path.resolve(p))
    ];

    const loadedFiles = [];
    for (const candidate of candidates) {
        if (!fs.existsSync(candidate)) continue;
        try {
            const entries = parseEnvFile(candidate);
            for (const [k, v] of Object.entries(entries)) {
                if (!(k in envTarget)) {
                    envTarget[k] = v;
                }
            }
            loadedFiles.push(candidate);
        } catch (err) {
            console.warn(`[aid-testlib/live] Warning: Failed to read env file ${candidate}: ${err.message}`);
        }
    }
    return loadedFiles;
}

function syncAidConnectorConfig(connectorConfig, envSource = process.env) {
    if (!connectorConfig || typeof connectorConfig !== "object") return;
    if (!connectorConfig.graphqlEndpoint && envSource.AID_GRAPHQL_ENDPOINT) {
        connectorConfig.graphqlEndpoint = envSource.AID_GRAPHQL_ENDPOINT;
    }
    if (!connectorConfig.accessToken && (envSource.AID_ACCESS_TOKEN || envSource.AID_TOKEN)) {
        connectorConfig.accessToken = envSource.AID_ACCESS_TOKEN || envSource.AID_TOKEN;
    }
    if (!connectorConfig.email && envSource.AID_EMAIL) {
        connectorConfig.email = envSource.AID_EMAIL;
    }
    if (!connectorConfig.password && envSource.AID_PASSWORD) {
        connectorConfig.password = envSource.AID_PASSWORD;
    }
}

module.exports = {
    parseEnvFile,
    loadEnvFallbacks,
    syncAidConnectorConfig
};
