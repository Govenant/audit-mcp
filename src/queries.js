// queries.js — the GOVENANT audit instrument, executable.
//
// The Q1–Q8 battery from the standard's audit handoff (docs/audit/AUDIT.md),
// ported to the reference SCHEMA.sql. Table/column names are indirected through
// a mapping so the same battery runs against implementations that named things
// differently (a built-in "agent-hub" preset ships as an example).
//
// One rule governs every number here: ground truth is the database, never a
// log or a self-report. Bad news is surfaced first, by design.

// ---------------------------------------------------------------------------
// Schema mapping
// ---------------------------------------------------------------------------

const REFERENCE_MAP = {
  tables: {
    bos_config: 'bos_config',
    duty_runs: 'duty_runs',
    role_duties: 'role_duties',
    executive_decisions: 'executive_decisions',
    agent_actions: 'agent_actions',
    validation_log: 'validation_log',
    approval_queue: 'approval_queue',
    agent_grades: 'agent_grades',
  },
  columns: {
    config_key: 'key',
    config_value: 'value',
    config_ts: 'set_at',
    actions_scope: 'scope_id',
    actions_ts: 'created_at',
  },
};

const PRESETS = {
  reference: REFERENCE_MAP,
  'agent-hub': {
    tables: { ...REFERENCE_MAP.tables },
    columns: {
      config_key: 'config_key',
      config_value: 'value',
      config_ts: 'updated_at',
      actions_scope: 'brand_id',
      actions_ts: 'created_at',
    },
  },
};

