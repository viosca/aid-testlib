# aid-testlib

Reusable unit (`aid-testlib/unit`) and live (`aid-testlib/live`) test harness for AI Dungeon scripts and scenarios.

## Entry Points

- **`aid-testlib/live`**: Draft-mode (`viewPublished: false`) live testbed lifecycle, turn/continue drivers, assertions, multi-script cascade provisioning, and `Test Results` Story Card recording. Requires `aid-connector` as an optional peer dependency.
- **`aid-testlib/unit`**: Zero-network Node `vm` sandbox simulator for offline AI Dungeon script unit tests.

## Credentials Lookup (`aid-testlib/live`)

`aid-testlib/live` resolves AI Dungeon credentials without overwriting already-set environment variables in this order:
1. Existing `process.env` variables
2. `./.env` in the current working directory
3. `$AID_ENV_FILE` (if set)
4. `~/.aid.env`
5. `~/.env`
