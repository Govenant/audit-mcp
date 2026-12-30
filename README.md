# GOVENANT Audit MCP

**Run the GOVENANT trust audit against your own AI agents — from inside any agent stack.**

[![Built on GOVENANT](https://raw.githubusercontent.com/Govenant/standard/main/badges/built-on-govenant.svg)](https://github.com/Govenant/standard/blob/main/BADGES.md)
![Status](https://img.shields.io/badge/status-spec_phase-8b5cf6)
![License](https://img.shields.io/badge/license-Apache--2.0-8b5cf6)

An MCP (Model Context Protocol) server that puts the [GOVENANT Standard](https://govenantstandard.org)'s
audit instrument one config line away from every Claude Code, Cursor, and agent runtime: point
it at your agent system's substrate database and ask, with queries instead of vibes —
**is this agent actually doing its job, and can anyone prove it?**

The headline capability is reflexive: **an agent that audits its own substrate on schedule.**

> **Status: spec phase.** The tool interface below is stable enough to build against;
> implementation is tracked in [Issues](../../issues) and [Milestones](../../milestones).
> Watch the repo to follow along; contributions and challenges welcome.

## Why

Most AI agents *perform* — fluent plans, satisfied logs, nothing verifiably shipped. The
GOVENANT Standard names this failure mode (**performed autonomy**), and its audit instrument
detects it with one rule: *ground truth is the database, never the logs' self-report.* This
server is that instrument, executable. Background: the
[standard](https://github.com/Govenant/standard) (CC BY) and the
[paper](https://doi.org/10.5281/zenodo.21440225) (open access).

## Architecture — and the line we will never cross

```
YOUR ENVIRONMENT (free, forever)           GOVENANT CLOUD (optional, paid)
┌─────────────────────────────────┐        ┌──────────────────────────────────┐
│ govenant-audit MCP server       │  aggr- │ Attestation API                  │
│ · read-only DB connection       │  egate │ · signed sweep receipts          │
│ · the Q1–Q8 query battery       │  only, │ · history + trend alerts         │
│ · local report generation       │  opt-  │ · registry publication           │
│ · claim verification            │  in →  │ · the LIVE badge endpoint        │
└─────────────────────────────────┘        └──────────────────────────────────┘
```

**The covenant boundary:** the method is free forever ([The Covenant, C1](https://govenantstandard.org/standard/the-covenant/)).
The queries, the server, local reports — free, open source, zero network calls outside your
environment. The optional paid layer is *attestation*: the witnessed, signed, hosted record of
your results. We never charge for the questions — only for the witnessed answers.

## Q1 revenue handoff — counsel review draft

Q1 revenue attestation-commercial-wording: Paid attestation is a receipt of self-assessment, not an audit opinion or certification.

Q1 revenue attestation-commercial-wording: Explicit opt-in governs every aggregate-only publish; free local use retains zero external network calls.

Receipt-format review by counsel and a test verifying zero-network free-tier use remain
required for [#9](https://github.com/Govenant/audit-mcp/issues/9).

No issue closes from this partial acceptance step. This tool-gap card plans access only;
it grants no provider access, executes no provider operation and earns no KPI attainment.

## Tools (v1 interface)

| Tool | What it answers | Tier |
|---|---|---|
| `run_trust_sweep` | The full battery: verdicts, coverage, grades, delivery, recency, failure signals | Free |
| `check_conformance` | ALIVE / COVERED per tenant, with verdict timestamps | Free |
| `get_coverage` | Duty-run breakdown, duty-delivery ratio, misses with dates | Free |
| `get_grades` | Graded / hits / misses / pending — always with the sample size | Free |
| `trace_action` | One unit of work, end-to-end by ID: event → decision → gate → action → verified outcome → grade | Free |
| `verify_claim` | A public claim `{metric, value, date}` → MATCH / MISMATCH against a fresh query | Free |
| `generate_report` | A standardized, committable trust report (anomalies first) | Free |
| `publish_attestation` | Signed receipt of a sweep; hosted history; registry listing for level claims | Paid |
| `get_badge_status` | The live badge — green while last night's attested sweep passed | Paid |
| `sweep_history` / `set_alert` | Trends; "your duty-delivery ratio dropped 4 points" | Paid |

## Safety rules (built in, not documented-only)

- **SELECT-only, enforced in code** — SQL is parsed; anything that isn't a read is rejected
  before execution. CI includes an adversarial test that tries to sneak writes in.
- Runs entirely in your environment; row data never leaves. Network calls happen only on an
  explicit `publish_attestation`, and carry aggregates only.
- Works against the reference schema ([SCHEMA.sql](https://github.com/Govenant/standard/blob/main/standard/SCHEMA.sql))
  with table-name mapping for other implementations (D1, SQLite, Postgres).

## Provenance you should know before trusting an audit tool

The instrument this server implements was proven on its own authors: three published audits of
the reference implementation — two failures, one verified recovery — and, most recently, it
caught the reference system's own grading loop mis-scoring in production before a single wrong
claim shipped. An audit tool that has never caught its own maker is a brochure.
[The record →](https://govenantstandard.org/registry/)

## Contributing

Spec-phase contributions that help most: challenge the tool interface in Issues, propose
schema mappings for your stack, and tell us what your organization would need to run this
against your agents. The standard itself is CC BY and openly challengeable — so is this.

<details>
<summary>Q1 revenue handoff wording check</summary>

Run from the repository root. This checks the handoff text only.

```sh
prefix='Q1 revenue attestation-commercial-wording:'
git grep -F -q -- "$prefix Paid attestation is a receipt of self-assessment, not an audit opinion or certification." -- README.md &&
git grep -F -q -- "$prefix Explicit opt-in governs every aggregate-only publish; free local use retains zero external network calls." -- README.md
```

</details>

---

*Stewarded by [iii.partners](https://iii.partners) · Standard: [govenantstandard.org](https://govenantstandard.org) · GOVENANT is an open standard; this tooling is Apache-2.0.*
