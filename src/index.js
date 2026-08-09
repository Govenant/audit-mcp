#!/usr/bin/env node
// index.js — the GOVENANT Audit MCP server (stdio).
//
// Exposes the standard's trust audit as MCP tools any agent runtime can call.
// Read-only, local; the only network call the whole program can make is your
// own Postgres connection. Uses the low-level Server API with raw JSON Schema
// so it's decoupled from any particular zod version.

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

import { openSqliteFile, openPostgres } from './db.js';
import { openDemo } from './demo.js';
import { resolveMap, runSweep, checkConformance, getCoverage, getGrades, traceAction, verifyClaim } from './queries.js';
import { renderReport } from './report.js';

// ---------------------------------------------------------------------------
// CLI / env config
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const out = { demo: false, db: null, map: 'reference', mapFile: null, system: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--demo') out.demo = true;
    else if (a === '--db') out.db = argv[++i];
    else if (a === '--map') out.map = argv[++i];
    else if (a === '--map-file') out.mapFile = argv[++i];
    else if (a === '--system') out.system = argv[++i];
  }
  out.demo = out.demo || process.env.GOVENANT_DEMO === '1';
  out.db = out.db || process.env.GOVENANT_DB || null;
  out.map = process.env.GOVENANT_MAP || out.map;
  out.system = out.system || process.env.GOVENANT_SYSTEM || (out.demo ? 'demo' : null);
  return out;
}

async function openFromConfig(cfg) {
  if (cfg.demo) return { db: await openDemo(), dialect: 'sqlite(demo)' };
  if (!cfg.db) {
    throw new Error(
      'No substrate configured. Pass --demo to try it, or --db <sqlite-file | postgres://…>.\n' +
      'See README for the table-mapping options (--map agent-hub, --map-file map.json).',
    );
  }
  if (/^postgres(ql)?:\/\//.test(cfg.db)) {
    return { db: await openPostgres(cfg.db), dialect: 'postgres' };
  }
  return { db: await openSqliteFile(cfg.db), dialect: 'sqlite' };
}

// ---------------------------------------------------------------------------
// tool catalog (raw JSON Schema)
// ---------------------------------------------------------------------------

const TOOLS = [
  {
    name: 'run_trust_sweep',
    description: 'Run the full GOVENANT audit battery against the substrate: conformance verdicts, duty coverage, decision grading, delivery totals, recency, and 7-day failure signals. Returns metrics plus a bad-news-first anomaly list.',
    inputSchema: {
      type: 'object',
      properties: { tenant: { type: 'string', description: 'Optional tenant/scope id for a per-tenant slice.' } },
    },
  },
  {
    name: 'check_conformance',
    description: 'Report ALIVE / COVERED per tenant, with verdict timestamps, straight from the record.',
    inputSchema: { type: 'object', properties: { tenant: { type: 'string' } } },
  },
  {
    name: 'get_coverage',
    description: 'Duty-run breakdown (delivered / missed / blocked), duty-delivery ratio, active duties, and 7-day misses.',
    inputSchema: { type: 'object', properties: { tenant: { type: 'string' } } },
  },
  {
    name: 'get_grades',
    description: 'Decision grading: graded / hits / misses / pending — always with the sample size. A null hit is pending, never a hit.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'trace_action',
    description: 'Trace one unit of work end to end by ID: duty → decision → action → validation → verified outcome → grade.',
    inputSchema: {
      type: 'object',
      properties: { action_id: { type: 'string', description: 'agent_actions.id to trace.' } },
      required: ['action_id'],
    },
  },
  {
    name: 'verify_claim',
    description: 'Check a public claim {metric, value, date} against a fresh query. Returns MATCH / MISMATCH with the actual value.',
    inputSchema: {
      type: 'object',
      properties: {
        metric: { type: 'string', description: 'e.g. duty_delivery_ratio, tenants_alive, actions_total.' },
        value: { type: ['string', 'number'], description: 'The claimed value to test.' },
        date: { type: 'string', description: 'Optional as-of date for the claim.' },
      },
      required: ['metric', 'value'],
    },
  },
  {
    name: 'generate_report',
    description: 'Produce a standardized, committable trust report (anomalies first) in the standard\'s REPORT-<date>-<system>.md format.',
    inputSchema: {
      type: 'object',
      properties: { system: { type: 'string' }, tenant: { type: 'string' } },
    },
  },
];

// Every tool is read-only and touches only the local substrate — advertise that
// via MCP annotations (also what Glama scores and Anthropic's directory checks).
const TITLES = {
  run_trust_sweep: 'Run trust sweep',
  check_conformance: 'Check conformance',
  get_coverage: 'Get coverage',
  get_grades: 'Get grades',
  trace_action: 'Trace action',
  verify_claim: 'Verify claim',
  generate_report: 'Generate report',
};
for (const t of TOOLS) {
  t.annotations = { title: TITLES[t.name], readOnlyHint: true, destructiveHint: false, openWorldHint: false };
}

// ---------------------------------------------------------------------------
// dispatch
// ---------------------------------------------------------------------------

async function dispatch(name, args, ctx) {
  const { db, map, dialect, cfg } = ctx;
  switch (name) {
    case 'run_trust_sweep': return runSweep(db, map, { tenant: args.tenant });
    case 'check_conformance': return checkConformance(db, map, { tenant: args.tenant });
    case 'get_coverage': return getCoverage(db, map, { tenant: args.tenant });
    case 'get_grades': return getGrades(db, map);
    case 'trace_action': return traceAction(db, map, { action_id: args.action_id });
    case 'verify_claim': return verifyClaim(db, map, { metric: args.metric, value: args.value, date: args.date });
    case 'generate_report': {
      const sweep = await runSweep(db, map, { tenant: args.tenant });
      return { markdown: renderReport({ system: args.system || cfg.system, sweep, mapPreset: cfg.map, dialect }) };
    }
    default: throw new Error(`unknown tool: ${name}`);
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  const cfg = parseArgs(process.argv.slice(2));
  let override = null;
  if (cfg.mapFile) {
    const { readFileSync } = await import('node:fs');
    override = JSON.parse(readFileSync(cfg.mapFile, 'utf8'));
  }
  const map = resolveMap({ preset: cfg.map, override });
  const { db, dialect } = await openFromConfig(cfg);
  const ctx = { db, map, dialect, cfg };

  const server = new Server(
    { name: 'govenant-audit', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args = {} } = req.params;
    try {
      const result = await dispatch(name, args, ctx);
      const text = result.markdown ?? JSON.stringify(result, null, 2);
      return { content: [{ type: 'text', text }] };
    } catch (err) {
      return { content: [{ type: 'text', text: `audit error: ${err.message}` }], isError: true };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stderr is safe for logs; stdout is the MCP channel.
  process.stderr.write(`govenant-audit MCP ready · substrate=${dialect} · map=${cfg.map}\n`);
}

main().catch((err) => {
  process.stderr.write(`govenant-audit failed to start: ${err.message}\n`);
  process.exit(1);
});
