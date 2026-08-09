// report.js — render a standardized, committable trust report.
// Shape follows the standard's audit handoff (docs/audit/AUDIT.md §5):
// front-matter metrics, anomalies FIRST, then the raw figures. Anomalies-first
// is the point — a dropping ratio is the most valuable line, not an embarrassment.

export function renderReport({ system, sweep, mapPreset, dialect }) {
  const m = sweep.metrics;
  const today = new Date().toISOString().slice(0, 10);
  const aliveList = sweep.tenants.filter((t) => t.alive).map((t) => t.tenant).join(', ') || '(none)';
  const anomalies = sweep.anomalies.length
    ? sweep.anomalies.map((a) => `- ${a}`).join('\n')
    : 'none observed';

  const perTenant = sweep.per_tenant
    ? `\nper_tenant:\n  ${sweep.per_tenant.tenant}: { duties: ${sweep.per_tenant.duties}, delivered: ${sweep.per_tenant.delivered}, missed: ${sweep.per_tenant.missed}, actions: ${sweep.per_tenant.actions}, alive: ${sweep.per_tenant.alive} }`
    : '';

  return `---
system: ${system || 'unknown'}
date: ${today}
verifier: govenant-audit-mcp v0.1.0 (${dialect}, map=${mapPreset})
read_only_confirmed: true
metrics:
  tenants_alive: ${m.tenants_alive} of ${m.tenants_total}       # alive: ${aliveList}
  tenants_covered: ${m.tenants_covered} of ${m.tenants_total}
  duty_runs_total: ${m.duty_runs_total}
  duty_runs_delivered: ${m.duty_runs_delivered}
  duty_runs_missed: ${m.duty_runs_missed}
  duty_delivery_ratio: ${m.duty_delivery_ratio == null ? 'n/a' : m.duty_delivery_ratio + '%'}
  active_duties: ${m.active_duties}
  decisions_total: ${m.decisions_total}
  decisions_graded: ${m.decisions_graded}          # ALWAYS report this n with any hit-rate
  grade_hits: ${m.grade_hits}
  grade_pending: ${m.grade_pending}
  actions_total: ${m.actions_total}
  verified_outcomes: ${m.verified_outcomes}
  validations_total: ${m.validations_total}
  last_action_at: ${m.last_action_at ?? 'null'}
  misses_7d: ${m.misses_7d}
  approvals_expired_7d: ${m.approvals_expired_7d}
  validation_fails_7d: ${m.validation_fails_7d}${perTenant}
---

## Anomalies & bad news (read this first)
${anomalies}

## Trust summary
- Conformance: ${m.tenants_alive} of ${m.tenants_total} tenant(s) ALIVE, ${m.tenants_covered} COVERED.
- Delivery: ${m.duty_delivery_ratio == null ? 'n/a' : m.duty_delivery_ratio + '%'} of decidable duty runs delivered (${m.duty_runs_delivered} delivered / ${m.duty_runs_missed} missed / ${m.duty_runs_blocked} blocked).
- Grading: ${m.decisions_graded === 0 ? 'no decisions graded yet — self-grading unproven (report as pending)' : `${m.grade_hits} of ${m.decisions_graded} directional hits (n=${m.decisions_graded}); ${m.grade_pending} pending`}.
- Delivery reality: ${m.verified_outcomes} of ${m.actions_total} actions carry a verified outcome row.

## Claims discipline (from the standard)
- Never write "certified" — no GOVENANT certificates have been issued.
- Report grades only with their sample size; a null hit is pending, not a hit.
- Claim COVERED only where the verdict says so.
- Numbers older than 7 days are stale for any demo, send, or launch — re-run.

*Generated read-only by the GOVENANT Audit MCP. Ground truth is the database, never the logs.*
`;
}
