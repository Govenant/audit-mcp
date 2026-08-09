# GOVENANT Audit MCP

**Run the GOVENANT trust audit against your own AI agents — from inside any agent stack.**

[![Built on GOVENANT](https://raw.githubusercontent.com/Govenant/standard/main/badges/built-on-govenant.svg)](https://github.com/Govenant/standard/blob/main/BADGES.md)
![Status](https://img.shields.io/badge/status-v0.1_working-34d399)
![License](https://img.shields.io/badge/license-Apache--2.0-8b5cf6)

An MCP (Model Context Protocol) server that puts the [GOVENANT Standard](https://govenantstandard.org)'s
audit instrument one config line away from every Claude Code, Cursor, and agent runtime: point
it at your agent system's substrate database and ask, with queries instead of vibes —
**is this agent actually doing its job, and can anyone prove it?**

The headline capability is reflexive: **an agent that audits its own substrate on schedule.**

> **Status: v0.1 — the free tier works today.** The seven read-only audit tools below run now,
> locally, against SQLite/D1 and Postgres. Try it in 30 seconds with no database:
> `npx -y @govenant/audit-mcp --demo`. The optional hosted **attestation** tools are still on
> the roadmap ([Issues](../../issues) · [Milestones](../../milestones)); contributions and
> challenges welcome.

## Quickstart

```bash
# see it run against a built-in example substrate — no setup
npx -y @govenant/audit-mcp --demo
```

Wire it into your agent runtime:

```jsonc
// Claude Code: .mcp.json   ·   Cursor: ~/.cursor/mcp.json
{
  "mcpServers": {
    "govenant-audit": {
      "command": "npx",
      "args": ["-y", "@govenant/audit-mcp", "--demo"]
    }
  }
}
```

Then ask your agent: **“Run a GOVENANT trust sweep and give me the report.”** To audit your own
stack, swap `--demo` for `--db <sqlite-file | postgres://…>` and (if your tables differ) a
`--map`. Full instructions: **[QUICKSTART.md](QUICKSTART.md)**.

## Why

Most AI agents *perform* — fluent plans, satisfied logs, nothing verifiably shipped. The
GOVENANT Standard names this failure mode (**performed autonomy**), and its audit instrument
detects it with one rule: *ground truth is the database, never the logs' self-report.* This
server is that instrument, executable. Background: the
[standard](https://github.com/Govenant/standard) (CC BY) and the
[paper](https://doi.org/10.5281/zenodo.21440225) (open access).

## Architecture — and the line we will never cross

```
YOUR ENVIRONMENT (free, forever)           GOVENANT CLOUD (optional, paid, roadmap)
┌─────────────────────────────────┐        ┌──────────────────────────────────┐
│ govenant-audit MCP server       │  aggr- │ Attestation API                  │
│ · read-only DB connection       │  egate │ · signed sweep receipts          │
│ · the Q1–Q8 query battery       │  only, │ · history + trend alerts         │
│ · local report generation       │  opt-  │ · registry publication           │
│ · claim verification            │  in →  │ · the LIVE badge endpoint        │
└─────────────────────────────────┘        └──────────────────────────────────┘
```

**The covenant boundary:** the method is free forever ([The Covenant, C1](https://govenantstandard.org/standard/the-covenant/)).
The queries, the server, local reports — free, open source, **zero network calls outside your
environment**: no telemetry, no phone-home, your row data never leaves your machine. The only
outbound connection the program can open is the Postgres URL you hand it. The optional paid
layer is *attestation*: the witnessed, signed, hosted record of your results — and it moves only
on an explicit, opt-in action, carrying aggregates only. We never charge for the questions —
only for the witnessed answers.

## Tools

**Free tier — available now, all read-only:**

| Tool | What it answers |
|---|---|
| `run_trust_sweep` | The full battery: verdicts, coverage, grades, delivery, recency, failure signals |
| `check_conformance` | ALIVE / COVERED per tenant, with verdict timestamps |
| `get_coverage` | Duty-run breakdown, duty-delivery ratio, misses with dates |
| `get_grades` | Graded / hits / misses / pending — always with the sample size |
| `trace_action` | One unit of work, end-to-end by ID: duty → decision → gate → action → verified outcome → grade |
| `verify_claim` | A public claim `{metric, value, date}` → MATCH / MISMATCH against a fresh query |
| `generate_report` | A standardized, committable trust report (anomalies first) |

**Attestation tier — on the roadmap, optional and paid:** `publish_attestation` (signed sweep
receipt; hosted history; registry listing), `get_badge_status` (the live badge), `sweep_history`
/ `set_alert` (trends). None of these are required to use the free tier.

## Safety rules (built in, not documented-only)

- **SELECT-only, enforced in code** — SQL is parsed; anything that isn't a read is rejected
  before execution. `npm run selftest` includes the adversarial checks that try to sneak writes,
  stacked statements, and data-modifying CTEs past the guard.
- Runs entirely in your environment; row data never leaves. SQLite/D1 files are read into
  memory (your file is never written); Postgres runs inside a read-only transaction.
- Works against the reference schema ([schema/reference.sql](schema/reference.sql)) with
  table-name mapping for other implementations (D1, SQLite, Postgres) via `--map` / `--map-file`.

## Provenance you should know before trusting an audit tool

The instrument this server implements was proven on its own authors: three published audits of
the reference implementation — two failures, one verified recovery — and, most recently, it
caught the reference system's own grading loop mis-scoring in production before a single wrong
claim shipped. An audit tool that has never caught its own maker is a brochure.
[The record →](https://govenantstandard.org/registry/)

## Contributing

Contributions that help most: schema mappings for your stack, adversarial tests against the
read-only guard, and challenges to any number the sweep reports. The standard itself is CC BY
and openly challengeable — so is this.

---

*The GOVENANT Standard is an open standard (CC BY 4.0), authored by Scott Fielder and stewarded
by [iii.partners](https://iii.partners). This tooling is a separate, standalone project under
Apache-2.0 — free forever, with no dependency on any vendor or hosted service.
Standard: [govenantstandard.org](https://govenantstandard.org).*
