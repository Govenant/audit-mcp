# Quickstart — GOVENANT Audit MCP (v0.1.0)

Run the GOVENANT trust audit against your own agents, locally. Read-only, no
network calls outside your own database.

## 1. See it work in 30 seconds (demo substrate)

No database needed — a realistic example substrate is built in memory:

```bash
# from a clone of this repo
node src/index.js --demo
```

Or wire it into your agent runtime as an MCP server:

```jsonc
// Claude Code: .mcp.json   ·   Cursor: ~/.cursor/mcp.json
{
  "mcpServers": {
    "govenant-audit": {
      "command": "node",
      "args": ["/absolute/path/to/audit-mcp/src/index.js", "--demo"]
    }
  }
}
```

> Once published to npm this becomes `"command": "npx", "args": ["-y", "@govenant/audit-mcp", "--demo"]`.

Then ask your agent: **"Run a GOVENANT trust sweep and give me the report."**

## 2. Point it at your own substrate

Swap `--demo` for a database:

```bash
# SQLite / D1 file (read into memory — your file is never written)
node src/index.js --db ./substrate.sqlite

# Postgres (opens a read-only transaction)
node src/index.js --db "postgres://readonly@host:5432/db"
```

If your table/column names differ from the reference schema
([`schema/reference.sql`](schema/reference.sql)), use a preset or a map file:

```bash
node src/index.js --db ./substrate.sqlite --map agent-hub
node src/index.js --db ./substrate.sqlite --map-file ./my-map.json
```

`my-map.json`:

```json
{
  "tables": { "duty_runs": "my_duty_runs" },
  "columns": { "config_key": "config_key", "actions_scope": "brand_id" }
}
```

## 3. Tools (all free, all read-only)

| Tool | Answers |
|---|---|
| `run_trust_sweep` | Full battery: verdicts, coverage, grades, delivery, recency, 7-day failure signals |
| `check_conformance` | ALIVE / COVERED per tenant |
| `get_coverage` | Duty delivery ratio, misses, active duties |
| `get_grades` | Graded / hits / pending — always with sample size |
| `trace_action` | One action end-to-end by ID → verified outcome → grade |
| `verify_claim` | A public claim `{metric, value}` → MATCH / MISMATCH |
| `generate_report` | Committable `REPORT-<date>-<system>.md` (anomalies first) |

## Safety

- **SELECT-only, enforced in code.** Every query is parsed; writes are refused
  before execution (`npm run selftest` includes the adversarial checks).
- **Nothing leaves your machine.** SQLite files are read into memory; Postgres
  runs inside a read-only transaction. The server makes no outbound calls.

## Develop / verify

```bash
npm run selftest   # logic + read-only enforcement, against the demo substrate
```
