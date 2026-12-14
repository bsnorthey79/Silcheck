/*
 * SilCheck storage: equipment library (browser localStorage + JSON/CSV
 * import/export) and SIL check files (.silcheck, JSON).
 */
(function (root) {
  'use strict';

  const LIB_KEY = 'silcheck.library.v1';
  const DRAFT_KEY = 'silcheck.draft.v1';
  const FILE_FORMAT = 'silcheck';
  const FILE_VERSION = 1;
  const LIB_FORMAT = 'silcheck-library';

  const EQUIPMENT_FIELDS = [
    'id', 'tag', 'name', 'category', 'manufacturer', 'model',
    'lambdaDU', 'lambdaDD', 'lambdaSU', 'lambdaSD',
    'elementType', 'systematicCapability', 'archSilCert', 'sff', 'ptc', 'source', 'notes',
    'signal', 'terminals', 'terminalsOut', 'route',
  ];
  // Fields that affect the calculation - used to detect library changes
  const CALC_FIELDS = [
    'lambdaDU', 'lambdaDD', 'lambdaSU', 'lambdaSD',
    'elementType', 'systematicCapability', 'archSilCert', 'sff', 'ptc', 'route',
  ];

  function uid(prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function normaliseEquipment(e) {
    const out = {};
    for (const f of EQUIPMENT_FIELDS) out[f] = e[f] === undefined || e[f] === null ? '' : e[f];
    out.id = out.id || uid('eq');
    out.category = ['sensor', 'logic', 'final', 'other'].includes(out.category) ? out.category : 'other';
    out.elementType = out.elementType === 'A' ? 'A' : 'B';
    for (const f of ['lambdaDU', 'lambdaDD', 'lambdaSU', 'lambdaSD']) {
      const n = parseFloat(out[f]);
      out[f] = Number.isFinite(n) ? n : 0;
    }
    out.systematicCapability = parseInt(out.systematicCapability, 10) || 0;
    out.archSilCert = parseInt(out.archSilCert, 10) || '';
    out.route = ['1H', '2H'].includes(String(out.route).toUpperCase()) ? String(out.route).toUpperCase() : '';
    const ptc = parseFloat(out.ptc);
    out.ptc = Number.isFinite(ptc) ? ptc : 100;
    const sff = parseFloat(out.sff);
    out.sff = Number.isFinite(sff) ? sff : '';
    return out;
  }

  function sameCalcData(a, b) {
    if (!a || !b) return false;
    return CALC_FIELDS.every((f) => String(a[f] ?? '') === String(b[f] ?? ''));
  }

  // Example records so a new user has something to try. Clearly marked -
  // these are NOT real certificate values.
  const EXAMPLE_LIBRARY = [
    { id: 'ex-pt', tag: 'EX-PT', name: 'EXAMPLE pressure transmitter (generic data)', category: 'sensor', manufacturer: 'Generic', model: '', lambdaDU: 40, lambdaDD: 300, lambdaSU: 0, lambdaSD: 120, elementType: 'B', systematicCapability: 2, ptc: 90, source: 'Example only – replace with certificate data', signal: '4-20 mA', terminals: '+ / −' },
    { id: 'ex-lt', tag: 'EX-LT', name: 'EXAMPLE radar level transmitter (generic data)', category: 'sensor', manufacturer: 'Generic', model: '', lambdaDU: 70, lambdaDD: 450, lambdaSU: 0, lambdaSD: 180, elementType: 'B', systematicCapability: 2, ptc: 85, source: 'Example only – replace with certificate data', signal: '4-20 mA', terminals: '+ / −' },
    { id: 'ex-ls', tag: 'EX-LS', name: 'EXAMPLE IEC 61508 certified safety PLC (per channel I/O + CPU)', category: 'logic', manufacturer: 'Generic', model: '', lambdaDU: 2, lambdaDD: 900, lambdaSU: 0, lambdaSD: 600, elementType: 'B', systematicCapability: 3, ptc: 100, source: 'Example only – replace with certificate data', signal: 'Logic', terminals: 'AI+ / AI−', terminalsOut: 'DO1+ / DO1− / DO2+ / DO2−' },
    { id: 'ex-ib', tag: 'EX-IB', name: 'EXAMPLE isolating barrier', category: 'other', manufacturer: 'Generic', model: '', lambdaDU: 15, lambdaDD: 0, lambdaSU: 0, lambdaSD: 150, elementType: 'A', systematicCapability: 3, ptc: 100, source: 'Example only – replace with certificate data', signal: '4-20 mA', terminals: '1 / 2', terminalsOut: '3 / 4' },
    { id: 'ex-sov', tag: 'EX-SOV', name: 'EXAMPLE solenoid valve, de-energise to trip', category: 'final', manufacturer: 'Generic', model: '', lambdaDU: 150, lambdaDD: 0, lambdaSU: 0, lambdaSD: 300, elementType: 'A', systematicCapability: 3, ptc: 95, source: 'Example only – replace with certificate data', signal: '24 V DC', terminals: '1 / 2' },
    { id: 'ex-act', tag: 'EX-ACT', name: 'EXAMPLE spring-return actuator', category: 'final', manufacturer: 'Generic', model: '', lambdaDU: 200, lambdaDD: 0, lambdaSU: 0, lambdaSD: 250, elementType: 'A', systematicCapability: 3, ptc: 90, source: 'Example only – replace with certificate data', signal: 'Pneumatic' },
    { id: 'ex-bv', tag: 'EX-BV', name: 'EXAMPLE ball valve, full stroke tested', category: 'final', manufacturer: 'Generic', model: '', lambdaDU: 600, lambdaDD: 0, lambdaSU: 0, lambdaSD: 0, elementType: 'A', systematicCapability: 3, ptc: 80, source: 'Example only – replace with certificate data', signal: 'Mechanical' },
  ].map(normaliseEquipment);

  // Manufacturer data built into the app. Added to every user's library once
  // (if they later delete an item it is not added back).
  const STA_SOURCE = 'exida certificate MII 1103026 C001 Rev 4.0 (31 Dec 2024); safety manual 225-748-01Q';
  const STA_NOTES = 'Logic solver / trip amplifier, mA or V input. Certificate: SIL 2 at HFT 0, SIL 3 at HFT 1 (Route 1H). Proof test coverage not on certificate – set from the safety manual proof test procedure.';
  const BUILTIN_LIBRARY = [
    { id: 'moore-sta-hlprg-relay', tag: 'STA-HLPRG-RLY', name: 'Moore Industries STA safety trip alarm, HLPRG, relay output', category: 'logic', manufacturer: 'Moore Industries', model: 'STA/HLPRG/3PRG/U [DIN]', lambdaDU: 90.8, lambdaDD: 571.9, lambdaSU: 648.3, lambdaSD: 65.7, elementType: 'B', systematicCapability: 3, ptc: 100, source: STA_SOURCE, notes: STA_NOTES, signal: 'Logic', terminals: 'TX / +I', terminalsOut: 'CM1-NO1 / CM2-NO2', route: '1H' },
    { id: 'moore-sta-hlprg-ao', tag: 'STA-HLPRG-AO', name: 'Moore Industries STA safety trip alarm, HLPRG, analog output (-AO)', category: 'logic', manufacturer: 'Moore Industries', model: 'STA/HLPRG/3PRG/U/-AO [DIN]', lambdaDU: 92.7, lambdaDD: 578.9, lambdaSU: 653.6, lambdaSD: 65.7, elementType: 'B', systematicCapability: 3, ptc: 100, source: STA_SOURCE, notes: STA_NOTES, signal: 'Logic', terminals: 'TX / +I', terminalsOut: '+Io / −Io', route: '1H' },
    { id: 'pilz-777587', tag: 'PZE-X4.1P', name: 'Pilz PZE X4.1P contact expansion module, 24 V DC, 4 N/O safety contacts', category: 'other', manufacturer: 'Pilz', model: 'PZE X4.1P 24VDC 4n/o (777587)', lambdaDU: 2.31, lambdaDD: 0, lambdaSU: 0, lambdaSD: 0, elementType: 'B', systematicCapability: 3, archSilCert: 3, ptc: 100, signal: 'Relay contact', terminals: 'K1 / K2 / U', terminalsOut: '13-14 / 23-24 / 33-34 / 43-44',
      source: 'Pilz operating manual PZE X4.1P 1003203-EN-09: PL e, Cat. 4, SIL CL 3, PFHd 2.31E-09/h, IEC 61511 SIL 3, PFD 2.03E-06, TM 20 years',
      notes: 'Pilz gives PFHd/PFD, not FMEDA rates. λDU entered as PFHd (2.31 FIT) as a conservative single-element equivalent. Internally dual-channel, so certified SIL 3 capability is used for architectural constraints. Data only valid within the relay service life graphs; for SIL CL 3 the safety contacts must switch at least once a month (SIL CL 2: once a year). Achievable SIL limited by the base unit.' },
    { id: 'foxboro-idp10s-hart', tag: 'IDP10S', name: 'Schneider Electric Foxboro IDP10S differential pressure transmitter, HART (SIL 2)', category: 'sensor', manufacturer: 'Schneider Electric (Foxboro)', model: 'IDP10S, HART electronics', lambdaDU: 58, lambdaDD: 356, lambdaSU: 698, lambdaSD: 0, elementType: 'B', systematicCapability: 3, ptc: 100, signal: '4-20 mA', terminals: '+ / −', route: '1H',
      source: 'Schneider product specification PSS 2A-1S10 A (16 Jan 2020): λ 1113, λS 698, λDD 356, λDU 58 FIT, SFF 94.76%, PFDavg 2.6E-4 (1 year); TÜV SIL 2 at HFT 0, SIL 3 in 1oo2',
      notes: 'HART (-T) version only. λS given as a single figure (entered under λSU). λDD assumes the logic solver detects over- and under-range currents. Proof test interval up to 5 years for SIL 2. Route not named on the spec sheet – SIL claim is SFF/type based, so Route 1H used. Systematic capability not stated on the spec sheet (SC 3 implied by the SIL 3 1oo2 claim) – confirm on the TÜV certificate. Proof test coverage not on spec sheet – set from the safety manual.' },
    { id: 'norbro-40r-sr', tag: 'NORBRO-40R-SR', name: 'Flowserve Norbro 40R rack & pinion actuator, spring return, de-energise to trip', category: 'final', manufacturer: 'Flowserve (Norbro)', model: '40R Series spring return, sizes 05–42', lambdaDU: 372, lambdaDD: 0, lambdaSU: 305, lambdaSD: 0, elementType: 'A', systematicCapability: 3, ptc: 100, signal: 'Pneumatic', route: '2H',
      source: 'exida certificate FLO 1303024 C007 Rev 4.0 (27 Aug 2025); assessment report FLO 13/03-0024 R007 V3R3; safety manual FLOSILNOR334040R Rev 2',
      notes: 'Actuator only – add the valve, solenoid and any other final element parts separately. Certificate: Type A, Route 2H device – architectural constraints by HFT (IEC 61508-2 Route 2H / IEC 61511 Table 6), not SFF (45%). Full stroke proof test assumed, no PVST credit. Proof test coverage not on certificate – set from the safety manual.' },
  ].map(normaliseEquipment);
  // Earlier shipped values that have since been corrected (matched exactly)
  const BUILTIN_CORRECTIONS = {
    // IDP10S first shipped with the IDP05S (PSS 2A-1S05 A) figures by mistake
    'foxboro-idp10s-hart': { lambdaDU: 62, lambdaDD: 996, lambdaSU: 1340 },
  };
  const BUILTIN_SEEN_KEY = 'silcheck.builtinSeen.v1';

  function addBuiltins(list) {
    let seen = [];
    try { seen = JSON.parse(localStorage.getItem(BUILTIN_SEEN_KEY) || '[]'); } catch (e) { /* ignore */ }
    let changed = false;
    // Fill in wiring data added in later versions (never overwrites user values)
    for (const e of list) {
      const src = BUILTIN_LIBRARY.find((b) => b.id === e.id) || EXAMPLE_LIBRARY.find((b) => b.id === e.id);
      if (!src) continue;
      // Corrected manufacturer data: replace only if the record still holds
      // exactly the values we shipped before (i.e. the user hasn't edited it)
      const fix = BUILTIN_CORRECTIONS[e.id];
      if (fix && Object.entries(fix).every(([k, v]) => String(e[k]) === String(v))) {
        const b = BUILTIN_LIBRARY.find((x) => x.id === e.id);
        for (const f of ['lambdaDU', 'lambdaDD', 'lambdaSU', 'lambdaSD', 'sff', 'systematicCapability', 'elementType', 'source', 'notes', 'route']) e[f] = b[f];
        changed = true;
      }
      for (const f of ['signal', 'terminals', 'terminalsOut', 'route']) {
        if (!e[f] && src[f]) { e[f] = src[f]; changed = true; }
      }
    }
    for (const b of BUILTIN_LIBRARY) {
      if (seen.includes(b.id)) continue;
      if (!list.some((e) => e.id === b.id)) list.push({ ...b });
      seen.push(b.id);
      changed = true;
    }
    if (changed) {
      try { localStorage.setItem(BUILTIN_SEEN_KEY, JSON.stringify(seen)); } catch (e) { /* ignore */ }
      saveLibrary(list);
    }
    return list;
  }

  // ---------------------------------------------------------------------------
  // Library persistence
  // ---------------------------------------------------------------------------
  function loadLibrary() {
    let list;
    try {
      const raw = localStorage.getItem(LIB_KEY);
      if (raw === null) list = EXAMPLE_LIBRARY.map((e) => ({ ...e }));
      else {
        const data = JSON.parse(raw);
        list = Array.isArray(data) ? data.map(normaliseEquipment) : [];
      }
    } catch (e) {
      console.warn('Could not read library', e);
      list = EXAMPLE_LIBRARY.map((e) => ({ ...e }));
    }
    return addBuiltins(list);
  }

  function saveLibrary(list) {
    try {
      localStorage.setItem(LIB_KEY, JSON.stringify(list));
      return true;
    } catch (e) {
      console.warn('Could not save library', e);
      return false;
    }
  }

  function exportLibrary(list) {
    return JSON.stringify(
      { format: LIB_FORMAT, version: 1, exportedAt: new Date().toISOString(), equipment: list },
      null, 2
    );
  }

  /** Parse a library file (JSON export, a .silcheck file, or CSV). */
  function parseLibrary(text, filename) {
    const trimmed = text.trim();
    if (/\.csv$/i.test(filename || '') || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
      return parseCsv(trimmed).map(normaliseEquipment);
    }
    const data = JSON.parse(trimmed);
    if (Array.isArray(data)) return data.map(normaliseEquipment);
    if (data.format === LIB_FORMAT && Array.isArray(data.equipment)) return data.equipment.map(normaliseEquipment);
    if (data.format === FILE_FORMAT && data.equipment) return Object.values(data.equipment).map(normaliseEquipment);
    throw new Error('Not a SilCheck library file.');
  }

  // Minimal RFC4180 CSV parser; header row maps to equipment field names
  function parseCsv(text) {
    const rows = [];
    let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
        else if (c === '"') q = false;
        else field += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    if (rows.length < 2) return [];
    const header = rows[0].map((h) => h.trim());
    const lookup = {};
    header.forEach((h, i) => {
      const match = EQUIPMENT_FIELDS.find((f) => f.toLowerCase() === h.toLowerCase());
      if (match) lookup[i] = match;
    });
    return rows.slice(1).filter((r) => r.some((v) => v.trim() !== '')).map((r) => {
      const o = {};
      r.forEach((v, i) => { if (lookup[i]) o[lookup[i]] = v.trim(); });
      return o;
    });
  }

  function libraryToCsv(list) {
    const esc = (v) => {
      const s = String(v ?? '');
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [EQUIPMENT_FIELDS.join(','), ...list.map((e) => EQUIPMENT_FIELDS.map((f) => esc(e[f])).join(','))].join('\r\n');
  }

  // ---------------------------------------------------------------------------
  // SIL check files
  // ---------------------------------------------------------------------------
  function newSubsystem(name, role, extra) {
    return {
      id: uid('ss'),
      name,
      role,
      architecture: '1oo1',
      proofTestMonths: 12,
      mttrHours: 8,
      beta: 10,
      betaD: 5,
      missionYears: 20,
      elements: [],
      ...extra,
    };
  }

  function newCheck() {
    return {
      format: FILE_FORMAT,
      version: FILE_VERSION,
      sif: {
        docNo: '', revision: 'A', tag: '', description: '', hazard: '',
        preparedBy: '', checkedBy: '', date: new Date().toISOString().slice(0, 10),
        mode: 'low', archMethod: 'element', targetSil: 2, requiredRrf: '', notes: '',
      },
      subsystems: [
        newSubsystem('Sensors', 'sensor'),
        newSubsystem('Logic solver', 'logic', { proofTestMonths: 60 }),
        newSubsystem('Final elements', 'final'),
      ],
      // Snapshot of every equipment record used, so the file is self-contained
      equipment: {},
      // Loop drawing: header fields and per-row wiring overrides
      loop: { drawingNo: '', revision: '', jbTag: 'JB-01', marshTag: 'MC-01', sisTag: 'SIS-01', rows: {} },
    };
  }

  function serialiseCheck(check, results) {
    // Drop snapshot entries that are no longer referenced
    const used = new Set();
    check.subsystems.forEach((s) => s.elements.forEach((e) => used.add(e.equipmentId)));
    const equipment = {};
    for (const id of used) if (check.equipment[id]) equipment[id] = check.equipment[id];
    const out = {
      ...check,
      format: FILE_FORMAT,
      version: FILE_VERSION,
      savedAt: new Date().toISOString(),
      equipment,
    };
    if (results) {
      out.resultsSummary = {
        mode: results.mode,
        total: results.total,
        rrf: results.rrf,
        achievedSil: results.achievedSil,
        probSil: results.probSil,
        archSil: results.archSil,
        scSil: results.scSil,
        pass: results.pass,
      };
    }
    return JSON.stringify(out, null, 2);
  }

  function parseCheck(text) {
    const data = JSON.parse(text);
    if (data.format !== FILE_FORMAT) throw new Error('This is not a SilCheck file.');
    if (data.version > FILE_VERSION) throw new Error('This file was saved by a newer version of SilCheck.');
    const base = newCheck();
    const check = {
      format: FILE_FORMAT,
      version: FILE_VERSION,
      sif: { ...base.sif, ...(data.sif || {}), archMethod: 'element' },
      subsystems: (data.subsystems || []).map((s) => ({
        ...newSubsystem(s.name || 'Subsystem', s.role || 'other'),
        ...s,
        id: s.id || uid('ss'),
        elements: (s.elements || []).map((e) => ({ id: e.id || uid('el'), equipmentId: e.equipmentId, qty: e.qty || 1, tag: e.tag || '', route: ['1H', '2H'].includes(e.route) ? e.route : '' })),
      })),
      equipment: {},
      loop: { ...base.loop, ...(data.loop || {}), rows: { ...((data.loop || {}).rows || {}) } },
    };
    for (const [id, e] of Object.entries(data.equipment || {})) check.equipment[id] = normaliseEquipment({ ...e, id });
    return check;
  }

  function saveDraft(check, fileName) {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ check, fileName })); } catch (e) { /* ignore */ }
  }
  function loadDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      return { check: parseCheck(JSON.stringify(d.check)), fileName: d.fileName };
    } catch (e) { return null; }
  }

  // ---------------------------------------------------------------------------
  // Browser file helpers (File System Access API with download fallback)
  // ---------------------------------------------------------------------------
  const canPick = typeof window !== 'undefined' && 'showSaveFilePicker' in window;

  async function writeToHandle(handle, text) {
    const w = await handle.createWritable();
    await w.write(text);
    await w.close();
  }

  async function saveFile({ text, suggestedName, handle, description, extension, mime }) {
    if (handle) {
      await writeToHandle(handle, text);
      return { handle, name: handle.name };
    }
    if (canPick) {
      try {
        const h = await window.showSaveFilePicker({
          suggestedName,
          types: [{ description, accept: { [mime]: [extension] } }],
        });
        await writeToHandle(h, text);
        return { handle: h, name: h.name };
      } catch (e) {
        if (e.name === 'AbortError') return null;
        // fall through to download (e.g. inside a sandboxed iframe)
      }
    }
    const name = await download(text, suggestedName, mime);
    if (!name) return null;
    return { handle: null, name };
  }

  // When running as a page on claude.ai, files are offered through the
  // platform's downloads capability (plain downloads are blocked there).
  let hostDl;
  function hostDownloads() {
    if (hostDl === undefined) {
      hostDl = typeof window !== 'undefined' && window.claude && typeof window.claude.use === 'function'
        ? window.claude.use('downloads').catch(() => null)
        : Promise.resolve(null);
    }
    return hostDl;
  }

  /** Returns the saved file name, or null if the viewer declined. */
  async function download(text, name, mime) {
    const dl = await hostDownloads();
    if (dl) {
      // The platform only accepts common extensions
      const filename = /\.silcheck$/i.test(name) ? name + '.json' : name;
      try {
        await dl.save({ filename, data: text });
        return filename;
      } catch (e) {
        if (e && e.code === 'declined') return null;
        if (e && e.code === 'host_unavailable') throw new Error('this app cannot save files – open the page in a browser or on a computer');
        throw new Error((e && e.message) || 'download not available here');
      }
    }
    const blob = new Blob([text], { type: mime || 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    return name;
  }

  async function openWithPicker() {
    const [h] = await window.showOpenFilePicker({
      types: [{ description: 'SilCheck file', accept: { 'application/json': ['.silcheck', '.json'] } }],
    });
    const file = await h.getFile();
    return { handle: h, name: file.name, text: await file.text() };
  }

  root.SilStore = {
    uid, normaliseEquipment, BUILTIN_LIBRARY, sameCalcData, EQUIPMENT_FIELDS,
    loadLibrary, saveLibrary, exportLibrary, parseLibrary, libraryToCsv,
    newCheck, newSubsystem, serialiseCheck, parseCheck, saveDraft, loadDraft,
    saveFile, download, hostDownloads, openWithPicker, canPick,
  };
})(typeof self !== 'undefined' ? self : this);