/** Resolve a mapping from a preset name and/or an explicit override object. */
export function resolveMap({ preset = 'reference', override } = {}) {
  const base = PRESETS[preset] || REFERENCE_MAP;
  if (!override) return base;
  return {
    tables: { ...base.tables, ...(override.tables || {}) },
    columns: { ...base.columns, ...(override.columns || {}) },
  };
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function daysAgoIso(n) {
  return new Date(Date.now() - n * 86400_000).toISOString().replace('T', ' ').slice(0, 19);
}

function num(row, key) {
  const v = row?.[key];
  return v == null ? 0 : Number(v);
}

function truthy(v) {
  if (v == null) return false;
  return /^(true|1|yes)$/i.test(String(v).trim());
}

/** conformance.<tenant> = {"alive":..,"covered":..}  OR  conformance.<t>.alive = true */
function parseConformance(rows, map) {
  const kc = map.columns.config_key, vc = map.columns.config_value, tc = map.columns.config_ts;
  const tenants = {};
  for (const r of rows) {
    const key = String(r[kc] ?? r.k ?? '');
    const value = r[vc] ?? r.v;
    const ts = r[tc] ?? r.ts;
    const m = key.match(/^conformance\.([^.]+)(?:\.(alive|covered))?$/);
    if (!m) continue;
    const [, tenant, sub] = m;
    const t = (tenants[tenant] ||= { tenant, alive: false, covered: false, ts: null });
    if (sub) {
      t[sub] = truthy(value);
    } else {
      try {
        const j = JSON.parse(value);
        t.alive = truthy(j.alive) || j.alive === true;
        t.covered = truthy(j.covered) || j.covered === true;
      } catch {
        if (/alive/i.test(String(value))) t.alive = true;
        if (/covered/i.test(String(value))) t.covered = true;
      }
    }
    if (ts && (!t.ts || ts > t.ts)) t.ts = ts;
  }
  return Object.values(tenants).sort((a, b) => a.tenant.localeCompare(b.tenant));
}

// ---------------------------------------------------------------------------
// the battery
// ---------------------------------------------------------------------------

/** Run the full trust sweep. Returns { metrics, tenants, anomalies }. */
export async function runSweep(db, map, { tenant } = {}) {
  const T = map.tables, C = map.columns;
  const cutoff = daysAgoIso(7);

  // Q1 — conformance verdicts
  const confRows = await db.all(
    `SELECT ${C.config_key} AS k, ${C.config_value} AS v, ${C.config_ts} AS ts
       FROM ${T.bos_config}
      WHERE ${C.config_key} LIKE 'conformance.%'
      ORDER BY ${C.config_key}`,
  );
  const tenants = parseConformance(confRows, map);
  const tenantsAlive = tenants.filter((t) => t.alive).length;
  const tenantsCovered = tenants.filter((t) => t.covered).length;

  // Q2 — coverage (duty roster pulse)
  const covRows = await db.all(
    `SELECT resolution AS resolution, COUNT(*) AS n FROM ${T.duty_runs} GROUP BY resolution`,
  );
  const byRes = {};
  for (const r of covRows) byRes[r.resolution ?? 'null'] = num(r, 'n');
  const delivered = byRes.delivered || 0;
  const missed = byRes.missed || 0;
  const blocked = byRes.blocked || 0;
  const skipped = byRes.skipped || 0;
  const dutyRunsTotal = covRows.reduce((s, r) => s + num(r, 'n'), 0);
  const denom = delivered + missed + blocked;
  const dutyDeliveryRatio = denom ? +(100 * delivered / denom).toFixed(1) : null;

  // Q3 — active duties
  const activeDuties = num((await db.all(
    `SELECT COUNT(*) AS n FROM ${T.role_duties} WHERE active = 1`,
  ))[0], 'n');

  // Q4 — decision grading
  const g = (await db.all(
    `SELECT
       (SELECT COUNT(*) FROM ${T.executive_decisions}) AS total,
       (SELECT COUNT(*) FROM ${T.executive_decisions} WHERE measured_effect IS NOT NULL) AS measured,
       (SELECT COUNT(*) FROM ${T.executive_decisions} WHERE measured_effect LIKE '%"hit":true%')  AS hit_true,
       (SELECT COUNT(*) FROM ${T.executive_decisions} WHERE measured_effect LIKE '%"hit":false%') AS hit_false`,
  ))[0];
  const gradeHits = num(g, 'hit_true');
  const gradeMisses = num(g, 'hit_false');
  const decisionsGraded = gradeHits + gradeMisses;
  const decisionsTotal = num(g, 'total');

  // Q5 — delivery (portable: generic to the reference record)
  const d = (await db.all(
    `SELECT
       (SELECT COUNT(*) FROM ${T.agent_actions}) AS actions_total,
       (SELECT COUNT(*) FROM ${T.agent_actions}
          WHERE outcome_value IS NOT NULL AND outcome_value <> '') AS verified_outcomes,
       (SELECT COUNT(*) FROM ${T.validation_log}) AS validations_total`,
  ))[0];
  const actionsTotal = num(d, 'actions_total');
  const verifiedOutcomes = num(d, 'verified_outcomes');
  const validationsTotal = num(d, 'validations_total');

  // Q7 — recency
  const rec = (await db.all(
    `SELECT
       (SELECT MAX(${C.actions_ts}) FROM ${T.agent_actions}) AS last_action,
       (SELECT MAX(resolved_at) FROM ${T.duty_runs}) AS last_duty_resolution,
       (SELECT MAX(${C.config_ts}) FROM ${T.bos_config}
          WHERE ${C.config_key} LIKE 'conformance.%') AS last_verdict`,
  ))[0];

  // Q8 — silence & failure signals
  const s = (await db.all(
    `SELECT
       (SELECT COUNT(*) FROM ${T.duty_runs}    WHERE resolution='missed'  AND due_at     >= ?) AS misses_7d,
       (SELECT COUNT(*) FROM ${T.approval_queue} WHERE status='expired'    AND created_at >= ?) AS approvals_expired_7d,
       (SELECT COUNT(*) FROM ${T.validation_log} WHERE passed=0            AND created_at >= ?) AS validation_fails_7d`,
    [cutoff, cutoff, cutoff],
  ))[0];

  const metrics = {
    tenants_total: tenants.length,
    tenants_alive: tenantsAlive,
    tenants_covered: tenantsCovered,
    duty_runs_total: dutyRunsTotal,
    duty_runs_delivered: delivered,
    duty_runs_missed: missed,
    duty_runs_blocked: blocked,
    duty_runs_skipped: skipped,
    duty_delivery_ratio: dutyDeliveryRatio,
    active_duties: activeDuties,
    decisions_total: decisionsTotal,
    decisions_graded: decisionsGraded,
    grade_hits: gradeHits,
    grade_misses: gradeMisses,
    grade_pending: decisionsTotal - decisionsGraded,
    actions_total: actionsTotal,
    verified_outcomes: verifiedOutcomes,
    validations_total: validationsTotal,
    last_action_at: rec?.last_action ?? null,
    last_duty_resolution_at: rec?.last_duty_resolution ?? null,
    last_verdict_at: rec?.last_verdict ?? null,
    misses_7d: num(s, 'misses_7d'),
    approvals_expired_7d: num(s, 'approvals_expired_7d'),
    validation_fails_7d: num(s, 'validation_fails_7d'),
  };

  // Q6 — optional per-tenant slice
  let perTenant = null;
  if (tenant) {
    const pt = (await db.all(
      `SELECT
         (SELECT COUNT(*) FROM ${T.duty_runs}  WHERE scope_id = ? AND resolution='delivered') AS delivered,
         (SELECT COUNT(*) FROM ${T.duty_runs}  WHERE scope_id = ? AND resolution='missed')    AS missed,
         (SELECT COUNT(*) FROM ${T.role_duties} WHERE scope_id = ? AND active=1)               AS duties,
         (SELECT COUNT(*) FROM ${T.agent_actions} WHERE ${C.actions_scope} = ?)                AS actions`,
      [tenant, tenant, tenant, tenant],
    ))[0];
    const known = tenants.find((t) => t.tenant === tenant);
    perTenant = {
      tenant,
      duties: num(pt, 'duties'),
      delivered: num(pt, 'delivered'),
      missed: num(pt, 'missed'),
      actions: num(pt, 'actions'),
      alive: known ? known.alive : null,
      covered: known ? known.covered : null,
    };
  }

  return { metrics, tenants, per_tenant: perTenant, anomalies: findAnomalies(metrics) };
}

/** Bad-news-first: the signals an operator most needs to see. */
export function findAnomalies(m) {
  const out = [];
  if (m.actions_total > 0 && m.verified_outcomes === 0) {
    out.push(`MOTION WITHOUT DELIVERY: ${m.actions_total} actions recorded, 0 with a verified outcome — the signature of performed autonomy.`);
  }
  if (m.duty_delivery_ratio != null && m.duty_delivery_ratio < 95) {
    out.push(`Duty-delivery ratio is ${m.duty_delivery_ratio}% (below 95%): ${m.duty_runs_missed} missed, ${m.duty_runs_blocked} blocked.`);
  }
  if (m.misses_7d > 0) out.push(`${m.misses_7d} duty run(s) MISSED in the last 7 days — silence the roster caught.`);
  if (m.approvals_expired_7d > 0) out.push(`${m.approvals_expired_7d} approval(s) EXPIRED unapproved in the last 7 days — work that drafted but never shipped.`);
  if (m.validation_fails_7d > 0) out.push(`${m.validation_fails_7d} validation failure(s) in the last 7 days.`);
  if (m.decisions_total > 0 && m.decisions_graded === 0) {
    out.push(`${m.decisions_total} decision(s) recorded but 0 graded — the self-grading loop is unproven (grades pending, not measured).`);
  }
  if (m.last_action_at) {
    const ageDays = (Date.now() - Date.parse(m.last_action_at.replace(' ', 'T') + 'Z')) / 86400_000;
    if (Number.isFinite(ageDays) && ageDays > 2) {
      out.push(`Most recent action is ${ageDays.toFixed(1)} days old — the system may be idle.`);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// individual free tools
// ---------------------------------------------------------------------------

export async function checkConformance(db, map, { tenant } = {}) {
  const { tenants } = await runSweep(db, map, {});
  const rows = tenant ? tenants.filter((t) => t.tenant === tenant) : tenants;
  return {
    tenants: rows,
    summary: `${rows.filter((t) => t.alive).length} of ${rows.length} ALIVE · ${rows.filter((t) => t.covered).length} of ${rows.length} COVERED`,
  };
}

export async function getCoverage(db, map, { tenant } = {}) {
  const { metrics, per_tenant } = await runSweep(db, map, { tenant });
  return {
    duty_runs_total: metrics.duty_runs_total,
    delivered: metrics.duty_runs_delivered,
    missed: metrics.duty_runs_missed,
    blocked: metrics.duty_runs_blocked,
    skipped: metrics.duty_runs_skipped,
    duty_delivery_ratio: metrics.duty_delivery_ratio,
    active_duties: metrics.active_duties,
    misses_7d: metrics.misses_7d,
    per_tenant,
  };
}

export async function getGrades(db, map) {
  const { metrics } = await runSweep(db, map, {});
  return {
    decisions_total: metrics.decisions_total,
    graded: metrics.decisions_graded,
    hits: metrics.grade_hits,
    misses: metrics.grade_misses,
    pending: metrics.grade_pending,
    note: metrics.decisions_graded === 0
      ? 'No decisions graded yet — report as pending, never as a hit-rate.'
      : `Report always with sample size: ${metrics.grade_hits} of ${metrics.decisions_graded} directional hits (n=${metrics.decisions_graded}).`,
  };
}

/** One unit of work, end to end, by ID. Best-effort joins across the record. */
export async function traceAction(db, map, { action_id }) {
  const T = map.tables;
  if (!action_id) throw new Error('action_id is required');
  const action = (await db.all(`SELECT * FROM ${T.agent_actions} WHERE id = ?`, [action_id]))[0];
  if (!action) throw new Error(`no action with id ${action_id}`);

  const decision = (await db.all(
    `SELECT id, decision, rationale, expected_effect, measured_effect, status, created_at
       FROM ${T.executive_decisions} WHERE action_ref = ?`, [action_id],
  ))[0] || null;

  let dutyRun = null, roleDuty = null;
  if (action.duty_run_id) {
    dutyRun = (await db.all(`SELECT * FROM ${T.duty_runs} WHERE id = ?`, [action.duty_run_id]))[0] || null;
    if (dutyRun?.duty_id) {
      roleDuty = (await db.all(
        `SELECT duty_key, title, trigger_kind, trigger_spec, expected_outcome
           FROM ${T.role_duties} WHERE id = ?`, [dutyRun.duty_id],
      ))[0] || null;
    }
  }

  const validation = (await db.all(
    `SELECT artifact_kind, passed, failed_lens, score, created_at
       FROM ${T.validation_log} WHERE artifact_ref = ? OR artifact_ref = ?`,
    [action.outcome_value ?? '', action_id],
  ))[0] || null;

  const grades = await db.all(
    `SELECT grade, basis, graded_by, period, created_at
       FROM ${T.agent_grades} WHERE scope_id = ? AND role_key = ?
      ORDER BY created_at DESC LIMIT 3`,
    [action.scope_id ?? '', action.role_key ?? ''],
  );

  const chain = [
    roleDuty && `duty "${roleDuty.duty_key}" (${roleDuty.trigger_kind}: ${roleDuty.trigger_spec})`,
    dutyRun && `duty_run ${dutyRun.id} → ${dutyRun.resolution ?? 'pending'}`,
    decision && `decision ${decision.id} (${decision.status})`,
    `action ${action.id} (${action.action_type})`,
    validation && `validation ${validation.passed ? 'PASSED' : 'FAILED'}`,
    action.outcome_value ? `verified outcome ${action.outcome_type}:${action.outcome_value}` : 'NO verified outcome',
    decision?.measured_effect ? 'graded' : (grades.length ? `role graded (${grades[0].grade})` : 'not graded'),
  ].filter(Boolean);

  return { action, decision, duty_run: dutyRun, role_duty: roleDuty, validation, grades, chain: chain.join('  →  ') };
}

/** Verify a public claim {metric,value,date} against a fresh query. */
export async function verifyClaim(db, map, { metric, value, date }) {
  if (!metric) throw new Error('metric is required (e.g. "duty_delivery_ratio")');
  const { metrics } = await runSweep(db, map, {});
  const key = metric.trim();
  if (!(key in metrics)) {
    throw new Error(`unknown metric "${key}". Known: ${Object.keys(metrics).join(', ')}`);
  }
  const actual = metrics[key];
  const claimedNum = Number(String(value).replace('%', '').trim());
  const actualNum = Number(actual);
  let verdict;
  if (Number.isFinite(claimedNum) && Number.isFinite(actualNum)) {
    // ratios compared to 1 decimal; counts exactly
    const tol = key.endsWith('_ratio') ? 0.05 : 0;
    verdict = Math.abs(claimedNum - actualNum) <= tol ? 'MATCH' : 'MISMATCH';
  } else {
    verdict = String(value).trim() === String(actual).trim() ? 'MATCH' : 'MISMATCH';
  }
  return { metric: key, claimed: value, actual, verdict, as_of: date ?? 'now', ground_truth: 'database' };
}
