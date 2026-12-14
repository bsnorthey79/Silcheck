// Run with: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../js/calc.js');

const close = (a, b, rel = 1e-9) =>
  assert.ok(Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b)), `${a} != ${b}`);

const eq = (o) => ({ id: 'x', tag: 'X', systematicCapability: 3, ptc: 100, elementType: 'B', ...o });

test('SIL bands', () => {
  assert.equal(C.silFromPfd(5e-2), 1);
  assert.equal(C.silFromPfd(5e-3), 2);
  assert.equal(C.silFromPfd(5e-4), 3);
  assert.equal(C.silFromPfd(5e-5), 4);
  assert.equal(C.silFromPfd(0.2), 0);
  assert.equal(C.silFromPfh(5e-6), 1);
  assert.equal(C.silFromPfh(5e-9), 4);
});

test('1oo1 PFDavg matches hand calculation', () => {
  // lambdaDU = 100 FIT, T1 = 8760 h, MRT = 8 h -> 1e-7 * (4380 + 8)
  const pfd = C.pfdavg('1oo1', { du: 1e-7, dd: 0, T1: 8760, MTTR: 8, MRT: 8, beta: 0, betaD: 0 });
  close(pfd, 1e-7 * 4388);
});

test('1oo1 with DD rate uses MTTR for detected failures', () => {
  const pfd = C.pfdavg('1oo1', { du: 1e-7, dd: 1e-6, T1: 8760, MTTR: 8, MRT: 8, beta: 0, betaD: 0 });
  close(pfd, 1e-7 * (4380 + 8) + 1e-6 * 8);
});

test('1oo2 with zero DD reduces to textbook form', () => {
  const du = 2e-6, T1 = 8760, beta = 0.1;
  const p = { du, dd: 0, T1, MTTR: 0, MRT: 0, beta, betaD: 0.05 };
  const expected = 2 * ((1 - beta) * du) ** 2 * (T1 / 2) * (T1 / 3) + beta * du * (T1 / 2);
  close(C.pfdavg('1oo2', p), expected);
  // equivalent to ((1-b) du T1)^2 / 3 + b du T1 / 2
  close(C.pfdavg('1oo2', p), ((1 - beta) * du * T1) ** 2 / 3 + (beta * du * T1) / 2);
});

test('2oo3 is 3x the independent term of 1oo2', () => {
  const p = { du: 2e-6, dd: 0, T1: 8760, MTTR: 0, MRT: 0, beta: 0, betaD: 0 };
  close(C.pfdavg('2oo3', p), 3 * C.pfdavg('1oo2', p));
});

test('redundancy ordering for PFDavg', () => {
  const p = { du: 1e-6, dd: 1e-6, T1: 8760, MTTR: 8, MRT: 8, beta: 0.05, betaD: 0.025 };
  const r = Object.fromEntries(['1oo1', '1oo2', '2oo2', '1oo3', '2oo3', '3oo3'].map((a) => [a, C.pfdavg(a, p)]));
  assert.ok(r['1oo3'] < r['1oo2']);
  assert.ok(r['1oo2'] < r['2oo3']);
  assert.ok(r['2oo3'] < r['1oo1']);
  assert.ok(r['1oo1'] < r['2oo2']);
  assert.ok(r['2oo2'] < r['3oo3']);
});

test('PFH 1oo1 equals lambdaDU', () => {
  close(C.pfh('1oo1', { du: 3e-7, dd: 1e-6, T1: 8760, MTTR: 8, MRT: 8, beta: 0.1, betaD: 0.05 }), 3e-7);
});

test('61511 Table 6 architectural limits', () => {
  assert.equal(C.archSil61511(0, 'low'), 2);
  assert.equal(C.archSil61511(1, 'low'), 3);
  assert.equal(C.archSil61511(2, 'low'), 4);
  assert.equal(C.archSil61511(0, 'high'), 1);
  assert.equal(C.archSil61511(1, 'high'), 3);
});

test('61508 Route 1H tables', () => {
  assert.equal(C.archSilRoute1H(0, 0.5, 'B'), 0);
  assert.equal(C.archSilRoute1H(0, 0.5, 'A'), 1);
  assert.equal(C.archSilRoute1H(0, 0.95, 'B'), 2);
  assert.equal(C.archSilRoute1H(1, 0.95, 'B'), 3);
  assert.equal(C.archSilRoute1H(0, 0.995, 'B'), 3);
  assert.equal(C.archSilRoute1H(1, 0.7, 'A'), 3);
});

test('certified single-unit SIL overrides SFF/HFT tables', () => {
  const relay = eq({ lambdaDU: 2.31, archSilCert: 3, systematicCapability: 3 });
  const sub = { name: 'R', architecture: '1oo1', elements: [{ equipment: relay }], proofTestMonths: 12 };
  assert.equal(C.evaluateSubsystem(sub, 'low', 'route1h').archSil, 3);
  assert.equal(C.evaluateSubsystem(sub, 'low', '61511').archSil, 3);
  const plain = { ...sub, elements: [{ equipment: eq({ lambdaDU: 2.31 }) }] };
  assert.equal(C.evaluateSubsystem(plain, 'low', 'route1h').archSil, 0);
});

test('SFF computed from rates or taken from stated value', () => {
  close(C.equipmentSff(eq({ lambdaDU: 10, lambdaDD: 40, lambdaSU: 25, lambdaSD: 25 })), 0.9);
  close(C.equipmentSff(eq({ sff: 92 })), 0.92);
});

test('channel sums series elements and quantities', () => {
  const r = C.channelRates([
    { equipment: eq({ lambdaDU: 100, lambdaDD: 200 }), qty: 1 },
    { equipment: eq({ lambdaDU: 50, lambdaDD: 0 }), qty: 2 },
  ]);
  close(r.du, 200e-9);
  close(r.dd, 200e-9);
});

