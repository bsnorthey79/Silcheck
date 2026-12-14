/* SilCheck UI */
(function () {
  'use strict';
  const C = window.SilCalc;
  const S = window.SilStore;
  const L = window.SilLoop;

  const CATEGORY_LABEL = { sensor: 'Sensor', logic: 'Logic solver', final: 'Final element', other: 'Other / interface' };
  const ROLE_ORDER = { sensor: ['sensor', 'other', 'logic', 'final'], logic: ['logic', 'other', 'sensor', 'final'], final: ['final', 'other', 'sensor', 'logic'], other: ['other', 'sensor', 'logic', 'final'] };

  const state = {
    library: S.loadLibrary(),
    check: null,
    fileName: 'Untitled',
    fileHandle: null,
    dirty: false,
    editingEqId: null,
  };

  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function sci(x, digits = 2) {
    if (x == null || !Number.isFinite(x)) return '–';
    if (x === 0) return '0';
    return x.toExponential(digits).replace('e', 'E').replace(/E([+-])(\d)$/, 'E$10$2');
  }
  const fit = (perHour) => (perHour / C.FIT).toLocaleString('en-GB', { maximumFractionDigits: 1 });
  const pct = (x, d = 1) => (x * 100).toFixed(d) + '%';
  const silText = (n) => (n == null ? '–' : n === 0 ? 'None' : 'SIL ' + n);

  function toast(msg, isError) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' error' : '');
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.hidden = true), 3500);
  }

  // In-app confirmation (browser confirm() is blocked in some embedded views)
  function ask(text, okLabel) {
    const dlg = $('#confirmDialog');
    $('#confirmText').textContent = text;
    $('#confirmOk').textContent = okLabel || 'OK';
    dlg.returnValue = '';
    dlg.showModal();
    return new Promise((resolve) => {
      dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    });
  }

  // ---------------------------------------------------------------------------
  // State helpers
  // ---------------------------------------------------------------------------
  function setCheck(check, fileName, handle) {
    check.loop = check.loop || L.newLoop();
    state.check = check;
    state.fileName = fileName || 'Untitled';
    state.fileHandle = handle || null;
    state.dirty = false;
    // Make sure any equipment in the file is available in the library
    let added = 0;
    for (const eq of Object.values(check.equipment)) {
      if (!state.library.some((l) => l.id === eq.id)) {
        state.library.push({ ...eq });
        added++;
      }
    }
    if (added) {
      S.saveLibrary(state.library);
      toast(`${added} equipment item(s) from the file were added to your library.`);
    }
    renderAll();
  }

  function markDirty() {
    state.dirty = true;
    S.saveDraft(state.check, state.fileName);
    renderTitle();
  }

  function renderTitle() {
    $('#fileName').textContent = state.fileName + (state.dirty ? ' •' : '');
    document.title = (state.dirty ? '• ' : '') + state.fileName + ' – SilCheck';
  }

  function getPath(obj, path) {
    return path.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
  }
  function setPath(obj, path, val) {
    const keys = path.split('.');
    const last = keys.pop();
    keys.reduce((o, k) => o[k], obj)[last] = val;
  }

  function libById(id) {
    return state.library.find((e) => e.id === id);
  }

  function buildSifForCalc() {
    const ch = state.check;
    return {
      ...ch.sif,
      archMethod: 'element', // architectural constraints are assessed per element
      subsystems: ch.subsystems.map((s) => ({
        ...s,
        elements: s.elements
          .map((e) => ({ rowId: e.id, userTag: e.tag || '', route: e.route || '', qty: e.qty, equipment: ch.equipment[e.equipmentId] }))
          .filter((e) => e.equipment),
      })),
    };
  }

  function calc() {
    const r = C.evaluateSif(buildSifForCalc());
    // Wiring consistency between sensors / final elements and logic solver
    try { r.warnings.push(...L.buildModel(state.check, libById).warnings); } catch (e) { /* ignore */ }
    return r;
  }

  // ---------------------------------------------------------------------------
  // Rendering – SIL check
  // ---------------------------------------------------------------------------
  function renderAll() {
    renderTitle();
    renderSifFields();
    renderSubsystems();
    renderResults();
    renderLibrary();
    renderLoop();
  }

  function renderSifFields() {
    for (const el of $$('[data-bind]')) {
      const v = getPath(state.check, el.dataset.bind);
      el.value = v ?? '';
    }
  }

  function equipmentOptions(role, selectedId) {
    const order = ROLE_ORDER[role] || ROLE_ORDER.other;
    let html = '<option value="">— select equipment —</option>';
    for (const cat of order) {
      const items = state.library.filter((e) => e.category === cat).sort((a, b) => a.tag.localeCompare(b.tag));
      if (!items.length) continue;
      html += `<optgroup label="${esc(CATEGORY_LABEL[cat])}">`;
      for (const e of items) {
        html += `<option value="${esc(e.id)}"${e.id === selectedId ? ' selected' : ''}>${esc(e.tag)} – ${esc(e.name)}</option>`;
      }
      html += '</optgroup>';
    }
    // Selected item from the file that isn't in the library any more
    if (selectedId && !libById(selectedId) && state.check.equipment[selectedId]) {
      const e = state.check.equipment[selectedId];
      html += `<optgroup label="From file only"><option value="${esc(e.id)}" selected>${esc(e.tag)} – ${esc(e.name)}</option></optgroup>`;
    }
    return html;
  }

  function renderSubsystems() {
    const ch = state.check;
    let staleCount = 0;
    const archOpts = (cur) => Object.keys(C.ARCHITECTURES).map((a) => `<option${a === cur ? ' selected' : ''}>${a}</option>`).join('');
    const roleOpts = (cur) => Object.entries(CATEGORY_LABEL).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${v}</option>`).join('');

    $('#subsystems').innerHTML = ch.subsystems.map((s, si) => {
      const rows = s.elements.map((el, ei) => {
        const snap = ch.equipment[el.equipmentId];
        const lib = libById(el.equipmentId);
        const stale = snap && lib && !S.sameCalcData(snap, lib);
        if (stale) staleCount++;
        return `
          <tr>
            <td><input class="tag-input" data-sub="${si}" data-el="${ei}" data-field="tag" value="${esc(el.tag || '')}" placeholder="${esc(tagHint(s, snap))}" autocomplete="off" spellcheck="false"></td>
            <td><select data-sub="${si}" data-el="${ei}" data-field="equipmentId">${equipmentOptions(s.role, el.equipmentId)}</select>
              ${stale ? `<div class="stale">Library data has changed since this was added. <button class="link" data-action="refresh-el" data-sub="${si}" data-el="${ei}">Update</button></div>` : ''}
              ${snap && !lib ? '<div class="stale">Not in your library – using data saved in this file.</div>' : ''}
            </td>
            <td class="num">${snap ? esc(snap.lambdaDU) : ''}</td>
            <td class="num">${snap ? esc(snap.lambdaDD) : ''}</td>
            <td class="num">${snap ? pct(C.equipmentSff(snap)) : ''}</td>
            <td>${snap ? routeSelect(si, ei, el, snap) : ''}</td>
            <td class="el-arch" data-el-arch="${esc(el.id)}"></td>
            <td>${snap ? (snap.systematicCapability ? 'SC ' + snap.systematicCapability : '–') : ''}</td>
            <td class="num">${snap ? esc(snap.ptc) + '%' : ''}</td>
            <td><input type="number" min="1" step="1" class="qty" data-sub="${si}" data-el="${ei}" data-field="qty" value="${esc(el.qty)}"></td>
            <td class="el-share" data-el-share="${esc(el.id)}"></td>
            <td><button class="icon" title="Remove" data-action="remove-el" data-sub="${si}" data-el="${ei}">✕</button></td>
          </tr>`;
      }).join('');

      return `
      <div class="card subsystem" data-sub-card="${si}">
        <div class="ss-head">
          <input class="ss-name" data-sub="${si}" data-field="name" value="${esc(s.name)}">
          <select data-sub="${si}" data-field="role" title="Subsystem type">${roleOpts(s.role)}</select>
          <span class="spacer"></span>
          <button class="icon" title="Move up" data-action="move-sub" data-dir="-1" data-sub="${si}" ${si === 0 ? 'disabled' : ''}>↑</button>
          <button class="icon" title="Move down" data-action="move-sub" data-dir="1" data-sub="${si}" ${si === ch.subsystems.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="icon" title="Delete subsystem" data-action="remove-sub" data-sub="${si}">🗑</button>
        </div>
        <div class="grid g6">
          <label>Voting<select data-sub="${si}" data-field="architecture">${archOpts(s.architecture)}</select></label>
          <label>Proof test interval (months)<input type="number" min="0.1" step="any" data-sub="${si}" data-field="proofTestMonths" value="${esc(s.proofTestMonths)}"></label>
          <label>MTTR (hours)<input type="number" min="0" step="any" data-sub="${si}" data-field="mttrHours" value="${esc(s.mttrHours)}"></label>
          <label>β common cause (%)<input type="number" min="0" max="100" step="any" data-sub="${si}" data-field="beta" value="${esc(s.beta)}"></label>
          <label><span>β<sub>D</sub> detected (%)</span><input type="number" min="0" max="100" step="any" data-sub="${si}" data-field="betaD" value="${esc(s.betaD)}"></label>
          <label>Mission time (years)<input type="number" min="0.1" step="any" data-sub="${si}" data-field="missionYears" value="${esc(s.missionYears)}"></label>
        </div>
        <div class="channel-label">Equipment in each channel (in series)</div>
        <div class="table-wrap">
          <table class="el-table">
            <thead><tr><th>Tag</th><th>Equipment</th><th class="num">λDU</th><th class="num">λDD</th><th class="num">SFF</th><th title="Architectural constraint route (IEC 61508-2)">Route</th><th title="SIL limit from architectural constraints for this item at this voting">Arch.</th><th>SC</th><th class="num">PTC</th><th>Qty</th><th class="el-share-h">Contribution</th><th></th></tr></thead>
            <tbody>${rows || '<tr><td colspan="12" class="empty">No equipment yet.</td></tr>'}</tbody>
          </table>
        </div>
        <button data-action="add-el" data-sub="${si}">+ Add equipment</button>
        <div class="ss-result" data-ss-result="${si}"></div>
      </div>`;
    }).join('');

    $('#refreshAllBtn').hidden = staleCount === 0;
  }

  function renderResults() {
    const r = calc();
    const low = r.mode === 'low';
    const label = low ? 'PFDavg' : 'PFH';
    const verdict =
      r.targetSil && r.total > 0
        ? r.pass
          ? `<div class="verdict pass">Meets SIL ${r.targetSil}${r.requiredRrf ? ' and required RRF' : ''}</div>`
          : `<div class="verdict fail">Does not meet ${r.silOk === false ? 'SIL ' + r.targetSil : 'required RRF'}</div>`
        : '<div class="verdict none">Add equipment to calculate</div>';

    const silRow = (name, val, note) =>
      `<tr><td>${name}${note ? `<div class="sub">${note}</div>` : ''}</td><td class="sil-cell ${val != null && r.targetSil && val < r.targetSil ? 'bad' : ''}">${silText(val)}</td></tr>`;

    $('#results').innerHTML = `
      <div class="card results-card">
        <h2>Results</h2>
        ${verdict}
        <div class="big-figures">
          <div><div class="fig-label">${label}</div><div class="fig">${sci(r.total)}</div>${low ? '' : '<div class="fig-unit">per hour</div>'}</div>
          ${low ? `<div><div class="fig-label">RRF</div><div class="fig">${r.rrf ? Math.round(r.rrf).toLocaleString('en-GB') : '–'}</div>${r.requiredRrf ? `<div class="fig-unit">required ${Number(r.requiredRrf).toLocaleString('en-GB')}</div>` : ''}</div>` : ''}
          <div><div class="fig-label">Achieved</div><div class="fig">${silText(r.achievedSil)}</div><div class="fig-unit">target SIL ${r.targetSil || '–'}</div></div>
        </div>
        <table class="sil-table">
          ${silRow(`From ${label}`, r.probSil)}
          ${silRow('Architectural constraints', r.archSil, 'Lowest element limit – Route 1H / 2H per item')}
          ${silRow('Systematic capability', r.scSil)}
        </table>
        <h3>Contribution by subsystem</h3>
        <div class="contrib">
          ${r.subsystems.map((s) => `
            <div class="contrib-row">
              <div class="contrib-name">${esc(s.name)} <span class="muted">${s.architecture}</span></div>
              <div class="bar"><span style="width:${(s.share * 100).toFixed(1)}%"></span></div>
              <div class="contrib-val">${sci(s.value)} <span class="muted">${pct(s.share, 0)}</span></div>
            </div>`).join('')}
        </div>
        ${topElements(r).length ? `<h3>Largest contributors</h3>
        <div class="contrib">
          ${topElements(r).map((e) => `
            <div class="contrib-row">
              <div class="contrib-name">${esc(e.userTag || e.tag)}${e.qty > 1 ? ' ×' + e.qty : ''} <span class="muted">${esc(e.userTag ? e.tag + ' · ' + e.sub : e.sub)}</span></div>
              <div class="bar"><span style="width:${(e.share * 100).toFixed(1)}%"></span></div>
              <div class="contrib-val">${sci(e.value)} <span class="muted">${pct(e.share)}</span></div>
            </div>`).join('')}
        </div>` : ''}
        ${r.warnings.length ? `<h3>Warnings</h3><ul class="warnings">${[...new Set(r.warnings)].map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
        <p class="method-note">Simplified equations of IEC 61508-6 Annex B. Imperfect proof testing handled with an effective test interval (PTC·T1 + (1−PTC)·mission time). Equipment contributions split each subsystem result in proportion to each item's own single-channel ${label}; approximate for redundant voting.</p>
      </div>`;

    // Per-element contribution cells in the subsystem tables
    for (const cell of $$('[data-el-share]')) cell.innerHTML = '';
    for (const s of r.subsystems) {
      for (const e of s.elements) {
        const ac = $(`[data-el-arch="${e.rowId}"]`);
        if (ac) {
          ac.textContent = silText(e.archLimit);
          ac.title = e.route === '1H'
            ? `Route 1H: SFF ${pct(e.sff)}, HFT ${s.hft}`
            : `Route 2H: HFT ${s.hft}${e.archLimit > (r.mode === 'low' ? [2, 3, 4][Math.min(s.hft, 2)] : [1, 3, 4][Math.min(s.hft, 2)]) ? ' (certified single-unit SIL applied)' : ''}`;
          ac.classList.toggle('bad', r.targetSil > 0 && e.archLimit < r.targetSil);
        }
        const cell = $(`[data-el-share="${e.rowId}"]`);
        if (!cell) continue;
        cell.innerHTML = `<div class="share-val">${pct(e.share)}</div><div class="bar mini"><span style="width:${(e.share * 100).toFixed(1)}%"></span></div>`;
        cell.title = `${label} ${sci(e.value)} – ${pct(e.subShare)} of this subsystem${s.architecture !== '1oo1' && C.ARCHITECTURES[s.architecture].m !== C.ARCHITECTURES[s.architecture].n ? ' (approx. for redundant voting)' : ''}`;
      }
    }

    // Per-subsystem summary line
    r.subsystems.forEach((s, i) => {
      const el = $(`[data-ss-result="${i}"]`);
      if (!el) return;
      el.innerHTML = `
        <span><b>${label}</b> ${sci(s.value)}</span>
        <span><b>HFT</b> ${s.hft}</span>
        <span><b>λDU</b> ${fit(s.lambdaDU)} FIT</span>
        <span><b>λDD</b> ${fit(s.lambdaDD)} FIT</span>
        <span><b>PTC</b> ${pct(s.ptc, 0)}</span>
        <span><b>Arch.</b> ${silText(s.archSil)}</span>
        <span><b>SC</b> ${silText(s.scSil)}</span>`;
    });
    return r;
  }

  // ---------------------------------------------------------------------------
  // Loop drawing
  // ---------------------------------------------------------------------------
  function loopModel() {
    return L.buildModel(state.check, libById);
  }
  function loopSvg(model) {
    return L.render(model || loopModel(), state.check);
  }
  function renderLoop() {
    if (!state.check) return;
    for (const el of $$('#tab-loop [data-bind]')) el.value = getPath(state.check, el.dataset.bind) ?? '';
    renderLoopDrawing();
    renderWiring();
  }
  function renderLoopDrawing() {
    const host = $('#loopDrawing');
    if (!host || !$('#tab-loop').classList.contains('active')) return;
    const model = loopModel();
    host.innerHTML = loopSvg(model);
    $('#loopWarnings').innerHTML = model.warnings.map((w) => `<li>${esc(w)}</li>`).join('');
    $('#loopWarnings').hidden = !model.warnings.length;
  }
  function renderWiring() {
    const model = loopModel();
    const cell = (row, f) => {
      const ov = (state.check.loop.rows[row.key] || {})[f] || '';
      if (f === 'chainTags' && !row.passive.length) return '<td></td>';
      return `<td><input data-loop-key="${esc(row.key)}" data-loop-field="${f}" value="${esc(ov)}" placeholder="${esc(row.defaults[f])}"${ov ? ' class="edited"' : ''}></td>`;
    };
    const fields = ['tag', 'chainTags', 'devTerms', 'fieldCable', 'fieldCores', 'jbTerms', 'mcCable', 'mcCores', 'marshTerms', 'sisTerms'];
    const section = (title, rows) => rows.length
      ? `<tr class="group"><td colspan="11">${title}</td></tr>` + rows.map((row) => `
        <tr><td class="loop-ref">${esc(row.subsystem)}${row.channel ? ' ' + row.channel : ''}<div class="sub">${esc(row.device ? row.device.eq.tag : '–')}</div></td>${fields.map((f) => cell(row, f)).join('')}</tr>`).join('')
      : '';
    $('#wiringBody').innerHTML = section('Inputs', model.inputs) + section('Outputs', model.outputs) ||
      '<tr><td colspan="11" class="empty">Add sensors and final elements to the SIL check first.</td></tr>';
  }
  // Defaults can depend on other rows (e.g. wire counts drive numbering):
  // update placeholders in place so typing/tabbing is never interrupted.
  function refreshWiringDefaults() {
    const byKey = Object.fromEntries(loopModel().rows.map((r) => [r.key, r]));
    for (const inp of $$('#wiringBody [data-loop-key]')) {
      const row = byKey[inp.dataset.loopKey];
      if (row) inp.placeholder = row.defaults[inp.dataset.loopField] ?? '';
    }
  }
  function buildDrawingPrint() {
    $('#report').innerHTML = `<div class="drawing-page">${loopSvg()}</div>`;
  }

  // Placeholder for the tag box: shows how many tags a row can take
  function tagHint(s, snap) {
    const n = (C.ARCHITECTURES[s.architecture] || { n: 1 }).n;
    const base = { sensor: 'PT6151', logic: 'PY6151', final: 'XV6151', other: 'PB6151' }[snap ? snap.category : s.role] || 'TAG';
    return n > 1 ? Array.from({ length: n }, (_, i) => base + String.fromCharCode(65 + i)).join(', ') : 'e.g. ' + base + 'A';
  }

  function topElements(r) {
    return r.subsystems
      .flatMap((s) => s.elements.map((e) => ({ ...e, sub: s.name })))
      .filter((e) => e.share > 0)
      .sort((a, b) => b.share - a.share)
      .slice(0, 5);
  }

  // ---------------------------------------------------------------------------
  // Rendering – library
  // ---------------------------------------------------------------------------
  function renderLibrary() {
    const q = $('#libSearch').value.trim().toLowerCase();
    const cat = $('#libFilter').value;
    const items = state.library
      .filter((e) => !cat || e.category === cat)
      .filter((e) => !q || [e.tag, e.name, e.manufacturer, e.model, e.source].join(' ').toLowerCase().includes(q))
      .sort((a, b) => a.category.localeCompare(b.category) || a.tag.localeCompare(b.tag));

    $('#libBody').innerHTML = items.length
      ? items.map((e) => `
        <tr>
          <td><b>${esc(e.tag)}</b></td>
          <td>${esc(e.name)}${e.source ? `<div class="sub">${esc(e.source)}</div>` : ''}</td>
          <td>${esc(CATEGORY_LABEL[e.category])}<div class="sub">${esc(L.defaultSignal(e))}${e.terminals ? ' · ' + esc(e.terminals) : ''}</div></td>
          <td>${esc([e.manufacturer, e.model].filter(Boolean).join(' '))}</td>
          <td class="num">${esc(e.lambdaDU)}</td><td class="num">${esc(e.lambdaDD)}</td>
          <td class="num">${esc(e.lambdaSU)}</td><td class="num">${esc(e.lambdaSD)}</td>
          <td class="num">${pct(C.equipmentSff(e))}</td>
          <td>${esc(e.elementType)}${e.route ? ` · ${esc(e.route)}` : ''}${e.archSilCert ? `<div class="sub">SIL ${e.archSilCert} as unit</div>` : ''}</td>
          <td>${e.systematicCapability ? 'SC ' + e.systematicCapability : '–'}</td>
          <td class="num">${esc(e.ptc)}%</td>
          <td class="actions">
            <button class="link" data-action="lib-edit" data-id="${esc(e.id)}">Edit</button>
            <button class="link" data-action="lib-copy" data-id="${esc(e.id)}">Copy</button>
            <button class="link danger" data-action="lib-delete" data-id="${esc(e.id)}">Delete</button>
          </td>
        </tr>`).join('')
      : '<tr><td colspan="13" class="empty">No equipment found.</td></tr>';
  }

  // ---------------------------------------------------------------------------
  // Equipment editor
  // ---------------------------------------------------------------------------
  function openEquipmentEditor(id, copy) {
    const form = $('#eqForm');
    form.reset();
    const src = id ? libById(id) : null;
    state.editingEqId = src && !copy ? src.id : null;
    $('#eqDialogTitle').textContent = src ? (copy ? 'Copy equipment' : 'Edit equipment') : 'New equipment';
    if (src) {
      for (const f of S.EQUIPMENT_FIELDS) {
        if (form.elements[f]) form.elements[f].value = src[f] ?? '';
      }
      if (copy) form.elements.tag.value = src.tag + '-COPY';
    }
    updateEqHint();
    $('#eqDialog').showModal();
  }

  function updateEqHint() {
    const form = $('#eqForm');
    const v = (n) => parseFloat(form.elements[n].value) || 0;
    const total = v('lambdaDU') + v('lambdaDD') + v('lambdaSU') + v('lambdaSD');
    const sff = total > 0 ? (v('lambdaDD') + v('lambdaSU') + v('lambdaSD')) / total : 0;
    const dc = v('lambdaDU') + v('lambdaDD') > 0 ? v('lambdaDD') / (v('lambdaDU') + v('lambdaDD')) : 0;
    $('#eqCalcHint').textContent = total > 0
      ? `Total λ ${total.toLocaleString('en-GB')} FIT · calculated SFF ${pct(sff)} · DC ${pct(dc)}`
      : '';
  }

  function saveEquipmentFromForm() {
    const form = $('#eqForm');
    const data = {};
    for (const f of S.EQUIPMENT_FIELDS) if (form.elements[f]) data[f] = form.elements[f].value;
    data.id = state.editingEqId || S.uid('eq');
    const eq = S.normaliseEquipment(data);
    const idx = state.library.findIndex((e) => e.id === eq.id);
    if (idx >= 0) state.library[idx] = eq;
    else state.library.push(eq);
    S.saveLibrary(state.library);
    renderLibrary();
    renderSubsystems();
    renderResults();
    toast(`Saved ${eq.tag}.`);
  }

  // ---------------------------------------------------------------------------
  // File operations
  // ---------------------------------------------------------------------------
  function suggestedName() {
    const s = state.check.sif;
    if (state.fileName && state.fileName !== 'Untitled') return state.fileName;
    const base = [s.docNo, s.tag].filter(Boolean).join(' ') || 'SIL check';
    return base.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() + (s.revision ? ` rev ${s.revision}` : '') + '.silcheck';
  }

  async function save(asNew) {
    const results = calc();
    const text = S.serialiseCheck(state.check, results);
    try {
      const res = await S.saveFile({
        text,
        suggestedName: suggestedName(),
        handle: asNew ? null : state.fileHandle,
        description: 'SilCheck file',
        extension: '.silcheck',
        mime: 'application/json',
      });
      if (!res) return;
      state.fileHandle = res.handle;
      state.fileName = res.name;
      state.dirty = false;
      S.saveDraft(state.check, state.fileName);
      renderTitle();
      toast(res.handle ? `Saved ${res.name}` : `Downloaded ${res.name}`);
    } catch (e) {
      toast('Save failed: ' + e.message, true);
    }
  }

  // Route selector on a SIL check row: defaults to the equipment's certified route
  function routeSelect(si, ei, el, snap) {
    const cert = snap.route || '';
    const val = el.route || cert;
    const opt = (v, label) => `<option value="${v}"${v === val ? ' selected' : ''}>${label}${v && v === cert ? ' ✓' : ''}</option>`;
    return `<select class="route-sel${el.route && el.route !== cert ? ' changed' : ''}" data-sub="${si}" data-el="${ei}" data-field="route" title="${cert ? 'Certified route: ' + cert : 'No route stated for this equipment'}">
      ${cert ? '' : opt('', '–')}${opt('1H', '1H')}${opt('2H', '2H')}</select>`;
  }

  function fileBase() {
    const s = state.check.sif;
    return ([s.docNo, s.tag].filter(Boolean).join(' ') || 'SIL check').replace(/[^\p{L}\p{N} ._-]/gu, '').trim();
  }

  async function offerFile(text, name, mime) {
    try {
      const saved = await S.download(text, name, mime);
      if (saved) toast(`Saved ${saved}`);
    } catch (e) {
      toast('Could not save: ' + e.message, true);
    }
  }

  // Stand-alone HTML for the report / drawing, opened and printed outside claude.ai
  function printableHtml(title, body, drawingOnly) {
    const css = `body{font-family:system-ui,Segoe UI,Roboto,sans-serif;font-size:10pt;color:#000;margin:15mm}
h1{font-size:16pt;margin:0 0 10pt}h2{font-size:12pt;margin:14pt 0 6pt;border-bottom:1px solid #999;padding-bottom:2pt}
h3{font-size:10.5pt;margin:10pt 0 4pt}table{border-collapse:collapse;width:100%}
.rep-fields th{width:35%;text-align:left;color:#333;font-weight:600;border-bottom:1px solid #ddd;padding:3pt 6pt}
.rep-fields td{border-bottom:1px solid #ddd;padding:3pt 6pt}
.rep-table th,.rep-table td{border:1px solid #bbb;padding:3pt 4pt;font-size:9pt;text-align:left;vertical-align:top}
.sub{color:#555;font-size:8pt}.params{margin:4pt 0}.footer{margin-top:20pt;font-size:8pt;color:#666}
.drawing-page{break-before:page;page:drawing}.drawing-page.only{break-before:auto}.drawing-page svg{width:100%;height:auto}
@page{margin:15mm}@page drawing{size:A3 landscape;margin:10mm}
@media screen{.drawing-page{margin-top:24px}}`;
    return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body${drawingOnly ? ' style="margin:10mm"' : ''}>${body}</body></html>`;
  }

  async function confirmDiscard() {
    return !state.dirty || ask('You have unsaved changes to this SIL check. Discard them?', 'Discard');
  }

  async function open() {
    if (!(await confirmDiscard())) return;
    if ('showOpenFilePicker' in window) {
      try {
        const f = await S.openWithPicker();
        loadText(f.text, f.name, f.handle);
        return;
      } catch (e) {
        if (e.name === 'AbortError') return;
      }
    }
    $('#openInput').click();
  }

  function loadText(text, name, handle) {
    try {
      setCheck(S.parseCheck(text), name, handle);
      toast(`Opened ${name}`);
    } catch (e) {
      toast('Could not open file: ' + e.message, true);
    }
  }

  // ---------------------------------------------------------------------------
  // Printable report
  // ---------------------------------------------------------------------------
  function buildReport() {
    const r = calc();
    const ch = state.check;
    const s = ch.sif;
    const low = r.mode === 'low';
    const label = low ? 'PFDavg' : 'PFH';
    const field = (k, v) => `<tr><th>${k}</th><td>${esc(v) || '–'}</td></tr>`;

    const subs = ch.subsystems.map((ss, i) => {
      const res = r.subsystems[i];
      const rows = ss.elements.map((el) => {
        const e = ch.equipment[el.equipmentId];
        if (!e) return '';
        const er = res.elements.find((x) => x.rowId === el.id);
        return `<tr><td>${esc(el.tag || e.tag)}${el.tag ? `<div class="sub">${esc(e.tag)}</div>` : ''}</td><td>${esc(e.name)}<div class="sub">${esc([e.manufacturer, e.model].filter(Boolean).join(' '))}${e.source ? ' · ' + esc(e.source) : ''}</div></td>
          <td class="num">${el.qty}</td><td class="num">${e.lambdaDU}</td><td class="num">${e.lambdaDD}</td><td class="num">${e.lambdaSU}</td><td class="num">${e.lambdaSD}</td>
          <td class="num">${pct(C.equipmentSff(e))}</td><td>${e.elementType}${er ? ' · Route ' + er.route + ' → ' + silText(er.archLimit) : ''}${e.archSilCert ? ' (SIL ' + e.archSilCert + ' unit)' : ''}</td><td>${e.systematicCapability ? 'SC ' + e.systematicCapability : '–'}</td><td class="num">${e.ptc}%</td><td class="num">${er ? pct(er.share) : '–'}</td></tr>`;
      }).join('');
      return `
        <h3>${esc(ss.name)} – ${ss.architecture}</h3>
        <p class="params">Proof test interval ${ss.proofTestMonths} months · MTTR ${ss.mttrHours} h · β ${ss.beta}% · β<sub>D</sub> ${ss.betaD}% · mission time ${ss.missionYears} years · HFT ${res.hft}</p>
        <table class="rep-table"><thead><tr><th>Tag</th><th>Description</th><th>Qty</th><th>λDU</th><th>λDD</th><th>λSU</th><th>λSD</th><th>SFF</th><th>Type · route → arch.</th><th>SC</th><th>PTC</th><th>% of ${label}</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="12">No equipment</td></tr>'}</tbody></table>
        <p class="params"><b>${label} ${sci(res.value)}</b> (${pct(res.share)} of total) · architectural limit ${silText(res.archSil)} · systematic capability ${silText(res.scSil)}</p>`;
    }).join('');

    $('#report').innerHTML = `
      <h1>SIL verification – ${esc(s.tag || 'SIF')}</h1>
      <table class="rep-fields">
        ${field('Document no.', s.docNo)}${field('Revision', s.revision)}${field('Date', s.date)}
        ${field('SIF tag', s.tag)}${field('Description', s.description)}${field('Hazard / scenario', s.hazard)}
        ${field('Prepared by', s.preparedBy)}${field('Checked by', s.checkedBy)}
        ${field('Demand mode', low ? 'Low demand' : 'High demand / continuous')}
        ${field('Architectural constraints', 'Assessed per element: Route 1H (IEC 61508-2 Tables 2/3, SFF + HFT) or Route 2H (HFT, as IEC 61511-1:2016 Table 6)')}
        ${field('Target SIL', 'SIL ' + r.targetSil)}${low ? field('Required RRF', s.requiredRrf) : ''}
      </table>
      <h2>Result</h2>
      <table class="rep-fields">
        <tr><th>${label}</th><td><b>${sci(r.total)}</b>${low ? '' : ' per hour'}</td></tr>
        ${low ? `<tr><th>RRF</th><td>${r.rrf ? Math.round(r.rrf).toLocaleString('en-GB') : '–'}</td></tr>` : ''}
        <tr><th>SIL from ${label}</th><td>${silText(r.probSil)}</td></tr>
        <tr><th>SIL from architectural constraints</th><td>${silText(r.archSil)}</td></tr>
        <tr><th>SIL from systematic capability</th><td>${silText(r.scSil)}</td></tr>
        <tr><th>Achieved SIL</th><td><b>${silText(r.achievedSil)}</b></td></tr>
        <tr><th>Conclusion</th><td><b>${r.pass ? 'Meets target' : 'Does NOT meet target'}</b></td></tr>
      </table>
      <h2>Subsystems</h2>
      ${subs}
      ${r.warnings.length ? `<h2>Warnings</h2><ul>${[...new Set(r.warnings)].map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
      ${s.notes ? `<h2>Notes / assumptions</h2><p>${esc(s.notes).replace(/\n/g, '<br>')}</p>` : ''}
      <h2>Method</h2>
      <p>Probability of failure calculated with the simplified equations of IEC 61508-6:2010 Annex B. Failure rates in FIT (10<sup>-9</sup>/h). Where proof test coverage (PTC) is below 100%, the untested fraction of λDU is assumed to be revealed only at the end of the mission time, applied through an effective test interval T1eff = PTC·T1 + (1−PTC)·MT. Achieved SIL is the lowest of the probabilistic, architectural and systematic capability limits.</p>
      <div class="drawing-page">${loopSvg()}</div>
      <p class="footer">Generated by SilCheck · ${new Date().toLocaleString('en-GB')} · ${esc(state.fileName)}</p>`;
  }

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------
  function onInput(e) {
    const el = e.target;
    if (el.dataset.bind) {
      let v = el.value;
      if (el.dataset.type === 'number') v = Number(v);
      setPath(state.check, el.dataset.bind, v);
      markDirty();
      renderResults();
      if (el.dataset.bind.startsWith('loop.') || el.dataset.bind.startsWith('sif.')) renderLoopDrawing();
      return;
    }
    if (el.dataset.loopKey) {
      const rows = state.check.loop.rows;
      const r = (rows[el.dataset.loopKey] = rows[el.dataset.loopKey] || {});
      const v = el.value.trim();
      if (v) r[el.dataset.loopField] = v;
      else delete r[el.dataset.loopField];
      if (!Object.keys(r).length) delete rows[el.dataset.loopKey];
      markDirty();
      el.classList.toggle('edited', !!v);
      renderLoopDrawing();
      refreshWiringDefaults();
      return;
    }
    if (el.dataset.sub !== undefined && el.dataset.field) {
      const sub = state.check.subsystems[+el.dataset.sub];
      if (el.dataset.el !== undefined) {
        const item = sub.elements[+el.dataset.el];
        if (el.dataset.field === 'equipmentId') {
          item.equipmentId = el.value;
          const lib = libById(el.value);
          if (lib) state.check.equipment[lib.id] = { ...lib };
          markDirty();
          renderSubsystems();
          renderResults();
          return;
        }
        if (el.dataset.field === 'tag') item.tag = el.value;
        else if (el.dataset.field === 'route') {
          // Only store a route that differs from the certified one
          const cert = (state.check.equipment[item.equipmentId] || {}).route || '';
          item.route = el.value !== cert ? el.value : '';
          el.classList.toggle('changed', !!item.route);
        }
        else item.qty = Math.max(1, parseInt(el.value, 10) || 1);
      } else {
        const numeric = ['proofTestMonths', 'mttrHours', 'beta', 'betaD', 'missionYears'];
        sub[el.dataset.field] = numeric.includes(el.dataset.field) ? parseFloat(el.value) : el.value;
        if (el.dataset.field === 'role' || el.dataset.field === 'architecture') renderSubsystems();
      }
      markDirty();
      renderResults();
    }
  }

  async function onClick(e) {
    const btn = e.target.closest('[data-action], [data-tab]');
    if (!btn) return;
    if (btn.dataset.tab) {
      $$('.tab').forEach((t) => t.classList.toggle('active', t === btn));
      $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + btn.dataset.tab));
      if (btn.dataset.tab === 'check') { renderSubsystems(); renderResults(); }
      if (btn.dataset.tab === 'loop') renderLoop();
      return;
    }
    const ch = state.check;
    const si = btn.dataset.sub !== undefined ? +btn.dataset.sub : null;
    const ei = btn.dataset.el !== undefined ? +btn.dataset.el : null;

    switch (btn.dataset.action) {
      case 'new':
        if (!(await confirmDiscard())) return;
        setCheck(S.newCheck(), 'Untitled', null);
        break;
      case 'open': open(); break;
      case 'save': save(false); break;
      case 'save-as': save(true); break;
      case 'print':
        buildReport();
        if (await S.hostDownloads()) {
          // Printing is blocked inside claude.ai pages: hand over the report as a file
          await offerFile(printableHtml('SIL verification ' + (state.check.sif.tag || ''), $('#report').innerHTML), fileBase() + ' report.html', 'text/html');
        } else window.print();
        break;
      case 'add-subsystem':
        ch.subsystems.push(S.newSubsystem('New subsystem', 'other'));
        markDirty(); renderSubsystems(); renderResults();
        break;
      case 'remove-sub':
        if (!(await ask(`Delete subsystem "${ch.subsystems[si].name}"?`, 'Delete'))) return;
        ch.subsystems.splice(si, 1);
        markDirty(); renderSubsystems(); renderResults();
        break;
      case 'move-sub': {
        const to = si + +btn.dataset.dir;
        [ch.subsystems[si], ch.subsystems[to]] = [ch.subsystems[to], ch.subsystems[si]];
        markDirty(); renderSubsystems(); renderResults();
        break;
      }
      case 'add-el':
        ch.subsystems[si].elements.push({ id: S.uid('el'), equipmentId: '', qty: 1 });
        markDirty(); renderSubsystems(); renderResults();
        { const sels = $$(`select[data-sub="${si}"][data-field="equipmentId"]`); sels[sels.length - 1]?.focus(); }
        break;
      case 'remove-el':
        ch.subsystems[si].elements.splice(ei, 1);
        markDirty(); renderSubsystems(); renderResults();
        break;
      case 'refresh-el': {
        const id = ch.subsystems[si].elements[ei].equipmentId;
        ch.equipment[id] = { ...libById(id) };
        markDirty(); renderSubsystems(); renderResults();
        break;
      }
      case 'refresh-all':
        for (const id of Object.keys(ch.equipment)) if (libById(id)) ch.equipment[id] = { ...libById(id) };
        markDirty(); renderSubsystems(); renderResults();
        toast('Equipment data updated from library.');
        break;
      case 'lib-add': openEquipmentEditor(null); break;
      case 'lib-edit': openEquipmentEditor(btn.dataset.id); break;
      case 'lib-copy': openEquipmentEditor(btn.dataset.id, true); break;
      case 'lib-delete': {
        const eq = libById(btn.dataset.id);
        if (!(await ask(`Delete ${eq.tag} from the library? SIL check files that use it keep their own copy of the data.`, 'Delete'))) return;
        state.library = state.library.filter((x) => x.id !== eq.id);
        S.saveLibrary(state.library);
        renderLibrary(); renderSubsystems();
        break;
      }
      case 'lib-export':
        await offerFile(S.exportLibrary(state.library), 'SilCheck equipment library.json', 'application/json');
        break;
      case 'lib-import': $('#libImportInput').click(); break;
      case 'eq-cancel': $('#eqDialog').close(); break;
      case 'loop-print':
        if (await S.hostDownloads()) {
          await offerFile(printableHtml('Loop drawing ' + (state.check.loop.drawingNo || state.check.sif.tag || ''), `<div class="drawing-page only">${loopSvg()}</div>`, true), fileBase() + ' loop drawing.html', 'text/html');
          break;
        }
        document.body.classList.add('print-drawing');
        buildDrawingPrint();
        window.print();
        break;
      case 'loop-svg': {
        const svg = loopSvg();
        await offerFile('<?xml version="1.0" encoding="UTF-8"?>\n' + svg, `${(state.check.loop.drawingNo || state.check.sif.tag || 'Loop drawing').replace(/[^\p{L}\p{N} ._-]/gu, '')}.svg`, 'image/svg+xml');
        break;
      }
      case 'loop-reset':
        if (!Object.keys(state.check.loop.rows).length) return;
        if (!(await ask('Reset every wiring value in the schedule to its default?', 'Reset'))) return;
        state.check.loop.rows = {};
        markDirty(); renderLoop();
        break;
    }
  }

  function wire() {
    document.addEventListener('click', onClick);
    document.addEventListener('change', onInput);
    document.addEventListener('input', (e) => {
      // live update for text/number fields, but not selects (handled by change)
      if (e.target.tagName !== 'SELECT' && !e.target.closest('#eqForm') && !e.target.matches('#libSearch')) onInput(e);
    });
    $('#libSearch').addEventListener('input', renderLibrary);
    $('#libFilter').addEventListener('change', renderLibrary);
    $('#eqForm').addEventListener('input', updateEqHint);
    $('#eqForm').addEventListener('submit', (e) => {
      if (e.submitter && e.submitter.dataset.action === 'eq-cancel') return;
      saveEquipmentFromForm();
    });

    $('#openInput').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (f) loadText(await f.text(), f.name, null);
      e.target.value = '';
    });

    $('#libImportInput').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      e.target.value = '';
      if (!f) return;
      try {
        const items = S.parseLibrary(await f.text(), f.name);
        let added = 0, updated = 0;
        for (const it of items) {
          const i = state.library.findIndex((x) => x.id === it.id);
          if (i >= 0) { state.library[i] = it; updated++; } else { state.library.push(it); added++; }
        }
        S.saveLibrary(state.library);
        renderLibrary(); renderSubsystems();
        toast(`Imported: ${added} new, ${updated} updated.`);
      } catch (err) {
        toast('Import failed: ' + err.message, true);
      }
    });

    window.addEventListener('beforeunload', (e) => {
      if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
    });
    window.addEventListener('beforeprint', () => {
      if (document.body.classList.contains('print-drawing')) buildDrawingPrint();
      else buildReport();
    });
    window.addEventListener('afterprint', () => document.body.classList.remove('print-drawing'));
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save(e.shiftKey);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Start-up
  // ---------------------------------------------------------------------------
  wire();
  const draft = S.loadDraft();
  if (draft) {
    state.check = draft.check;
    state.fileName = draft.fileName || 'Untitled';
    renderAll();
  } else {
    setCheck(S.newCheck(), 'Untitled', null);
  }
})();
