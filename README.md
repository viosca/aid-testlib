# 🧪 AID-Testlib

![AID-Testlib Hero Banner](assets/hero-banner.jpg)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![npm version](https://img.shields.io/npm/v/aid-testlib.svg)](https://www.npmjs.com/package/aid-testlib)

Reusable unit (`aid-testlib/unit`) and live (`aid-testlib/live`) test harness for AI Dungeon scripts and scenarios.

## Installation

```bash
npm install -D aid-testlib
# Add aid-connector if using aid-testlib/live:
npm install -D aid-connector
```

## Entry Points

- **`aid-testlib/live`**: Draft-mode (`viewPublished: false`) live testbed lifecycle (`createDraftTestbed`, `createCascadeTestbed`, `runSuite`), turn/continue drivers (`sendTurn`, `driveContinues`), assertions (`sendAndExpect`, `findCard`, `assertCard`, `assertNoLeak`), and `Test Results` Story Card recording (`createTestRecorder`). Requires `aid-connector` as an optional peer dependency.
- **`aid-testlib/unit`**: Zero-network Node `vm` sandbox simulator (`createSlotVM`, `runHookCascade`, `createAdventureSimulator`) for offline AI Dungeon script unit tests.

## Credentials Lookup (`aid-testlib/live`)

`aid-testlib/live` resolves AI Dungeon credentials without overwriting already-set environment variables in this order:
1. Existing `process.env` variables
2. `./.env` in the current working directory
3. `$AID_ENV_FILE` (if set)
4. `~/.aid.env`
5. `~/.env`

## License

MIT © Randy Viosca ([@Random_Variable](https://github.com/viosca))
