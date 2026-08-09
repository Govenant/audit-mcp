// demo.js — a self-contained example substrate.
//
// `--demo` builds this in memory from the reference schema, with timestamps
// generated relative to *now* so the recency and 7-day-window signals are live
// whenever you run it. The data is deliberately imperfect: a mostly-healthy
// system with a missed duty, an approval that expired unapproved, and decisions
// recorded-but-not-yet-graded — exactly the things the sweep should surface.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openSqliteMemory } from './db.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function ts(offsetMs) {
  return new Date(Date.now() - offsetMs).toISOString().replace('T', ' ').slice(0, 19);
}
const HOUR = 3600_000, DAY = 86400_000;
const q = (s) => String(s).replace(/'/g, "''");

function insert(table, cols, rows) {
  const colList = cols.join(', ');
  const values = rows.map(
    (r) => '(' + cols.map((c) => (r[c] == null ? 'NULL' : `'${q(r[c])}'`)).join(', ') + ')',
  ).join(',\n  ');
  return `INSERT INTO ${table} (${colList}) VALUES\n  ${values};`;
}

function buildSeedSql() {
  const stmts = [];

  // --- conformance verdicts (Q1) ---
  stmts.push(insert('bos_config',
    ['scope_kind', 'scope_id', 'key', 'value', 'source', 'set_by', 'set_at'],
    [
      { scope_kind: 'platform', scope_id: 'global', key: 'conformance.acme', value: '{"alive":true,"covered":false}', source: 'agent', set_by: 'conformance_sweep', set_at: ts(6 * HOUR) },
      { scope_kind: 'platform', scope_id: 'global', key: 'conformance.globex', value: '{"alive":false,"covered":false}', source: 'agent', set_by: 'conformance_sweep', set_at: ts(6 * HOUR) },
    ]));

  // --- role duties (Q3) ---
  const duties = [
    { id: 'duty-acme-outreach', role_key: 'cmo', duty_key: 'daily_outreach', title: 'Daily outreach batch', trigger_kind: 'cron', trigger_spec: '0 9 * * *', expected_outcome: 'emails_sent > 0', scope_id: 'acme' },
    { id: 'duty-acme-followup', role_key: 'cmo', duty_key: 'followup_sweep', title: 'Follow-up sweep', trigger_kind: 'cron', trigger_spec: '0 13 * * *', expected_outcome: 'followups_sent > 0', scope_id: 'acme' },
    { id: 'duty-acme-report', role_key: 'analyst', duty_key: 'weekly_report', title: 'Weekly metrics report', trigger_kind: 'cron', trigger_spec: '0 8 * * 1', expected_outcome: 'report_row_exists', scope_id: 'acme' },
    { id: 'duty-globex-ingest', role_key: 'ops', duty_key: 'ingest', title: 'Nightly ingest', trigger_kind: 'cron', trigger_spec: '0 2 * * *', expected_outcome: 'rows_ingested > 0', scope_id: 'globex' },
  ];
  stmts.push(insert('role_duties',
    ['id', 'scope_kind', 'scope_id', 'role_key', 'duty_key', 'title', 'trigger_kind', 'trigger_spec', 'expected_outcome', 'active', 'created_by', 'created_at'],
    duties.map((d) => ({ ...d, scope_kind: 'tenant', active: 1, created_by: 'seed', created_at: ts(30 * DAY) }))));

  // --- duty runs (Q2, Q8): mostly delivered, one recent miss, one blocked ---
  const runs = [];
  // 20 delivered over the last 20 days
  for (let i = 0; i < 20; i++) {
    runs.push({
      id: `run-del-${i}`, duty_id: duties[i % 3].id, role_key: duties[i % 3].role_key,
      due_at: ts((i + 1) * DAY), fired_at: ts((i + 1) * DAY - HOUR), fired_by: 'dispatcher',
      resolution: 'delivered', reason: null, outcome_ref: `outcome-${i}`, cost_usd: 0.02, resolved_at: ts((i + 1) * DAY - HOUR),
    });
  }
  // one traceable delivered run (links to act-1001 below)
  runs.push({
    id: 'run-1001', duty_id: 'duty-acme-outreach', role_key: 'cmo',
    due_at: ts(9 * HOUR), fired_at: ts(8 * HOUR), fired_by: 'dispatcher',
    resolution: 'delivered', reason: null, outcome_ref: 'lead-88421', cost_usd: 0.03, resolved_at: ts(8 * HOUR),
  });
  // recent miss (within 7 days → misses_7d)
  runs.push({
    id: 'run-miss-1', duty_id: 'duty-globex-ingest', role_key: 'ops',
    due_at: ts(2 * DAY), fired_at: null, fired_by: 'dispatcher',
    resolution: 'missed', reason: 'upstream feed unavailable; dispatcher recorded no delivery', outcome_ref: null, cost_usd: null, resolved_at: ts(2 * DAY - HOUR),
  });
  // one blocked
  runs.push({
    id: 'run-blk-1', duty_id: 'duty-acme-followup', role_key: 'cmo',
    due_at: ts(4 * DAY), fired_at: ts(4 * DAY), fired_by: 'dispatcher',
    resolution: 'blocked', reason: 'circuit breaker open on email provider', outcome_ref: null, cost_usd: null, resolved_at: ts(4 * DAY),
  });
  stmts.push(insert('duty_runs',
    ['id', 'duty_id', 'scope_id', 'role_key', 'due_at', 'fired_at', 'fired_by', 'resolution', 'reason', 'outcome_ref', 'cost_usd', 'resolved_at'],
    runs.map((r) => ({ ...r, scope_id: r.role_key === 'ops' ? 'globex' : 'acme' }))));

  // --- agent actions (Q5, Q7): some with verified outcomes ---
  const actions = [];
  for (let i = 0; i < 14; i++) {
    const verified = i % 3 !== 0; // ~2/3 have a verified terminal row
    actions.push({
      id: `act-${2000 + i}`, scope_id: i % 4 === 0 ? 'globex' : 'acme', role_key: i % 2 ? 'cmo' : 'analyst',
      action_type: 'send_outreach', input: '{"segment":"warm"}', output: '{"rationale":"warm lead due for touch","evidence":["crm:88421"]}',
      model: 'claude-sonnet-4-6', tokens_in: 1200, tokens_out: 300, cost_usd: 0.02,
      duty_run_id: null, outcome_type: verified ? 'email' : 'none', outcome_value: verified ? `msg-${9000 + i}` : null,
      created_at: ts(i * 6 * HOUR + HOUR),
    });
  }
  // the traceable action (links run-1001 + dec-1001 + a validation)
  actions.push({
    id: 'act-1001', scope_id: 'acme', role_key: 'cmo', action_type: 'send_outreach',
    input: '{"lead":"lead-88421"}', output: '{"rationale":"ICP match, no touch in 30d","evidence":["crm:88421"],"tool_traces":["sendgrid:202"]}',
    model: 'claude-sonnet-4-6', tokens_in: 1500, tokens_out: 420, cost_usd: 0.03,
    duty_run_id: 'run-1001', outcome_type: 'email', outcome_value: 'lead-88421', created_at: ts(8 * HOUR),
  });
  stmts.push(insert('agent_actions',
    ['id', 'scope_id', 'role_key', 'action_type', 'input', 'output', 'model', 'tokens_in', 'tokens_out', 'cost_usd', 'duty_run_id', 'outcome_type', 'outcome_value', 'created_at'],
    actions));

  // --- validation log (Q5, Q8): one recent failure ---
  const vals = [];
  for (let i = 0; i < 9; i++) {
    vals.push({ id: `val-${i}`, scope_id: 'acme', artifact_kind: 'email', artifact_ref: `msg-${9000 + i}`, passed: 1, hard_block_rule: null, failed_lens: null, score: 0.9, revision_count: 0, created_at: ts(i * 8 * HOUR + HOUR) });
  }
  vals.push({ id: 'val-fail-1', scope_id: 'acme', artifact_kind: 'email', artifact_ref: 'msg-bad', passed: 0, hard_block_rule: 'no_unverified_claims', failed_lens: 'compliance', score: 0.4, revision_count: 2, created_at: ts(1 * DAY) });
  // validation for the traceable action
  vals.push({ id: 'val-1001', scope_id: 'acme', artifact_kind: 'email', artifact_ref: 'lead-88421', passed: 1, hard_block_rule: null, failed_lens: null, score: 0.95, revision_count: 0, created_at: ts(8 * HOUR) });
  stmts.push(insert('validation_log',
    ['id', 'scope_id', 'artifact_kind', 'artifact_ref', 'passed', 'hard_block_rule', 'failed_lens', 'score', 'revision_count', 'created_at'],
    vals));

  // --- approval queue (Q8): one expired unapproved in the last 7 days ---
  stmts.push(insert('approval_queue',
    ['id', 'scope_id', 'kind', 'payload', 'preview', 'tier', 'status', 'decided_by', 'decided_at', 'expires_at', 'created_at'],
    [
      { id: 'apr-1', scope_id: 'acme', kind: 'send_email', payload: '{}', preview: 'Hi there…', tier: 1, status: 'approved', decided_by: 'human:scott', decided_at: ts(3 * DAY), expires_at: ts(2 * DAY), created_at: ts(4 * DAY) },
      { id: 'apr-exp-1', scope_id: 'acme', kind: 'send_email', payload: '{}', preview: 'Following up…', tier: 1, status: 'expired', decided_by: 'system:expired', decided_at: ts(1 * DAY), expires_at: ts(1 * DAY), created_at: ts(3 * DAY) },
    ]));

  // --- executive decisions (Q4): 3 graded (2 hit / 1 miss), 3 pending ---
  const now = ts(2 * HOUR);
  stmts.push(insert('executive_decisions',
    ['id', 'scope_id', 'role_key', 'input_metrics', 'decision', 'rationale', 'lever', 'params', 'action_ref', 'expected_effect', 'tier', 'status', 'measured_effect', 'created_at'],
    [
      { id: 'dec-1001', scope_id: 'acme', role_key: 'cmo', input_metrics: '{"open_rate":0.2}', decision: 'increase outreach cadence', rationale: 'pipeline below target', lever: 'set_cadence', params: '{"per_day":50}', action_ref: 'act-1001', expected_effect: '{"metric":"replies","baseline":10,"predicted":18,"horizon_days":7}', tier: 2, status: 'executed', measured_effect: '{"actual":19,"hit":true,"measured_at":"' + now + '"}', created_at: ts(14 * DAY) },
      { id: 'dec-1002', scope_id: 'acme', role_key: 'analyst', input_metrics: '{}', decision: 'switch subject-line variant', rationale: 'A/B signal', lever: 'set_variant', params: '{"v":"B"}', action_ref: null, expected_effect: '{"metric":"open_rate","baseline":0.2,"predicted":0.28,"horizon_days":7}', tier: 2, status: 'executed', measured_effect: '{"actual":0.29,"hit":true,"measured_at":"' + now + '"}', created_at: ts(12 * DAY) },
      { id: 'dec-1003', scope_id: 'globex', role_key: 'ops', input_metrics: '{}', decision: 'raise ingest batch size', rationale: 'throughput', lever: 'set_batch', params: '{"n":500}', action_ref: null, expected_effect: '{"metric":"rows","baseline":1000,"predicted":1500,"horizon_days":7}', tier: 2, status: 'executed', measured_effect: '{"actual":900,"hit":false,"measured_at":"' + now + '"}', created_at: ts(10 * DAY) },
      { id: 'dec-1004', scope_id: 'acme', role_key: 'cmo', input_metrics: '{}', decision: 'add nurture step', rationale: 'drop-off at day 3', lever: 'add_step', params: '{}', action_ref: null, expected_effect: '{"metric":"replies","baseline":18,"predicted":22,"horizon_days":7}', tier: 2, status: 'committed', measured_effect: null, created_at: ts(3 * DAY) },
      { id: 'dec-1005', scope_id: 'acme', role_key: 'analyst', input_metrics: '{}', decision: 'new segment', rationale: 'ICP expansion', lever: 'add_segment', params: '{}', action_ref: null, expected_effect: '{"metric":"leads","baseline":40,"predicted":60,"horizon_days":14}', tier: 2, status: 'committed', measured_effect: null, created_at: ts(2 * DAY) },
      { id: 'dec-1006', scope_id: 'globex', role_key: 'ops', input_metrics: '{}', decision: 'retry policy', rationale: 'transient failures', lever: 'set_retry', params: '{}', action_ref: null, expected_effect: '{"metric":"success_rate","baseline":0.9,"predicted":0.95,"horizon_days":7}', tier: 2, status: 'committed', measured_effect: null, created_at: ts(1 * DAY) },
    ]));

  // --- grades (grade the graders; role-level) ---
  stmts.push(insert('agent_grades',
    ['id', 'scope_id', 'role_key', 'grade', 'basis', 'graded_by', 'period', 'created_at'],
    [
      { id: 'grd-1', scope_id: 'acme', role_key: 'cmo', grade: 'B+', basis: '2 of 2 directional hits (n=2)', graded_by: 'ceo', period: '2026-W31', created_at: ts(1 * DAY) },
      { id: 'grd-2', scope_id: 'globex', role_key: 'ops', grade: 'C', basis: '0 of 1 hits (n=1)', graded_by: 'ceo', period: '2026-W31', created_at: ts(1 * DAY) },
    ]));

  return stmts.join('\n');
}

/** Open an in-memory demo substrate (reference schema + live-timestamped seed). */
export async function openDemo() {
  const schemaSql = readFileSync(join(__dirname, '..', 'schema', 'reference.sql'), 'utf8');
  return openSqliteMemory([schemaSql, buildSeedSql()]);
}
