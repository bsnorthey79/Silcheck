const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/loop.js');

const eq = (o) => ({ systematicCapability: 3, ptc: 100, ...o });
function check(loopRows = {}) {
  return {
    sif: { tag: 'SIF-1' },
    loop: { jbTag: 'JB-01', rows: loopRows },
    equipment: {
      pt: eq({ id: 'pt', tag: 'PT', category: 'sensor', terminals: '+ / −' }),
      ls: eq({ id: 'ls', tag: 'LS', category: 'logic', terminals: 'TX / +I', terminalsOut: 'A-B / C-D' }),
      sov: eq({ id: 'sov', tag: 'SOV', category: 'final', signal: '24 V DC', terminals: '1 / 2' }),
      act: eq({ id: 'act', tag: 'ACT', category: 'final', signal: 'Pneumatic' }),
    },
    subsystems: [
      { id: 's', name: 'Sensors', role: 'sensor', architecture: '1oo2', elements: [{ id: 'e1', equipmentId: 'pt', qty: 1 }] },
      { id: 'l', name: 'Logic', role: 'logic', architecture: '1oo1', elements: [{ id: 'e2', equipmentId: 'ls', qty: 1 }] },
      { id: 'f', name: 'Final', role: 'final', architecture: '1oo2', elements: [{ id: 'e3', equipmentId: 'sov', qty: 1 }, { id: 'e4', equipmentId: 'act', qty: 1 }] },
    ],
  };
}

test('one wiring row per channel of each electrical field device', () => {
  const m = L.buildModel(check());
  assert.equal(m.inputs.length, 2);
  assert.equal(m.outputs.length, 2);
  assert.equal(m.logic.length, 1);
  assert.deepEqual(m.inputs.map((r) => r.values.tag), ['PTA', 'PTB']);
  assert.equal(m.outputs[0].passive.length, 1); // actuator drawn, not wired
});

test('automatic terminal numbering and logic output allocation', () => {
  const m = L.buildModel(check());
  assert.deepEqual(m.rows.map((r) => r.values.jbTerms), ['1 / 2', '3 / 4', '5 / 6', '7 / 8']);
  assert.deepEqual(m.outputs.map((r) => r.values.sisTerms), ['A-B', 'C-D']);
  assert.equal(m.inputs[0].values.sisTerms, 'TX / +I');
});

test('user overrides win and defaults follow edited tags', () => {
  const m = L.buildModel(check({ 's|0|e1|0': { tag: 'PT-101A', jbTerms: '21 / 22' } }));
  assert.equal(m.inputs[0].values.tag, 'PT-101A');
  assert.equal(m.inputs[0].values.fieldCable, 'C-PT-101A');
  assert.equal(m.inputs[0].values.jbTerms, '21 / 22');
});

test('renders an SVG with every tag', () => {
  const svg = L.render(L.buildModel(check()), check());
  assert.match(svg, /^<svg/);
  for (const t of ['PTA', 'PTB', 'SOVA', 'SOVB', 'LS', 'ACTA']) assert.ok(svg.includes(t), t);
});

test('warns when more input channels than logic solver inputs, and allocates units', () => {
  const chan = (m) => m.warnings.filter((w) => /channels/.test(w));
  const m = L.buildModel(check());
  assert.equal(chan(m).length, 1);
  assert.match(chan(m)[0], /2 input channels/);
  const c = check();
  c.subsystems[1].architecture = '1oo2';
  const m2 = L.buildModel(c);
  assert.equal(chan(m2).length, 0);
  assert.deepEqual(m2.inputs.map((r) => r.logicTag), ['LSA', 'LSB']);
  assert.deepEqual(m2.outputs.map((r) => r.logicTag), ['LSA', 'LSA']);
});

test('user tags from the SIL check name the loop instances', () => {
  const c = check();
  c.subsystems[0].elements[0].tag = 'PT6151A, PT6151B';
  c.subsystems[2].elements[0].tag = 'XY6151';
  c.subsystems[1].elements[0].tag = 'PY6151';
  const m = L.buildModel(c);
  assert.deepEqual(m.inputs.map((r) => r.values.tag), ['PT6151A', 'PT6151B']);
  assert.deepEqual(m.outputs.map((r) => r.values.tag), ['XY6151A', 'XY6151B']);
  assert.equal(m.logic[0].tag, 'PY6151');
  assert.equal(m.inputs[0].values.fieldCable, 'C-PT6151A');
});

test('instrument schedule lists every item and flags missing tags', () => {
  const c = check();
  c.subsystems[0].elements[0].tag = 'PT6151';
  const m = L.buildModel(c);
  const tags = m.instruments.map((i) => i.tag);
  assert.deepEqual(tags, ['PT6151A', 'PT6151B', 'SOVA', 'ACTA', 'SOVB', 'ACTB', 'LS']);
  assert.equal(m.instruments.filter((i) => !i.tagged).length, 5);
  assert.ok(m.warnings.some((w) => /no tag number/.test(w)));
});
