/*
 * SilCheck loop drawing
 *
 * Builds a loop model (one wiring row per electrical field device) from a
 * SIL check and draws an ISA-5.4 style loop diagram as SVG:
 *   FIELD | JUNCTION BOX | MARSHALLING | SIS
 *
 * Every wiring value has a default (from the equipment's terminal data and
 * automatic numbering) which the user can override in check.loop.rows.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SilLoop = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SIGNALS = ['4-20 mA', 'mA / V', 'Discrete', '24 V DC', 'Relay contact', 'Logic', 'Pneumatic', 'Mechanical', 'Other'];
  const NON_ELECTRICAL = ['Pneumatic', 'Mechanical'];
  const ARCH_N = { '1oo1': 1, '1oo2': 2, '2oo2': 2, '1oo3': 3, '2oo3': 3, '3oo3': 3 };
  const ROW_FIELDS = ['tag', 'chainTags', 'devTerms', 'fieldCable', 'fieldCores', 'jbTerms', 'mcCable', 'mcCores', 'marshTerms', 'sisTerms'];

  function defaultSignal(eq) {
    if (eq.signal) return eq.signal;
    return { sensor: '4-20 mA', final: '24 V DC', logic: 'Logic', other: '4-20 mA' }[eq.category] || 'Other';
  }
  const isElectrical = (eq) => !NON_ELECTRICAL.includes(defaultSignal(eq));
  const splitTerms = (s) => String(s || '').split('/').map((t) => t.trim()).filter(Boolean);
  const letter = (i) => String.fromCharCode(65 + i);

  /**
   * Tag for one instance of an element: the user's tag(s) from the SIL check
   * (comma-separated, one per channel/quantity, in order), else the
   * equipment tag with a channel letter / number.
   */
  function instanceTag(el, eq, n, ch, qty, q) {
    const user = String(el.tag || '').split(',').map((t) => t.trim()).filter(Boolean);
    const idx = ch * qty + q;
    // One tag for several instances: add channel letter / number to it
    if (user.length === 1 && (n > 1 || qty > 1)) return user[0] + (n > 1 ? letter(ch) : '') + (qty > 1 ? '-' + (q + 1) : '');
    if (user[idx]) return user[idx];
    return eq.tag + (n > 1 ? letter(ch) : '') + (qty > 1 ? '-' + (q + 1) : '');
  }

  function newLoop() {
    return { drawingNo: '', revision: '', jbTag: 'JB-01', marshTag: 'MC-01', sisTag: 'SIS-01', rows: {} };
  }

  /**
   * check: the SIL check; equipment lookup uses check.equipment, with
   * `fallback(id)` (library) used for terminal data missing from old files.
   */
  function buildModel(check, fallback) {
    const loop = { ...newLoop(), ...(check.loop || {}) };
    loop.rows = loop.rows || {};
    const eqOf = (id) => {
      const snap = check.equipment[id];
      if (!snap) return null;
      const lib = fallback ? fallback(id) : null;
      if (lib) {
        const merged = { ...snap };
        for (const f of ['signal', 'terminals', 'terminalsOut']) if (!merged[f] && lib[f]) merged[f] = lib[f];
        return merged;
      }
      return snap;
    };

    const logic = [];
    const inputs = [];
    const outputs = [];

    for (const ss of check.subsystems) {
      const n = ARCH_N[ss.architecture] || 1;
      const items = ss.elements.map((el) => ({ el, eq: eqOf(el.equipmentId) })).filter((x) => x.eq);
      if (ss.role === 'logic') {
        for (let ch = 0; ch < n; ch++) {
          for (const { el, eq } of items) {
            const qty = Math.max(1, parseInt(el.qty, 10) || 1);
            for (let q = 0; q < qty; q++) {
              logic.push({ el, eq, tag: instanceTag(el, eq, n, ch, qty, q), sub: ss.name, voting: ss.architecture });
            }
          }
        }
        continue;
      }
      const target = ss.role === 'final' ? outputs : inputs;
      for (let ch = 0; ch < n; ch++) {
        const field = [];
        const marsh = [];
        const sis = [];
        for (const { el, eq } of items) {
          const qty = Math.max(1, parseInt(el.qty, 10) || 1);
          for (let q = 0; q < qty; q++) {
            const inst = { el, eq, q, ch, defaultTag: instanceTag(el, eq, n, ch, qty, q) };
            if (eq.category === 'other') marsh.push(inst);
            else if (eq.category === 'logic') sis.push(inst);
            else field.push(inst);
          }
        }
        const wired = field.filter((f) => isElectrical(f.eq));
        const passive = field.filter((f) => !isElectrical(f.eq));
        if (!wired.length && !marsh.length && !sis.length && !passive.length) continue;
        const wiredRows = wired.length ? wired : [null];
        wiredRows.forEach((dev, wi) => {
          const key = dev ? `${ss.id}|${ch}|${dev.el.id}|${dev.q}` : `${ss.id}|${ch}|none`;
          target.push({
            key,
            subsystem: ss.name,
            subId: ss.id,
            role: ss.role,
            channel: n > 1 ? letter(ch) : '',
            device: dev,
            passive: wi === 0 ? passive : [],
            marsh: wi === 0 ? marsh : [],
            sisDevices: wi === 0 ? sis : [],
          });
        });
      }
    }

    // Default wiring values, numbered across the whole loop
    let jb = 0, mc = 0, mcCore = 0, outIdx = 0;
    const firstLogic = logic[0] && logic[0].eq;
    const lastLogic = logic.length ? logic[logic.length - 1].eq : null;
    const outGroups = lastLogic ? splitTerms(lastLogic.terminalsOut) : [];
    // Logic solver units that take the inputs (first item) and drive the
    // outputs (last item) – one per channel / quantity
    const inUnits = firstLogic ? logic.filter((l) => l.eq.id === firstLogic.id) : [];
    const outUnits = lastLogic ? logic.filter((l) => l.eq.id === lastLogic.id) : [];
    const warnings = [];
    if (inUnits.length && inputs.length > inUnits.length) {
      warnings.push(`${inputs.length} input channels are wired to ${inUnits.length} × ${firstLogic.tag}, which takes one input each. Add logic solver channels (e.g. set the logic solver voting to match the sensors) or edit the SIS terminals.`);
    }
    const outCapacity = outUnits.length * Math.max(1, outGroups.length);
    if (outUnits.length && outGroups.length && outputs.length > outCapacity) {
      warnings.push(`${outputs.length} output channels but ${outUnits.length} × ${lastLogic.tag} provides ${outCapacity} output${outCapacity === 1 ? '' : 's'} (${lastLogic.terminalsOut}).`);
    }
    const all = [...inputs, ...outputs];
    let inIdx = 0;
    for (const row of all) {
      const dev = row.device;
      const devTermsDefault = dev ? (dev.eq.terminals || '+ / −') : '+ / −';
      const ov = loop.rows[row.key] || {};
      const devTerms = ov.devTerms || devTermsDefault;
      const wires = Math.max(2, splitTerms(devTerms).length);
      const range = (start) => Array.from({ length: wires }, (_, i) => start + i + 1).join(' / ');
      let sisDefault = '';
      if (row.role === 'final') {
        sisDefault = outGroups.length ? outGroups[outIdx % outGroups.length] : 'DO ' + (outIdx + 1);
        const unit = outUnits.length ? outUnits[Math.floor(outIdx / Math.max(1, outGroups.length)) % outUnits.length] : null;
        row.logicTag = unit ? unit.tag : '';
        outIdx++;
      } else {
        sisDefault = firstLogic && firstLogic.terminals ? firstLogic.terminals : 'AI ' + (inIdx + 1);
        const unit = inUnits.length ? inUnits[inIdx % inUnits.length] : null;
        row.logicTag = unit ? unit.tag : '';
        inIdx++;
      }
      const tag = ov.tag || (dev ? dev.defaultTag : row.subsystem);
      const d = {
        tag: dev ? dev.defaultTag : row.subsystem,
        devTerms: devTermsDefault,
        fieldCable: 'C-' + tag,
        fieldCores: Array.from({ length: wires }, (_, i) => i + 1).join(' / '),
        jbTerms: range(jb),
        mcCable: 'C-' + (loop.jbTag || 'JB-01'),
        mcCores: range(mcCore),
        marshTerms: range(mc),
        sisTerms: sisDefault,
        chainTags: row.passive.map((p) => p.defaultTag).join(', '),
      };
      jb += wires; mc += wires; mcCore += wires;
      row.wires = wires;
      row.defaults = d;
      row.values = {};
      for (const f of ROW_FIELDS) row.values[f] = ov[f] || d[f];
    }

    // Instrument schedule – every tagged item on the drawing
    const instruments = [];
    const make = (eq) => [eq.manufacturer, eq.model].filter(Boolean).join(' ');
    for (const row of all) {
      const ov = loop.rows[row.key] || {};
      const loopName = row.subsystem + (row.channel ? ' ' + row.channel : '');
      if (row.device) instruments.push({ tag: row.values.tag, eq: row.device.eq, location: 'Field', loop: loopName, tagged: !!(ov.tag || row.device.el.tag) });
      const chain = String(row.values.chainTags || '').split(',').map((t) => t.trim());
      row.passive.forEach((p, i) => instruments.push({ tag: chain[i] || p.defaultTag, eq: p.eq, location: 'Field', loop: loopName, tagged: !!(ov.chainTags || p.el.tag) }));
      row.marsh.forEach((m) => instruments.push({ tag: m.defaultTag, eq: m.eq, location: 'Marshalling', loop: loopName, tagged: !!m.el.tag }));
      row.sisDevices.forEach((m) => instruments.push({ tag: m.defaultTag, eq: m.eq, location: 'SIS', loop: loopName, tagged: !!m.el.tag }));
    }
    logic.forEach((l) => instruments.push({ tag: l.tag, eq: l.eq, location: 'SIS', loop: l.sub + (l.voting !== '1oo1' ? ' ' + l.voting : ''), tagged: !!l.el.tag }));
    for (const i of instruments) { i.description = i.eq.name || ''; i.make = make(i.eq); i.signal = defaultSignal(i.eq); }
    const untagged = instruments.filter((i) => !i.tagged);
    if (untagged.length) {
      warnings.push(`${untagged.length} item${untagged.length === 1 ? ' has' : 's have'} no tag number (${untagged.map((i) => i.eq.tag).slice(0, 4).join(', ')}${untagged.length > 4 ? '…' : ''}) – enter tags in the SIL check Tag boxes.`);
    }

    return { loop, inputs, outputs, logic, rows: all, warnings, instruments };
  }

  // ---------------------------------------------------------------------------
  // SVG drawing
  // ---------------------------------------------------------------------------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const COL = { field: [0, 560], jb: [560, 800], marsh: [800, 1110], sis: [1110, 1640] };
  const W = 1640;
  const ROW_H = 96;
  const HEAD = 70;

  function text(x, y, s, o = {}) {
    const a = [`x="${x}"`, `y="${y}"`, `font-size="${o.size || 11}"`];
    if (o.anchor) a.push(`text-anchor="${o.anchor}"`);
    if (o.weight) a.push(`font-weight="${o.weight}"`);
    if (o.fill) a.push(`fill="${o.fill}"`);
    return `<text ${a.join(' ')}>${esc(s)}</text>`;
  }

  // ISA instrument bubble: field mounted = plain circle
  function bubble(cx, cy, tag) {
    const m = String(tag).match(/^([A-Za-z]+)[-\s]?(.*)$/);
    const top = m && m[2] ? m[1] : tag;
    const bot = m && m[2] ? m[2] : '';
    return `<circle cx="${cx}" cy="${cy}" r="27" fill="#fff" stroke="#111" stroke-width="1.4"/>` +
      (bot
        ? text(cx, cy - 3, top, { anchor: 'middle', size: 11, weight: 700 }) + text(cx, cy + 12, bot, { anchor: 'middle', size: 10 })
        : text(cx, cy + 4, top, { anchor: 'middle', size: 10, weight: 700 }));
  }

  // ISA programmable logic / logic solver symbol: diamond inside a square
  function logicSymbol(cx, cy, tag) {
    const m = String(tag).match(/^([A-Za-z]+)[-\s]?(.*)$/);
    const top = m && m[2] ? m[1] : tag;
    const bot = m && m[2] ? m[2] : '';
    return `<rect x="${cx - 26}" y="${cy - 26}" width="52" height="52" fill="#fff" stroke="#111" stroke-width="1.4"/>` +
      `<path d="M${cx} ${cy - 26} L${cx + 26} ${cy} L${cx} ${cy + 26} L${cx - 26} ${cy} Z" fill="none" stroke="#111" stroke-width="1"/>` +
      `<line x1="${cx - 26}" y1="${cy}" x2="${cx + 26}" y2="${cy}" stroke="#111" stroke-width="1"/>` +
      (bot
        ? text(cx, cy - 4, top, { anchor: 'middle', size: 10, weight: 700 }) + text(cx, cy + 12, bot, { anchor: 'middle', size: 9.5 })
        : text(cx, cy + 4, top, { anchor: 'middle', size: 9, weight: 700 }));
  }

  // Solenoid valve symbol (box with S) for discrete/24 V outputs
  function solenoid(cx, cy, tag) {
    return `<rect x="${cx - 18}" y="${cy - 14}" width="36" height="28" fill="#fff" stroke="#111" stroke-width="1.4"/>` +
      text(cx, cy + 5, 'S', { anchor: 'middle', size: 14, weight: 700 }) +
      text(cx, cy + 30, tag, { anchor: 'middle', size: 10, weight: 700 });
  }

  function actuator(cx, cy, tag) {
    // spring-return diaphragm/piston: dome over stem
    return `<path d="M${cx - 22} ${cy + 4} Q ${cx} ${cy - 26} ${cx + 22} ${cy + 4} Z" fill="#fff" stroke="#111" stroke-width="1.4"/>` +
      `<line x1="${cx}" y1="${cy + 4}" x2="${cx}" y2="${cy + 22}" stroke="#111" stroke-width="1.4"/>` +
      text(cx, cy - 16, tag, { anchor: 'middle', size: 10, weight: 700 });
  }

  function valveBody(cx, cy, tag) {
    return `<path d="M${cx - 20} ${cy - 11} L${cx + 20} ${cy + 11} L${cx + 20} ${cy - 11} L${cx - 20} ${cy + 11} Z" fill="#fff" stroke="#111" stroke-width="1.4"/>` +
      text(cx, cy + 26, tag, { anchor: 'middle', size: 10, weight: 700 });
  }

  function genericBox(x, y, w, h, title, sub) {
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#111" stroke-width="1.2"/>` +
      text(x + w / 2, y + h / 2 - (sub ? 2 : -4), title, { anchor: 'middle', size: 10, weight: 700 }) +
      (sub ? text(x + w / 2, y + h / 2 + 11, sub, { anchor: 'middle', size: 9, fill: '#444' }) : '');
  }

  // Terminal strip: box with one cell per wire
  function strip(x, yc, wires, terms, label, w = 34) {
    let t = splitTerms(terms);
    if (t.length === 1 && wires > 1 && /-/.test(t[0])) t = t[0].split('-').map((x) => x.trim());
    const cellH = 14;
    const h = wires * cellH;
    const y0 = yc - h / 2;
    let s = `<rect x="${x}" y="${y0}" width="${w}" height="${h}" fill="#fff" stroke="#111" stroke-width="1"/>`;
    for (let i = 0; i < wires; i++) {
      if (i) s += `<line x1="${x}" y1="${y0 + i * cellH}" x2="${x + w}" y2="${y0 + i * cellH}" stroke="#111" stroke-width="0.8"/>`;
      s += text(x + w / 2, y0 + i * cellH + 10.5, t[i] ?? '', { anchor: 'middle', size: 9 });
    }
    if (label) s += text(x + w / 2, y0 - 4, label, { anchor: 'middle', size: 8.5, fill: '#444' });
    return s;
  }

  function wireYs(yc, wires) {
    const cellH = 14;
    const y0 = yc - (wires * cellH) / 2;
    return Array.from({ length: wires }, (_, i) => y0 + i * cellH + 7);
  }

  function wires(x1, x2, ys, opts = {}) {
    let s = ys.map((y) => `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#111" stroke-width="1"/>`).join('');
    if (opts.label) s += text((x1 + x2) / 2, ys[0] - 6, opts.label, { anchor: 'middle', size: 9.5, weight: 600 });
    if (opts.cores) {
      const cores = splitTerms(opts.cores);
      ys.forEach((y, i) => { if (cores[i]) s += text(x2 - 6, y - 2, cores[i], { anchor: 'end', size: 8, fill: '#555' }); });
    }
    return s;
  }

  function pneumatic(x1, x2, y) {
    let s = `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#111" stroke-width="1"/>`;
    // ISA pneumatic signal: pairs of short diagonal slashes
    const step = 26;
    for (let x = Math.min(x1, x2) + 14; x < Math.max(x1, x2) - 8; x += step) {
      s += `<line x1="${x - 3}" y1="${y + 5}" x2="${x + 1}" y2="${y - 5}" stroke="#111" stroke-width="1"/>`;
      s += `<line x1="${x + 3}" y1="${y + 5}" x2="${x + 7}" y2="${y - 5}" stroke="#111" stroke-width="1"/>`;
    }
    return s;
  }

  function render(model, check, opts = {}) {
    const { loop, inputs, outputs, logic } = model;
    const sif = check.sif || {};
    const sections = [];
    if (inputs.length) sections.push({ title: 'INPUTS', rows: inputs });
    if (outputs.length) sections.push({ title: 'OUTPUTS', rows: outputs });
    const nRows = inputs.length + outputs.length;
    const bodyH = Math.max(Math.max(1, nRows) * ROW_H + sections.length * 22 + 20, Math.min(logic.length, 8) * 62 + 80);
    const TITLE_H = 112;
    const instruments = model.instruments || [];
    const SCHED_ROW = 16;
    const SCHED_H = instruments.length ? 34 + Math.ceil(instruments.length / 2) * SCHED_ROW + 8 : 0;
    const H = HEAD + bodyH + SCHED_H + TITLE_H;
    let s = '';

    // Frame and column headings
    s += `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" fill="#fff" stroke="#111" stroke-width="2"/>`;
    const heads = [
      ['FIELD', COL.field],
      [`JUNCTION BOX ${loop.jbTag || ''}`, COL.jb],
      [`MARSHALLING ${loop.marshTag || ''}`, COL.marsh],
      [`SIS ${loop.sisTag || ''}`, COL.sis],
    ];
    s += `<line x1="0" y1="${HEAD}" x2="${W}" y2="${HEAD}" stroke="#111" stroke-width="1.5"/>`;
    for (const [label, [x0, x1]] of heads) {
      s += text((x0 + x1) / 2, 30, label.trim(), { anchor: 'middle', size: 14, weight: 700 });
      if (x0 > 0) s += `<line x1="${x0}" y1="0" x2="${x0}" y2="${HEAD + bodyH}" stroke="#111" stroke-width="1.2" stroke-dasharray="${x0 === COL.sis[0] ? '0' : '6 4'}"/>`;
    }
    s += text(W / 2, 54, `Loop diagram – ${sif.tag || 'SIF'}${sif.description ? ' – ' + sif.description : ''}`, { anchor: 'middle', size: 11, fill: '#444' });

    // Logic solver block, spanning the body
    const lx = COL.sis[0] + 200;
    const lw = COL.sis[1] - lx - 24;
    const ly = HEAD + 18;
    const lh = bodyH - 36;
    s += `<rect x="${lx}" y="${ly}" width="${lw}" height="${lh}" fill="#f7f7f7" stroke="#111" stroke-width="1.4"/>`;
    s += text(lx + 10, ly + 18, 'LOGIC SOLVER', { size: 11, weight: 700 });
    let iy = ly + 34;
    if (!logic.length) s += text(lx + 10, iy + 10, 'No logic solver equipment selected', { size: 10, fill: '#666' });
    const maxUnits = Math.max(1, Math.floor((lh - 40) / 62));
    logic.slice(0, maxUnits).forEach((item, i) => {
      const cy = iy + 30;
      if (i) s += `<line x1="${lx + 37}" y1="${iy - 6}" x2="${lx + 37}" y2="${iy + 4}" stroke="#111" stroke-width="1"/>`;
      s += logicSymbol(lx + 37, cy, item.tag);
      s += text(lx + 74, cy - 12, item.tag, { size: 11, weight: 700 });
      s += text(lx + 74, cy + 1, (item.eq.name || '').slice(0, 46), { size: 9, fill: '#333' });
      const io = [item.eq.terminals && 'In: ' + item.eq.terminals, item.eq.terminalsOut && 'Out: ' + item.eq.terminalsOut].filter(Boolean).join('   ');
      if (io) s += text(lx + 74, cy + 14, io.slice(0, 52), { size: 8.5, fill: '#555' });
      iy += 62;
    });
    if (logic.length > maxUnits) s += text(lx + 10, ly + lh - 8, `+ ${logic.length - maxUnits} more – see instrument schedule`, { size: 9, fill: '#666' });

    // Rows
    let y = HEAD + 20;
    for (const sec of sections) {
      s += text(10, y + 10, sec.title, { size: 10, weight: 700, fill: '#555' });
      y += 22;
      for (const row of sec.rows) {
        const yc = y + ROW_H / 2 - 6;
        const v = row.values;
        const ys = wireYs(yc, row.wires);
        const devX = COL.field[1] - 70;
        const jbX = COL.jb[0] + 103;
        const mX = COL.marsh[0] + 30;
        const sX = COL.sis[0] + 70;

        // Field device
        const dev = row.device;
        if (dev) {
          const sig = defaultSignal(dev.eq);
          s += sig === '24 V DC' || sig === 'Discrete' || sig === 'Relay contact' ? solenoid(devX, yc, v.tag) : bubble(devX, yc, v.tag);
          s += strip(devX + 34, yc, row.wires, v.devTerms, '');
        }
        // Passive chain (actuator, valve…) to the left of the wired device
        let px = devX - 90;
        let prevX = dev ? devX - 20 : null;
        const chain = String(v.chainTags || '').split(',').map((t) => t.trim());
        for (const [pi, p] of row.passive.entries()) {
          const sig = defaultSignal(p.eq);
          const ptag = chain[pi] || p.defaultTag;
          if (prevX != null) s += sig === 'Pneumatic' ? pneumatic(px + 24, prevX, yc) : `<line x1="${px + 22}" y1="${yc}" x2="${prevX}" y2="${yc}" stroke="#111" stroke-width="1" stroke-dasharray="3 3"/>`;
          s += sig === 'Pneumatic' ? actuator(px, yc + 4, ptag) : sig === 'Mechanical' ? valveBody(px, yc, ptag) : genericBox(px - 30, yc - 14, 60, 28, ptag);
          prevX = px - 24;
          px -= 110;
        }
        if (row.passive.length && row.passive.some((p) => defaultSignal(p.eq) === 'Pneumatic')) {
          s += text(devX - 55, yc + 16, 'AIR', { anchor: 'middle', size: 8, fill: '#555' });
        }

        // Field cable to JB
        if (dev) s += wires(devX + 68, jbX, ys, { label: v.fieldCable, cores: v.fieldCores });
        s += strip(jbX, yc, row.wires, v.jbTerms, loop.jbTag);
        // Multicore to marshalling
        s += wires(jbX + 34, mX, ys, { label: v.mcCable, cores: v.mcCores });
        s += strip(mX, yc, row.wires, v.marshTerms, loop.marshTag);
        // Marshalling devices (barriers, isolators, interposing relays)
        let x = mX + 34;
        for (const m of row.marsh) {
          s += wires(x, x + 24, ys);
          const bw = 120;
          s += genericBox(x + 24, yc - 20, bw, 40, m.defaultTag, [m.eq.terminals, m.eq.terminalsOut].filter(Boolean).join(' → ').slice(0, 26));
          x += 24 + bw;
        }
        // To SIS terminals and logic solver
        s += wires(x, sX, ys);
        const sw = 64;
        s += strip(sX, yc, row.wires, v.sisTerms, row.logicTag || loop.sisTag, sw);
        s += ys.map((wy, i) => row.role === 'final'
          ? `<line x1="${lx}" y1="${wy}" x2="${sX + sw}" y2="${wy}" stroke="#111" stroke-width="1"${i === 0 ? ' marker-end="url(#arr)"' : ''}/>`
          : `<line x1="${sX + sw}" y1="${wy}" x2="${lx}" y2="${wy}" stroke="#111" stroke-width="1"${i === 0 ? ' marker-end="url(#arr)"' : ''}/>`).join('');
        // Row caption
        s += text(10, y + ROW_H - 10, `${row.subsystem}${row.channel ? ' ch ' + row.channel : ''}${dev ? ' – ' + (dev.eq.name || '').slice(0, 60) : ''}`, { size: 8.5, fill: '#666' });
        s += `<line x1="0" y1="${y + ROW_H}" x2="${COL.sis[0]}" y2="${y + ROW_H}" stroke="#ddd" stroke-width="0.8"/>`;
        y += ROW_H;
      }
    }
    (model.warnings || []).forEach((w, i) => {
      s += text(COL.field[0] + 10, HEAD + bodyH - 10 - i * 14, '⚠ ' + w, { size: 10, weight: 700, fill: '#b3261e' });
    });
    if (!nRows) s += text(COL.field[1] / 2, HEAD + 60, 'Add sensors and final elements to the SIL check to draw the loop.', { anchor: 'middle', size: 13, fill: '#666' });

    // Instrument schedule (two columns of entries)
    if (SCHED_H) {
      const sy = HEAD + bodyH;
      s += `<line x1="0" y1="${sy}" x2="${W}" y2="${sy}" stroke="#111" stroke-width="1.5"/>`;
      s += text(10, sy + 16, 'INSTRUMENT SCHEDULE', { size: 10, weight: 700 });
      const half = Math.ceil(instruments.length / 2);
      const colX = [0, W / 2];
      const cols = [[0, 'Tag'], [120, 'Description'], [470, 'Manufacturer / model'], [700, 'Location']];
      colX.forEach((cx) => cols.forEach(([dx, h]) => { s += text(cx + 10 + dx, sy + 30, h, { size: 8.5, fill: '#555', weight: 700 }); }));
      s += `<line x1="${W / 2}" y1="${sy + 20}" x2="${W / 2}" y2="${sy + SCHED_H - 4}" stroke="#bbb" stroke-width="0.8"/>`;
      instruments.forEach((it, i) => {
        const cx = colX[i < half ? 0 : 1];
        const ry = sy + 46 + (i % half) * SCHED_ROW;
        s += text(cx + 10, ry, it.tag + (it.tagged ? '' : ' ?'), { size: 10, weight: 700, fill: it.tagged ? '#111' : '#b3261e' });
        s += text(cx + 130, ry, it.description.slice(0, 54), { size: 9 });
        s += text(cx + 480, ry, it.make.slice(0, 34), { size: 9, fill: '#333' });
        s += text(cx + 710, ry, it.location, { size: 9, fill: '#333' });
      });
    }

    // Title block
    const ty = H - TITLE_H;
    s += `<line x1="0" y1="${ty}" x2="${W}" y2="${ty}" stroke="#111" stroke-width="1.5"/>`;
    const cells = [
      ['Title', `${sif.tag || 'SIF'} loop diagram${sif.description ? ' – ' + sif.description : ''}`, 0, 760],
      ['Drawing no.', loop.drawingNo || '', 760, 1060],
      ['Rev', loop.revision || sif.revision || '', 1060, 1160],
      ['Date', sif.date || '', 1160, 1300],
      ['Drawn', sif.preparedBy || '', 1300, 1470],
      ['Checked', sif.checkedBy || '', 1470, W],
    ];
    for (const [k, val, x0, x1] of cells) {
      if (x0) s += `<line x1="${x0}" y1="${ty}" x2="${x0}" y2="${ty + 56}" stroke="#111" stroke-width="1"/>`;
      s += text(x0 + 8, ty + 16, k, { size: 9, fill: '#555' });
      s += text(x0 + 8, ty + 40, String(val).slice(0, Math.floor((x1 - x0) / 7.5)), { size: 13, weight: 700 });
    }
    s += `<line x1="0" y1="${ty + 56}" x2="${W}" y2="${ty + 56}" stroke="#111" stroke-width="1"/>`;
    s += text(8, ty + 74, `Target SIL ${sif.targetSil || '–'} · ${sif.docNo ? 'SIL verification ' + sif.docNo + ' · ' : ''}Generated by SilCheck`, { size: 9.5, fill: '#333' });
    s += text(8, ty + 92, 'Default terminal designations are taken from manufacturer data and automatic numbering – verify against the manufacturer wiring diagrams and site drawings before use.', { size: 9.5, fill: '#333' });
    s += text(W - 10, ty + 92, 'ISA-5.4 style', { anchor: 'end', size: 9, fill: '#777' });

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${opts.width || W}" font-family="Arial, Helvetica, sans-serif" class="loop-svg">
      <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z" fill="#111"/></marker></defs>
      ${s}</svg>`;
  }

  return { instanceTag, SIGNALS, NON_ELECTRICAL, ROW_FIELDS, newLoop, buildModel, render, defaultSignal, isElectrical };
});
