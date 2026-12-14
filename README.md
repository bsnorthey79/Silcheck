# SilCheck

A browser-based SIL verification tool for safety instrumented functions (SIFs), aligned to IEC 61511 and the simplified equations of IEC 61508-6 Annex B.

- **Equipment library** – create equipment records holding the data used in SIL calculations (λDU, λDD, λSU, λSD in FIT, element type A/B, systematic capability, SFF, proof test coverage, certificate reference).
- **SIL checks** – enter your own instrument tag against each item (e.g. PT6151A; for redundant voting give one per channel, comma-separated, or one tag and the app adds A/B/C). Build a SIF from subsystems (sensors, logic solver, final elements, or your own), set voting (1oo1, 1oo2, 2oo2, 1oo3, 2oo3, 3oo3), proof test interval, MTTR, β / βD and mission time, then pull equipment from the library into each channel.
- **Results** – each equipment item's % contribution to the total, PFDavg / RRF (low demand) or PFH (high demand), SIL from probability, architectural constraints (IEC 61511-1 Table 6 or IEC 61508-2 Route 1H) and systematic capability; achieved SIL is the lowest of the three. Contribution per subsystem and warnings.
- **Files** – save and open `.silcheck` files. Each file carries a copy of the equipment data it uses, so results never change silently when the library is edited; the app flags any equipment whose library data has changed and lets you update it.
- **Loop drawing** – an ISA-5.4 style loop diagram (Field / Junction box / Marshalling / SIS) drawn from the SIL check's equipment, with an editable wiring schedule: tags, cables, cores and terminals at each point. Defaults come from each equipment item's terminal data and automatic numbering; anything you type overrides them and is saved in the `.silcheck` file. Print on A3 landscape or download as SVG.
- **Report** – printable verification report including the loop drawing (use *Save as PDF* in the print dialog).

No install or server is needed.

## Running it

Open `index.html` in Chrome or Edge (double-clicking it works). In Chrome/Edge, *Save* writes straight back to the file you opened; in other browsers files are downloaded.

To get a single file you can share or put on a network drive:

```
npm run build      # writes dist/silcheck.html
```

To host it for a team, enable GitHub Pages on this repository (Settings → Pages → deploy from branch, root folder).

## Using it

1. **Equipment library** tab → *+ New equipment*, enter data from the SIL certificate / FMEDA. Import/export the library as JSON, or import a CSV using the columns in `examples/equipment-import-template.csv`.
2. **SIL check** tab → fill in the SIF details, target SIL and (optionally) required RRF from LOPA.
3. In each subsystem pick the voting and test parameters, then *+ Add equipment*. Items listed in one subsystem are in series within each channel (e.g. transmitter + barrier + AI card); the voting applies to identical channels.
4. *Save* (Ctrl+S) / *Save as* (Ctrl+Shift+S). *Report* prints the verification report.

The library lives in the browser's local storage. Export it to back it up or share it; opening a `.silcheck` file adds any equipment it contains that your library doesn't have.

## Calculation basis

| | |
|---|---|
| PFDavg / PFH | IEC 61508-6:2010 Annex B simplified equations (tCE, tGE, β, βD, MTTR, MRT = MTTR) |
| Imperfect proof test | Effective interval `T1eff = PTC·T1 + (1−PTC)·MT`, with PTC weighted by λDU across a channel. Exact for 1oo1; an accepted approximation for redundant groups |
| Architectural constraints | Assessed per element on the SIL check row: each item's Route defaults to its certified route (from the equipment library) and can be changed per row. Route 1H uses IEC 61508-2 Tables 2/3 (HFT + SFF + type A/B); Route 2H, or no route stated, uses the HFT requirements (same as IEC 61511-1:2016 Table 6). The Arch. column shows each item's limit; the subsystem and SIF take the lowest |
| Systematic capability | Lowest SC of any element in the SIF (no credit taken for diverse redundancy) |
| SIL bands | Low demand: PFDavg 10⁻²–10⁻¹ SIL 1 … 10⁻⁵–10⁻⁴ SIL 4. High demand: PFH 10⁻⁶–10⁻⁵ SIL 1 … 10⁻⁹–10⁻⁸ SIL 4 |

Manufacturer data built into the app (added to your library automatically, once) is kept in `js/storage.js` (`BUILTIN_LIBRARY`) and exported to `library/` for import elsewhere:

- Moore Industries STA safety trip alarm, HLPRG – relay output and analog output (exida certificate MII 1103026 C001 Rev 4.0)
- Pilz PZE X4.1P contact expansion module, 777587 (operating manual 1003203-EN-09). Pilz publishes PFHd/PFD rather than FMEDA rates, so λDU is entered as the PFHd (conservative) and the certified SIL 3 single-unit capability is used for architectural constraints
- Schneider Electric Foxboro IDP10S differential pressure transmitter, HART (PSS 2A-1S10 A, Jan 2020: λDU 58 FIT, SFF 94.76%)
- Flowserve Norbro 40R actuator, spring return, de-energise to trip (exida certificate FLO 1303024 C007 Rev 4.0)

For devices with internal redundancy (e.g. dual-channel safety relays), set *Certified SIL as single unit* in the equipment editor; this is used instead of the SFF/HFT tables when it gives a higher limit.

The example library entries (tags `EX-…`) are illustrative generic values, not certificate data – replace them with your own.

Results should be reviewed by a competent person before being relied on, in line with your FSMS.

## Development

```
npm test           # calculation engine tests (Node 18+)
```

- `js/calc.js` – calculation engine (no DOM; runs in Node and the browser)
- `js/loop.js` – loop model and SVG loop drawing
- `js/storage.js` – library storage, file format, import/export
- `js/app.js` – user interface
- `examples/` – example SIL check, library and CSV template

### File format

`.silcheck` files are JSON:

```json
{
  "format": "silcheck",
  "version": 1,
  "sif": { "docNo": "", "tag": "", "mode": "low", "archMethod": "61511", "targetSil": 2, "requiredRrf": 200, "...": "" },
  "subsystems": [
    { "name": "Sensors", "architecture": "1oo2", "proofTestMonths": 12, "mttrHours": 8, "beta": 10, "betaD": 5,
      "missionYears": 20, "elements": [{ "equipmentId": "ex-pt", "qty": 1 }] }
  ],
  "equipment": { "ex-pt": { "tag": "EX-PT", "lambdaDU": 40, "lambdaDD": 300, "...": "" } },
  "resultsSummary": { "total": 0.0102, "rrf": 98, "achievedSil": 1 }
}
```