test('imperfect proof test raises PFD for 1oo1 exactly via effective T1', () => {
  const base = { name: 'S', architecture: '1oo1', proofTestMonths: 12, mttrHours: 0, mrtHours: 0, missionYears: 10 };
  const perfect = C.evaluateSubsystem({ ...base, elements: [{ equipment: eq({ lambdaDU: 100, ptc: 100 }) }] }, 'low', '61511');
  const partial = C.evaluateSubsystem({ ...base, elements: [{ equipment: eq({ lambdaDU: 100, ptc: 90 }) }] }, 'low', '61511');
  close(perfect.value, 100e-9 * 8760 / 2);
  close(partial.value, 100e-9 * (0.9 * 8760 + 0.1 * 87600) / 2);
});

test('full SIF evaluation picks the limiting SIL', () => {
  const sensor = eq({ tag: 'PT', lambdaDU: 50, lambdaDD: 300, lambdaSU: 0, lambdaSD: 200, systematicCapability: 3 });
  const ls = eq({ tag: 'LS', lambdaDU: 1, lambdaDD: 500, systematicCapability: 3 });
  const valve = eq({ tag: 'XV', lambdaDU: 500, lambdaDD: 0, systematicCapability: 2 });
  const common = { proofTestMonths: 12, mttrHours: 8, beta: 10, betaD: 5, missionYears: 20 };
  const r = C.evaluateSif({
    mode: 'low',
    archMethod: '61511',
    targetSil: 2,
    requiredRrf: 150,
    subsystems: [
      { name: 'Sensors', architecture: '1oo2', elements: [{ equipment: sensor }], ...common },
      { name: 'Logic', architecture: '1oo1', elements: [{ equipment: ls }], ...common },
      { name: 'Final', architecture: '1oo1', elements: [{ equipment: valve }], ...common },
    ],
  });
  assert.equal(r.scSil, 2);
  assert.equal(r.archSil, 2); // 1oo1 subsystems -> HFT0 -> SIL2 (low demand)
  assert.equal(r.achievedSil, Math.min(r.probSil, 2));
  assert.ok(r.total > 0 && r.rrf > 0);
  close(r.subsystems.reduce((a, s) => a + s.share, 0), 1);
  assert.equal(r.pass, r.achievedSil >= 2 && r.rrf >= 150);
});

test('element contributions sum to the total and are exact for 1oo1', () => {
  const a = eq({ lambdaDU: 100, lambdaDD: 0, ptc: 100 });
  const b = eq({ lambdaDU: 300, lambdaDD: 0, ptc: 100 });
  const common = { proofTestMonths: 12, mttrHours: 8, beta: 10, betaD: 5, missionYears: 20 };
  const r = C.evaluateSif({
    mode: 'low', targetSil: 1,
    subsystems: [
      { name: 'S', architecture: '1oo2', elements: [{ rowId: 's1', equipment: a }], ...common },
      { name: 'F', architecture: '1oo1', elements: [{ rowId: 'f1', equipment: a }, { rowId: 'f2', equipment: b, qty: 2 }], ...common },
    ],
  });
  const all = r.subsystems.flatMap((s) => s.elements);
  close(all.reduce((x, e) => x + e.share, 0), 1);
  close(all.reduce((x, e) => x + e.value, 0), r.total);
  const f = r.subsystems[1].elements;
  close(f[0].value, 100e-9 * (C.HOURS_PER_MONTH * 12 / 2 + 8));
  close(f[1].value, 2 * 300e-9 * (C.HOURS_PER_MONTH * 12 / 2 + 8));
  assert.equal(f[1].rowId, 'f2');
});

test('per-element route: 1H uses SFF tables, 2H / not stated uses HFT table', () => {
  const sub = (e) => ({ name: 'S', architecture: '1oo1', elements: [{ equipment: e }], proofTestMonths: 12 });
  // Type A, SFF 45%, Route 2H (e.g. actuator) -> SIL 2 at HFT 0 low demand
  const act = eq({ lambdaDU: 372, lambdaSU: 305, elementType: 'A', route: '2H' });
  assert.equal(C.evaluateSubsystem(sub(act), 'low', 'element').archSil, 2);
  assert.equal(C.evaluateSubsystem(sub({ ...act, route: '1H' }), 'low', 'element').archSil, 1);
  // Type B, SFF 94.8%, Route 1H -> SIL 2 at HFT 0
  const tx = eq({ lambdaDU: 58, lambdaDD: 356, lambdaSU: 698, elementType: 'B', route: '1H' });
  assert.equal(C.evaluateSubsystem(sub(tx), 'low', 'element').archSil, 2);
  // not stated -> HFT table, with a warning
  const r = C.evaluateSubsystem(sub({ ...tx, route: '' }), 'high', 'element');
  assert.equal(r.archSil, 1);
  assert.ok(r.warnings.some((w) => /no Route/.test(w)));
  // SIF default method is per element
  assert.equal(C.evaluateSif({ subsystems: [] }).archMethod, 'element');
});

test('route chosen on the SIL check row overrides the equipment route', () => {
  const act = eq({ lambdaDU: 372, lambdaSU: 305, elementType: 'A', route: '2H' });
  const sub = (route) => ({ name: 'S', architecture: '1oo1', elements: [{ equipment: act, route }], proofTestMonths: 12 });
  assert.equal(C.evaluateSubsystem(sub(''), 'low', 'element').archSil, 2);
  assert.equal(C.evaluateSubsystem(sub('1H'), 'low', 'element').archSil, 1);
  assert.equal(C.evaluateSubsystem(sub('1H'), 'low', 'element').elements[0].route, '1H');
});
