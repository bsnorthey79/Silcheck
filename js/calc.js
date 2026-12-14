/*
 * SilCheck calculation engine
 *
 * Implements the simplified reliability equations of IEC 61508-6:2010 Annex B
 * for low-demand (PFDavg) and high-demand / continuous (PFH) modes, plus the
 * architectural-constraint (HFT / SFF) and systematic-capability checks used
 * when verifying a SIF against IEC 61511-1:2016.
 *
 * Units used internally:
 *   failure rates  - per hour (equipment records store FIT = 1e-9 / h)
 *   times          - hours
 *
 * Works both in the browser (window.SilCalc) and in Node (module.exports).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SilCalc = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FIT = 1e-9;
  const HOURS_PER_YEAR = 8760;
  const HOURS_PER_MONTH = HOURS_PER_YEAR / 12;

  const ARCHITECTURES = {
    '1oo1': { m: 1, n: 1 },
    '1oo2': { m: 1, n: 2 },
    '2oo2': { m: 2, n: 2 },
    '1oo3': { m: 1, n: 3 },
    '2oo3': { m: 2, n: 3 },
    '3oo3': { m: 3, n: 3 },
  };

  // ---------------------------------------------------------------------------
  // SIL bands
  // ---------------------------------------------------------------------------
  function silFromPfd(pfd) {
    if (!(pfd > 0)) return null;
    if (pfd < 1e-5) return 4; // better than SIL 4 band - cap at 4
    if (pfd < 1e-4) return 4;
    if (pfd < 1e-3) return 3;
    if (pfd < 1e-2) return 2;
    if (pfd < 1e-1) return 1;
    return 0;
  }

  function silFromPfh(pfh) {
    if (!(pfh > 0)) return null;
    if (pfh < 1e-8) return 4;
    if (pfh < 1e-7) return 3;
    if (pfh < 1e-6) return 2;
    if (pfh < 1e-5) return 1;
    return 0;
  }

  // ---------------------------------------------------------------------------
  // Architectural constraints
  // ---------------------------------------------------------------------------

  // IEC 61511-1:2016 Table 6 - max SIL claimable for a given HFT
  function archSil61511(hft, mode) {
    if (hft < 0) return 0;
    if (mode === 'low') {
      if (hft === 0) return 2;
      if (hft === 1) return 3;
      return 4;
    }
    // high demand / continuous
    if (hft === 0) return 1;
    if (hft === 1) return 3;
    return 4;
  }

  // IEC 61508-2:2010 Route 1H, Tables 2 (type A) and 3 (type B)
  // rows: SFF band (<60, 60-<90, 90-<99, >=99); cols: HFT 0,1,2
  const ROUTE_1H = {
    A: [
      [1, 2, 3],
      [2, 3, 4],
      [3, 4, 4],
      [3, 4, 4],
    ],
    B: [
      [0, 1, 2],
      [1, 2, 3],
      [2, 3, 4],
      [3, 4, 4],
    ],
  };

  function sffBand(sff) {
    if (sff < 0.6) return 0;
    if (sff < 0.9) return 1;
    if (sff < 0.99) return 2;
    return 3;
  }

  function archSilRoute1H(hft, sff, type) {
    if (hft < 0) return 0;
    const table = ROUTE_1H[type === 'A' ? 'A' : 'B'];
    return table[sffBand(sff)][Math.min(hft, 2)];
  }

  // ---------------------------------------------------------------------------
  // Equipment helpers
  // ---------------------------------------------------------------------------
  function num(v, dflt) {
    const n = typeof v === 'string' ? parseFloat(v) : v;
    return Number.isFinite(n) ? n : dflt;
  }

  /** Failure rates of one equipment record, converted from FIT to per hour. */
  function equipmentRates(eq) {
    return {
      du: num(eq.lambdaDU, 0) * FIT,
      dd: num(eq.lambdaDD, 0) * FIT,
      su: num(eq.lambdaSU, 0) * FIT,
      sd: num(eq.lambdaSD, 0) * FIT,
    };
  }

  /** Safe failure fraction - uses the stated SFF if given, otherwise computed. */
  function equipmentSff(eq) {
    const stated = num(eq.sff, NaN);
    if (Number.isFinite(stated)) return stated > 1 ? stated / 100 : stated;
    const r = equipmentRates(eq);
    const total = r.du + r.dd + r.su + r.sd;
    if (total <= 0) return 0;
    return (r.sd + r.su + r.dd) / total;
  }

  /**
   * Combine the elements of one channel (elements in series, e.g. transmitter
   * + barrier + AI card). Returns summed rates and a lambda-DU weighted PTC.
   */
  function channelRates(elements) {
    const acc = { du: 0, dd: 0, su: 0, sd: 0, duTested: 0 };
    for (const el of elements) {
      const qty = Math.max(1, Math.round(num(el.qty, 1)));
      const r = equipmentRates(el.equipment);
      const ptc = clamp01(num(el.equipment.ptc, 100) / 100);
      acc.du += r.du * qty;
      acc.dd += r.dd * qty;
      acc.su += r.su * qty;
      acc.sd += r.sd * qty;
      acc.duTested += r.du * qty * ptc;
    }
    acc.ptc = acc.du > 0 ? acc.duTested / acc.du : 1;
    return acc;
  }

  function clamp01(x) {
    return Math.min(1, Math.max(0, x));
  }

  // ---------------------------------------------------------------------------
  // IEC 61508-6 Annex B simplified equations
  // ---------------------------------------------------------------------------

  /**
   * PFDavg for a group of n identical channels voting MooN (low demand).
   * p: { du, dd, T1, MTTR, MRT, beta, betaD }
   */
  function pfdavg(arch, p) {
    const { du, dd, T1, MTTR, MRT, beta, betaD } = p;
    const d = du + dd;
    if (d <= 0) return 0;
    const tCE = (du / d) * (T1 / 2 + MRT) + (dd / d) * MTTR;
    const tGE = (du / d) * (T1 / 3 + MRT) + (dd / d) * MTTR;
    const tG2E = (du / d) * (T1 / 4 + MRT) + (dd / d) * MTTR;
    const ind = (1 - betaD) * dd + (1 - beta) * du; // independent dangerous rate
    const ccf = betaD * dd * MTTR + beta * du * (T1 / 2 + MRT);

    switch (arch) {
      case '1oo1':
        return d * tCE;
      case '2oo2':
        return 2 * d * tCE;
      case '3oo3':
        return 3 * d * tCE;
      case '1oo2':
        return 2 * ind * ind * tCE * tGE + ccf;
      case '2oo3':
        return 6 * ind * ind * tCE * tGE + ccf;
      case '1oo3':
        return 6 * ind * ind * ind * tCE * tGE * tG2E + ccf;
      default:
        throw new Error('Unsupported architecture: ' + arch);
    }
  }

  /** PFH (average frequency of dangerous failure per hour), high demand. */
  function pfh(arch, p) {
    const { du, dd, T1, MTTR, MRT, beta, betaD } = p;
    const d = du + dd;
    if (d <= 0) return 0;
    const tCE = (du / d) * (T1 / 2 + MRT) + (dd / d) * MTTR;
    const tGE = (du / d) * (T1 / 3 + MRT) + (dd / d) * MTTR;
    const ind = (1 - betaD) * dd + (1 - beta) * du;
    const indDU = (1 - beta) * du;

    switch (arch) {
      case '1oo1':
        return du;
      case '2oo2':
        return 2 * du;
      case '3oo3':
        return 3 * du;
      case '1oo2':
        return 2 * ind * indDU * tCE + beta * du;
      case '2oo3':
        return 6 * ind * indDU * tCE + beta * du;
      case '1oo3':
        return 6 * ind * ind * indDU * tCE * tGE + beta * du;
      default:
        throw new Error('Unsupported architecture: ' + arch);
    }
  }

  // ---------------------------------------------------------------------------
  // Subsystem + SIF evaluation
  // ---------------------------------------------------------------------------

  /**
   * Evaluate one subsystem.
   * sub: {
   *   name, architecture, elements: [{ equipment, qty }],
   *   proofTestMonths, mttrHours, mrtHours (optional, default = MTTR),
   *   beta (%), betaD (%), missionYears
   * }
   */
  function evaluateSubsystem(sub, mode, archMethod) {
    const warnings = [];
    const arch = ARCHITECTURES[sub.architecture] ? sub.architecture : '1oo1';
    const { m, n } = ARCHITECTURES[arch];
    const hft = n - m;
    const elements = (sub.elements || []).filter((e) => e && e.equipment);

    if (!elements.length) {
      warnings.push(`${sub.name || 'Subsystem'}: no equipment selected.`);
    }

    const T1 = num(sub.proofTestMonths, 12) * HOURS_PER_MONTH;
    const MTTR = num(sub.mttrHours, 8);
    const MRT = num(sub.mrtHours, MTTR);
    const beta = num(sub.beta, 10) / 100;
    const betaD = num(sub.betaD, num(sub.beta, 10) / 2) / 100;
    const missionYears = num(sub.missionYears, 20);
    const MT = missionYears * HOURS_PER_YEAR;

    const rates = channelRates(elements);

    // Imperfect proof testing: the untested fraction of lambda-DU is only
    // revealed at the end of the mission time (overhaul / replacement).
    // Applied via an effective test interval - exact for single channels,
    // a recognised approximation for redundant groups.
    const T1eff = n === 0 ? T1 : rates.ptc * T1 + (1 - rates.ptc) * Math.max(MT, T1);
    if (rates.ptc < 1 && MT < T1) {
      warnings.push(`${sub.name}: mission time is shorter than the proof test interval.`);
    }

    const params = { du: rates.du, dd: rates.dd, T1: T1eff, MTTR, MRT, beta, betaD };
    const value = mode === 'low' ? pfdavg(arch, params) : pfh(arch, params);

    if (n > 1 && (beta < 0.005 || beta > 0.2)) {
      warnings.push(`${sub.name}: beta of ${(beta * 100).toFixed(1)}% is outside the usual 0.5–20% range.`);
    }
    if (mode === 'low' && rates.du * T1eff > 0.1) {
      warnings.push(`${sub.name}: λDU·T1 > 0.1 – simplified equations become non-conservative; consider a shorter test interval.`);
    }

    // Architectural constraints - each element in the channel is limited by
    // the group's HFT; the subsystem is limited by its weakest element.
    let archSil = elements.length ? 4 : 0;
    let scSil = elements.length ? 4 : 0;
    const elementResults = elements.map((el) => {
      const eq = el.equipment;
      const sff = equipmentSff(eq);
      // Route per element ('element' method): Route 1H uses the SFF / type
      // tables of IEC 61508-2; Route 2H (and elements with no route stated)
      // use the HFT requirements, which match IEC 61511-1 Table 6.
      // Route for this element in this SIF: the user's choice on the SIL check
      // row, else the equipment's certified route
      const stated = el.route || eq.route || '';
      const route = archMethod === 'route1h' ? '1H' : archMethod === '61511' ? '2H' : stated === '1H' ? '1H' : '2H';
      let limit = route === '1H' ? archSilRoute1H(hft, sff, eq.elementType) : archSil61511(hft, mode);
      if (archMethod === 'element' && !stated) {
        warnings.push(`${sub.name}: ${eq.tag || eq.name || 'equipment'} has no Route 1H/2H stated – HFT table (Route 2H / IEC 61511 Table 6) used.`);
      }
      // Devices with internal redundancy (e.g. dual-channel safety relays)
      // whose certificate states the SIL they can be used to as a single unit
      const cert = Math.round(num(eq.archSilCert, 0));
      if (cert > 0) limit = Math.min(4, Math.max(limit, cert + hft));
      const sc = Math.round(num(eq.systematicCapability, 0));
      archSil = Math.min(archSil, limit);
      scSil = Math.min(scSil, sc);
      if (!sc) warnings.push(`${sub.name}: ${eq.tag || eq.name || 'equipment'} has no systematic capability stated.`);
      // Weight used to apportion the subsystem result between its elements:
      // the element's own single-channel PFD (low demand) or lambda-DU (high
      // demand). Exact for 1oo1 / NooN groups; an approximation for redundant
      // groups, where the CCF and independent terms do not split linearly.
      const qty = Math.max(1, Math.round(num(el.qty, 1)));
      const r = equipmentRates(eq);
      const ptcEl = clamp01(num(eq.ptc, 100) / 100);
      const tEl = ptcEl * T1 + (1 - ptcEl) * Math.max(MT, T1);
      const weight = qty * (mode === 'low' ? r.du * (tEl / 2 + MRT) + r.dd * MTTR : r.du);
      return { rowId: el.rowId, userTag: el.userTag || '', id: eq.id, tag: eq.tag, name: eq.name, qty, route, sff, archLimit: limit, sc, weight };
    });
    const wTotal = elementResults.reduce((a, e) => a + e.weight, 0);
    for (const e of elementResults) e.subShare = wTotal > 0 ? e.weight / wTotal : 0;

    return {
      name: sub.name,
      role: sub.role,
      architecture: arch,
      hft,
      lambdaDU: rates.du,
      lambdaDD: rates.dd,
      lambdaSU: rates.su,
      lambdaSD: rates.sd,
      ptc: rates.ptc,
      T1,
      T1eff,
      value, // PFDavg (low) or PFH (high)
      archSil,
      scSil,
      elements: elementResults,
      warnings,
    };
  }

  /**
   * Evaluate a whole SIF (SIL check).
   * sif: { mode: 'low'|'high', archMethod: 'element'|'61511'|'route1h',
   *        targetSil, requiredRrf (optional), subsystems: [...] }
   */
  function evaluateSif(sif) {
    const mode = sif.mode === 'high' ? 'high' : 'low';
    const archMethod = ['route1h', '61511'].includes(sif.archMethod) ? sif.archMethod : 'element';
    const subs = (sif.subsystems || []).map((s) => evaluateSubsystem(s, mode, archMethod));

    const total = subs.reduce((a, s) => a + s.value, 0);
    const probSil = mode === 'low' ? silFromPfd(total) : silFromPfh(total);
    const archSil = subs.length ? Math.min(...subs.map((s) => s.archSil)) : 0;
    const scSil = subs.length ? Math.min(...subs.map((s) => s.scSil)) : 0;
    const achievedSil = subs.length && total > 0 ? Math.min(probSil, archSil, scSil) : 0;
    const targetSil = Math.round(num(sif.targetSil, 0));
    const rrf = mode === 'low' && total > 0 ? 1 / total : null;
    const requiredRrf = num(sif.requiredRrf, NaN);

    const warnings = subs.flatMap((s) => s.warnings);
    if (!subs.length) warnings.push('No subsystems defined.');

    const rrfOk = Number.isFinite(requiredRrf) && rrf != null ? rrf >= requiredRrf : null;
    const silOk = targetSil > 0 ? achievedSil >= targetSil : null;

    return {
      mode,
      archMethod,
      subsystems: subs.map((s) => {
        const share = total > 0 ? s.value / total : 0;
        return {
          ...s,
          share,
          elements: s.elements.map((e) => ({ ...e, value: s.value * e.subShare, share: share * e.subShare })),
        };
      }),
      total,
      rrf,
      requiredRrf: Number.isFinite(requiredRrf) ? requiredRrf : null,
      probSil,
      archSil,
      scSil,
      achievedSil,
      targetSil,
      silOk,
      rrfOk,
      pass: silOk !== false && rrfOk !== false && targetSil > 0,
      warnings,
    };
  }

  return {
    FIT,
    HOURS_PER_YEAR,
    HOURS_PER_MONTH,
    ARCHITECTURES,
    silFromPfd,
    silFromPfh,
    archSil61511,
    archSilRoute1H,
    equipmentSff,
    channelRates,
    pfdavg,
    pfh,
    evaluateSubsystem,
    evaluateSif,
  };
});
