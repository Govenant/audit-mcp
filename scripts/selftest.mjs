// selftest.mjs — exercises the audit logic against the in-memory demo substrate,
// plus an adversarial check that writes are refused. No MCP layer; pure logic.
import assert from 'node:assert/strict';
import { openDemo } from '../src/demo.js';
import { resolveMap, runSweep, checkConformance, getGrades, traceAction, verifyClaim } from '../src/queries.js';
import { assertReadOnly } from '../src/db.js';
import { renderReport } from '../src/report.js';

let failures = 0;
function check(label, fn) {
  try { fn(); console.log(`  ✓ ${label}`); }
  catch (e) { failures++; console.log(`  ✗ ${label}\n      ${e.message}`); }
}

const db = await openDemo();
const map = resolveMap({ preset: 'reference' });
const sweep = await runSweep(db, map, { tenant: 'acme' });
const m = sweep.metrics;

console.log('\nrun_trust_sweep:');
console.log(JSON.stringify(m, null, 2));
console.log('\nanomalies:');
sweep.anomalies.forEach((a) => console.log('  - ' + a));

console.log('\nassertions:');
check('2 tenants, 1 alive', () => { assert.equal(m.tenants_total, 2); assert.equal(m.tenants_alive, 1); });
check('21 delivered, 1 missed, 1 blocked', () => {
  assert.equal(m.duty_runs_delivered, 21); assert.equal(m.duty_runs_missed, 1); assert.equal(m.duty_runs_blocked, 1);
});
check('delivery ratio ~91.3%', () => assert.equal(m.duty_delivery_ratio, 91.3));
check('6 decisions, 3 graded, 2 hits', () => {
  assert.equal(m.decisions_total, 6); assert.equal(m.decisions_graded, 3); assert.equal(m.grade_hits, 2);
});
check('15 actions, some verified outcomes', () => { assert.equal(m.actions_total, 15); assert.ok(m.verified_outcomes > 0); });
check('7-day signals present (miss + expired approval + validation fail)', () => {
  assert.equal(m.misses_7d, 1); assert.equal(m.approvals_expired_7d, 1); assert.ok(m.validation_fails_7d >= 1);
});
check('anomalies surfaced (ratio + miss + expired + pending grades)', () => assert.ok(sweep.anomalies.length >= 3));
check('per-tenant slice for acme', () => { assert.equal(sweep.per_tenant.tenant, 'acme'); assert.ok(sweep.per_tenant.actions > 0); });

const conf = await checkConformance(db, map, {});
check('conformance summary mentions ALIVE', () => assert.match(conf.summary, /ALIVE/));

const grades = await getGrades(db, map);
check('grades report carries sample size', () => assert.match(grades.note, /n=3/));

const trace = await traceAction(db, map, { action_id: 'act-1001' });
console.log('\ntrace_action act-1001:\n  ' + trace.chain);
check('trace reaches verified outcome + graded', () => {
  assert.match(trace.chain, /verified outcome/); assert.match(trace.chain, /graded/);
});

const vMatch = await verifyClaim(db, map, { metric: 'tenants_alive', value: 1 });
const vMiss = await verifyClaim(db, map, { metric: 'duty_delivery_ratio', value: '99.9%' });
check('verify_claim MATCH on true metric', () => assert.equal(vMatch.verdict, 'MATCH'));
check('verify_claim MISMATCH on false claim', () => assert.equal(vMiss.verdict, 'MISMATCH'));

console.log('\nread-only enforcement (adversarial):');
for (const bad of [
  'INSERT INTO roles VALUES (1)',
  'SELECT 1; DROP TABLE roles',
  'UPDATE bos_config SET value=1',
  'WITH x AS (DELETE FROM roles RETURNING *) SELECT * FROM x',
  'select 1 /* ok */; delete from roles',
]) {
  check(`refuses: ${bad.slice(0, 42)}`, () => assert.throws(() => assertReadOnly(bad)));
}
check('allows a normal SELECT', () => assertReadOnly('SELECT count(*) FROM roles -- fine'));

console.log('\ngenerate_report (first 12 lines):');
const md = renderReport({ system: 'demo', sweep, mapPreset: 'reference', dialect: 'sqlite(demo)' });
console.log(md.split('\n').slice(0, 12).map((l) => '  ' + l).join('\n'));
check('report puts anomalies section in', () => assert.match(md, /Anomalies & bad news/));

console.log(`\n${failures ? '✗ ' + failures + ' failing' : '✓ all checks passed'}`);
process.exit(failures ? 1 : 0);
