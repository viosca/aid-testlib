# aid-test

Reusable unit (`aid-test/unit`) and live (`aid-test/live`) test harness for AI Dungeon scripts and scenarios.

## Entry Points

- **`aid-test/live`**: Draft-mode (`viewPublished: false`) live testbed lifecycle, turn/continue drivers, assertions, multi-script cascade provisioning, and `Test Results` Story Card recording. Requires `aid-connector` as an optional peer dependency.
- **`aid-test/unit`**: Zero-network Node `vm` sandbox simulator for offline AI Dungeon script unit tests.

## Credentials Lookup (`aid-test/live`)

`aid-test/live` resolves AI Dungeon credentials without overwriting already-set environment variables in this order:
1. Existing `process.env` variables
2. `./.env` in the current working directory
3. `$AID_ENV_FILE` (if set)
4. `~/.aid.env` (shared user-level credentials across repositories)
