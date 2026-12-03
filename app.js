/* Pocketbook — a monthly spending tracker (Standard Notes editor or standalone).
 * Internal ids (APP, localStorage keys, the ext.json identifier) still say "spending" so existing notes,
 * installs and browser data keep working after the rename.
 * The note's text is JSON: { app: "sn-spending", v: 1, totalTarget, codes: [...], entries: [...] }.
 * Amounts are positive for spending, negative for money coming in (refunds, growth income).
 */
(function () {
  "use strict";
  var VERSION = "1.7.1";
  var Core = window.SpendCore;
  var APP = "sn-spending";

  // kind: "spend" counts toward non-recurring; "recurring" doesn't; "growth" is shown separately
  // and added back in "non-recurring + growth".
  // These are generic starters. Your own codes live in the note (and in presets you export), not here.
  var DEFAULT_CODES = [
    { code: "F", name: "Groceries", target: null, kind: "spend", color: "#46a758" },
    { code: "EO", name: "Eating out", target: null, kind: "spend", color: "#f76b15" },
    { code: "G", name: "Gas", target: null, kind: "spend", color: "#0090ff" },
    { code: "E", name: "Entertainment", target: null, kind: "spend", color: "#8e4ec6" },
    { code: "H", name: "Home", target: null, kind: "spend", color: "#ad7f58" },
    { code: "X", name: "One-off", target: null, kind: "spend", color: "#e5484d" },
    { code: "GW", name: "Growth", target: null, kind: "growth", color: "#12a594" },
    { code: "M", name: "Monthly bills", target: null, kind: "recurring", color: "#8d8d8d" },
    { code: "R", name: "Rent or mortgage", target: null, kind: "recurring", color: "#d6409f" }
  ];
  // Colors handed out to codes that don't have one yet. Mid-tones that read on light and dark themes.
  var PALETTE = ["#46a758", "#f76b15", "#0090ff", "#8e4ec6", "#e5484d", "#12a594", "#ffb224", "#d6409f", "#ad7f58", "#3e63dd", "#8d8d8d", "#29a383"];
  // Spreadsheet import: "<Label> Target" names that map to a code when no code has that name.
  var LABEL_TO_CODE = {
    oneoff: "X", dates: "D", food: "F", groceries: "F", gas: "G", entertainment: "E", growth: "GW", eatingout: "EO",
    mortgage: "MO", rent: "R", monthly: "M", home: "H"
  };

  // Generic starter autofill, so suggestions work before there's any history.
  // Order of strength: your past entries > your autofill words (in the note) > these.
  var SEED = {
    G: ["Gas", "Fuel", "Parking", "Car wash"],
    F: ["Groceries", "Costco", "Trader Joe's", "Toilet paper", "Farmers market"],
    EO: ["Coffee", "Pizza", "Tacos", "Burrito", "Sushi", "Burger", "Takeout", "Lunch", "Dinner"],
    E: ["Movie", "Concert", "Games", "Bowling"],
    H: ["Home Depot", "Hardware", "Furniture", "Repairs", "Yard work"],
    X: ["Tools", "Gift", "Electronics", "Clothes"],
    GW: ["Course", "Books", "Class"],
    M: ["Phone", "Internet", "Electric", "Water", "Insurance", "Subscription", "Netflix", "Spotify"],
    R: ["Rent", "Mortgage"]
  };

  var $ = function (id) { return document.getElementById(id); };
  var data = null;          // the note's model
  var lastSaved = null;     // text we last wrote (to ignore our own echo)
  var backend = null;       // { save(text, preview) }
  var view = { month: monthOf(todayISO()), filter: null };
  // code: chip currently selected. manual: the user picked it (chip or suggestion), so autofill leaves it alone.
  // fallback: what to show when nothing is typed (the last code, only if "keep last code" is on).
  var sel = { code: null, date: null, manual: false, fallback: null, confirm: null };
  var undoState = null, undoTimer = null;
  var suggestions = [];
  var editing = null;
  var pending = null;       // { kind: "kendo"|"csv"|"unknown", raw, parsed } — note not yet converted
  var codeOrder = [];

  /* ---------------- dates & money ---------------- */
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function iso(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function todayISO() { return iso(new Date()); }
  function monthOf(isoDate) { return isoDate.slice(0, 7); }
  function parseISO(s) { var p = s.split("-"); return new Date(+p[0], +p[1] - 1, +(p[2] || 1)); }
  function shiftMonth(m, by) { var d = parseISO(m + "-01"); d.setMonth(d.getMonth() + by); return iso(d).slice(0, 7); }
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  function monthLabel(m) { var d = parseISO(m + "-01"); return MONTHS_LONG[d.getMonth()] + " " + d.getFullYear(); }
  function shortDate(s) { var d = parseISO(s); return MONTHS[d.getMonth()] + " " + d.getDate(); }
  function dayLabel(s) { var d = parseISO(s); return DAYS[d.getDay()] + ", " + MONTHS[d.getMonth()] + " " + d.getDate(); }
  function round2(n) { return Math.round(n * 100) / 100; }
  function money(n, keepSign) {
    var neg = n < 0; n = Math.abs(round2(n));
    var s = n % 1 === 0 ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (neg && keepSign !== false ? "−" : "") + "$" + s;
  }
  function parseAmount(s) {
    if (typeof s === "number") return s;
    s = String(s == null ? "" : s).replace(/[$,\s]/g, "").replace(/^\((.*)\)$/, "-$1").replace("−", "-");
    if (!/^-?\d*\.?\d+$/.test(s)) return NaN;
    return parseFloat(s);
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  /* ---------------- model ---------------- */
  function freshData() {
    return { app: APP, v: 1, totalTarget: null, codes: JSON.parse(JSON.stringify(DEFAULT_CODES)), suggestions: {}, prefs: {}, entries: [] };
  }
  function codeInfo(code) {
    for (var i = 0; i < data.codes.length; i++) if (data.codes[i].code === code) return data.codes[i];
    return { code: code, name: code, target: null, kind: "spend" };
  }
  function ensureCode(code) {
    if (!code) return;
    for (var i = 0; i < data.codes.length; i++) if (data.codes[i].code === code) return;
    data.codes.push({ code: code, name: code, target: null, kind: "spend", color: nextColor() });
  }
  function nextColor() {
    var used = data.codes.map(function (c) { return (c.color || "").toLowerCase(); });
    for (var i = 0; i < PALETTE.length; i++) if (used.indexOf(PALETTE[i]) < 0) return PALETTE[i];
    return PALETTE[data.codes.length % PALETTE.length];
  }
  function colorOf(code) {
    var c = codeInfo(code);
    if (c.color) return c.color;
    var i = data.codes.indexOf(c); return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
  }
  function cvar(code) { return ' style="--c:' + esc(colorOf(code)) + '"'; }
  // Last month's entries carried over by "Start fresh" (read-only reference), if any.
  function carryEntries() { return (data.carry && data.carry.entries) || []; }
  function allEntries() { return data.entries.concat(carryEntries()); }
  function isCarryMonth(m) { return !!(data.carry && data.carry.month === m) && !data.entries.some(function (e) { return monthOf(e.date) === m; }); }
  function monthEntries(m) {
    if (isCarryMonth(m)) return carryEntries().slice();
    return data.entries.filter(function (e) { return monthOf(e.date) === m; });
  }
  function totals(m, uptoDay) { return Core.totals(allEntries(), data.codes, m, uptoDay); }
  function sortEntries() {
    data.entries.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : (a.t || 0) - (b.t || 0); });
  }
  function computeCodeOrder() {
    // Most used in the last ~4 months first; stable for the session so chips don't jump around.
    var cutoff = iso(new Date(Date.now() - 120 * 864e5)), n = {};
    data.entries.forEach(function (e) { if (e.date >= cutoff) n[e.code] = (n[e.code] || 0) + 1; });
    codeOrder = data.codes.map(function (c, i) { return { c: c.code, n: n[c.code] || 0, i: i }; })
      .sort(function (a, b) { return b.n - a.n || a.i - b.i; }).map(function (x) { return x.c; });
  }

  /* ---------------- save / load ---------------- */
  function previewText() {
    var m = monthOf(todayISO()), t = totals(m);
    return monthLabel(m) + " · " + money(t.spent) + " spent" + (data.totalTarget ? " of " + money(data.totalTarget) : "") + " · " + t.count + (t.count === 1 ? " entry" : " entries");
  }
  var saveTimer = null;
  function save(now) {
    if (!backend || !data || pending) return;
    clearTimeout(saveTimer);
    var go = function () {
      var text = JSON.stringify(data);
      if (text === lastSaved) return;
      lastSaved = text;
      backend.save(text, previewText());
    };
    if (now) go(); else saveTimer = setTimeout(go, 250);
  }
  function loadText(text) {
    pending = null;
    text = text || "";
    var j = null;
    if (text.trim()) { try { j = JSON.parse(text); } catch (e) { j = null; } }
    if (!text.trim()) { data = freshData(); }
    else if (j && j.app === APP) { data = j; normalize(); }
    else if (j && j.sheets) {
      var r = importKendo(j);
      pending = { kind: "kendo", raw: text, parsed: r };
      data = freshData(); applyImport(r, true);
    } else {
      var c = importCSV(text);
      pending = c.entries.length ? { kind: "csv", raw: text, parsed: c } : { kind: "unknown", raw: text };
      data = freshData(); if (c.entries.length) applyImport(c, true);
    }
    // Opening a note with nothing this month (e.g. right after importing): show its latest month instead.
    var cur = monthOf(todayISO());
    if (data.entries.length && !monthEntries(cur).length) view.month = monthOf(data.entries[data.entries.length - 1].date);
    else view.month = cur;
    computeCodeOrder();
    var known = function (c) { return c && data.codes.some(function (x) { return x.code === c; }); };
    if (!known(sel.code)) sel.code = null;
    if (!known(sel.fallback)) sel.fallback = null;
    renderAll();
  }
  function normalize() {
    if (!Array.isArray(data.codes)) data.codes = JSON.parse(JSON.stringify(DEFAULT_CODES));
    if (!Array.isArray(data.entries)) data.entries = [];
    if (!data.suggestions || typeof data.suggestions !== "object") data.suggestions = {};
    if (!data.prefs || typeof data.prefs !== "object") data.prefs = {};
    data.codes.forEach(function (c) { if (!c.color) c.color = nextColor(); });
    if (!data.deleted || typeof data.deleted !== "object") data.deleted = {};
    data.entries.forEach(function (e) { if (!e.id) e.id = uid(); e.amount = +e.amount || 0; if (!e.u) e.u = 0; ensureCode(e.code); });
    sortEntries();
  }

  /* ---------------- importers ---------------- */
  function excelSerialToISO(n) { var d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 864e5); return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()); }
  function guessYear(mo, day, hintYear) {
    if (hintYear) return hintYear;
    var now = new Date(), y = now.getFullYear();
    // a month/day with no year: assume the most recent one that isn't more than a month in the future
    if (new Date(y, mo - 1, day) - now > 31 * 864e5) y--;
    return y;
  }
  function parseDateCell(v, hintYear) {
    if (v == null || v === "") return null;
    if (typeof v === "number") return v > 20000 && v < 80000 ? excelSerialToISO(v) : null;
    var s = String(v).trim(), m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return m[1] + "-" + pad(+m[2]) + "-" + pad(+m[3]);
    if ((m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})(?:[\/.\-](\d{2,4}))?$/))) {
      var mo = +m[1], d = +m[2], y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : guessYear(mo, d, hintYear);
      if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
      return y + "-" + pad(mo) + "-" + pad(d);
    }
    if (/^\d+(\.\d+)?$/.test(s)) return parseDateCell(+s, hintYear);
    return null;
  }
  function findCols(header) {
    var cols = {};
    header.forEach(function (h, i) {
      var s = String(h == null ? "" : h).toLowerCase().trim();
      if (cols.date == null && /^date/.test(s)) cols.date = i;
      else if (cols.amount == null && /amount|cost|price|^\$/.test(s)) cols.amount = i;
      else if (cols.desc == null && /desc|item|what|note/.test(s)) cols.desc = i;
      else if (cols.code == null && /recurring|code|type|cat/.test(s)) cols.code = i;
    });
    return cols.amount != null ? cols : null;
  }
  function rowsToEntries(grid, hintYear, out) {
    // grid: array of arrays of raw values. Finds the header row, then reads line items under it.
    var cols = null, h = 0, lastDate = null;
    for (; h < Math.min(grid.length, 10); h++) if (grid[h] && (cols = findCols(grid[h]))) break;
    if (!cols) return 0;
    var n = 0;
    for (var r = h + 1; r < grid.length; r++) {
      var row = grid[r] || [], a = parseAmount(row[cols.amount]);
      if (isNaN(a)) continue;
      var d = cols.date != null ? parseDateCell(row[cols.date], hintYear) : null;
      d = d || lastDate; if (!d) continue; lastDate = d;
      var desc = cols.desc != null && row[cols.desc] != null ? String(row[cols.desc]).trim() : "";
      var code = cols.code != null && row[cols.code] != null ? String(row[cols.code]).trim().toUpperCase() : "";
      if (!desc && !code && a === 0) continue;
      out.push({ date: d, amount: a, desc: desc, code: code || "X" });
      n++;
    }
    return n;
  }
  function importKendo(j) {
    var res = { entries: [], targets: {}, names: {}, sheets: 0, totalTarget: null };
    var bestTargets = null, bestDate = "";
    (j.sheets || []).forEach(function (sh) {
      var grid = [];
      (sh.rows || []).forEach(function (row) {
        var g = grid[row.index] = [];
        (row.cells || []).forEach(function (c) { g[c.index] = c.value; });
      });
      for (var i = 0; i < grid.length; i++) if (!grid[i]) grid[i] = [];
      var ym = String(sh.name || "").match(/(20\d\d)/);
      var before = res.entries.length;
      var n = rowsToEntries(grid, ym ? +ym[1] : null, res.entries);
      if (n) res.sheets++;
      // "<Name> Target" label with the number in the cell below it
      var targets = {}, total = null;
      grid.forEach(function (row, r) {
        row.forEach(function (v, c) {
          if (typeof v !== "string") return;
          var m = v.trim().match(/^(.*?)\s*target$/i); if (!m) return;
          var below = grid[r + 1] && parseAmount(grid[r + 1][c]); if (isNaN(below)) return;
          var key = m[1].toLowerCase().replace(/[^a-z]/g, "");
          if (key === "total") { total = below; return; }
          var byName = data && data.codes.filter(function (cd) { return cd.name.toLowerCase().replace(/[^a-z]/g, "") === key; })[0];
          var code = byName ? byName.code : LABEL_TO_CODE[key];
          if (code) { targets[code] = below; res.names[code] = m[1].trim(); }
        });
      });
      var latest = res.entries.slice(before).reduce(function (mx, e) { return e.date > mx ? e.date : mx; }, "");
      if ((Object.keys(targets).length || total != null) && latest >= bestDate) { bestDate = latest; bestTargets = { t: targets, total: total }; }
    });
    if (bestTargets) { res.targets = bestTargets.t; res.totalTarget = bestTargets.total; }
    return res;
  }
  function parseDelimited(text) {
    var delim = text.split("\n")[0].indexOf("\t") >= 0 ? "\t" : ",";
    var rows = [], row = [], f = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
      else if (ch === '"') q = true;
      else if (ch === delim) { row.push(f); f = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
      else f += ch;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows;
  }
  function importCSV(text) {
    var res = { entries: [], targets: {}, sheets: 0, totalTarget: null };
    if (text.indexOf(",") < 0 && text.indexOf("\t") < 0) return res;
    if (rowsToEntries(parseDelimited(text), null, res.entries)) res.sheets = 1;
    return res;
  }
  function applyImport(r, replaceTargets) {
    var seen = {};
    data.entries.forEach(function (e) { seen[e.date + "|" + e.amount + "|" + e.desc + "|" + e.code] = 1; });
    var added = 0;
    r.entries.forEach(function (e, i) {
      var k = e.date + "|" + e.amount + "|" + e.desc + "|" + e.code;
      if (seen[k]) return; seen[k] = 1;
      ensureCode(e.code);
      data.entries.push({ id: uid(), date: e.date, amount: e.amount, desc: e.desc, code: e.code, t: i, u: Date.now() });
      added++;
    });
    if (replaceTargets) {
      Object.keys(r.targets).forEach(function (code) {
        ensureCode(code); var c = codeInfo(code); c.target = r.targets[code];
        if (c.name === c.code && r.names && r.names[code]) c.name = r.names[code];
      });
      if (r.totalTarget != null) data.totalTarget = r.totalTarget;
    }
    sortEntries();
    return added;
  }

  /* ---------------- rendering ---------------- */
  function renderAll() { renderTop(); renderSummary(); renderBanner(); renderList(); renderCodes(); renderDate(); renderDatalist(); }
  function renderTop() {
    $("monthLabel").textContent = monthLabel(view.month);
  }
  function bar(el, val, target) {
    var pct = target ? Math.max(0, Math.min(100, val / target * 100)) : 0;
    el.style.width = pct + "%"; el.className = target && val > target ? "over" : "";
  }
  function renderSummary() {
    var t = totals(view.month), tt = +data.totalTarget || 0;
    // Compare with last month. For the current month, compare with the same point last month.
    var prevM = Core.shiftMonth(view.month, -1), isNow = view.month === monthOf(todayISO());
    var pt = totals(prevM, isNow ? new Date().getDate() : null), hasPrev = pt.count > 0;
    var delta = function (now, before) {
      var d = round2(now - before); if (!hasPrev || !d) return "";
      return '<span class="delta ' + (d > 0 ? "up" : "down") + '">' + (d > 0 ? "\u25b2 " : "\u25bc ") + money(Math.abs(d)) + "</span>";
    };
    $("grand").textContent = money(t.spent);
    $("grandLabel").textContent = tt ? "Spent of " + money(tt) : "Spent";
    $("grandLeft").innerHTML = tt ? (t.spent > tt ? '<span class="over-t" style="color:var(--danger)">' + money(t.spent - tt) + " over</span>" : money(tt - t.spent) + " left") : "";
    bar($("grandBar"), t.spent, tt);
    $("grandVs").innerHTML = hasPrev ? delta(t.spent, pt.spent) + " vs " + money(pt.spent) + (isNow ? " at this point last month" : " in " + monthLabel(prevM).split(" ")[0]) : "";
    $("miniText").innerHTML = "<b>" + money(t.spent) + "</b>" + (tt ? (t.spent > tt ? ' <span class="over-t">' + money(t.spent - tt) + " over</span>" : ' <span style="color:var(--muted)">' + money(tt - t.spent) + " left</span>") : "");
    bar($("miniBar"), t.spent, tt);
    var html = "";
    data.codes.forEach(function (c) {
      var a = t.byCode[c.code] || 0;
      if (!c.target && !a && !(hasPrev && pt.byCode[c.code])) return;
      var over = c.target && a > c.target;
      html += '<button class="cat' + (view.filter === c.code ? " sel" : "") + '" data-code="' + esc(c.code) + '"' + cvar(c.code) + '>' +
        '<div class="top2"><span class="name"><i class="dot"></i>' + esc(c.name) + '</span><span class="amt' + (over ? " over-t" : "") + '">' + money(a) +
        (c.target ? ' <span style="color:var(--muted)">/ ' + money(c.target) + "</span>" : "") + "</span></div>" +
        '<div class="bar"><i class="' + (over ? "over" : "") + '" style="width:' + (c.target ? Math.max(0, Math.min(100, a / c.target * 100)) : 0) + '%"></i></div>' +
        delta(a, pt.byCode[c.code] || 0) + "</button>";
    });
    $("cats").innerHTML = html || '<div class="label">Nothing yet this month. Set targets in &#9881; to see budget bars here.</div>';
    $("extras").innerHTML =
      '<div>Non-recurring <b>' + money(t.nrc) + "</b></div>" +
      '<div>Non-rec. + growth <b>' + money(t.nrcGrowth) + "</b></div>" +
      '<div>Money in <b>' + money(t.income) + "</b></div>" +
      '<div>Without negatives <b>' + money(t.positive) + "</b></div>";
  }
  function renderBanner() {
    var b = $("banner");
    var locked = backend && backend.locked && backend.locked();
    $("addForm").hidden = !!pending || !!locked;
    if (!pending) {
      if (locked) b.innerHTML = '<div class="card">This note is locked. Unlock it to add entries.</div>';
      else if (!data.introDone && !data.entries.length) {
        b.innerHTML = '<div class="card welcome"><b>Welcome to Pocketbook</b>' +
          '<div style="margin-top:4px">Amount, what it was, a category, Enter. That\u2019s it. Want a quick tour?</div>' +
          '<div class="btnrow"><button class="primary" id="introTour">Show me around</button><button id="introOk">Skip</button></div></div>';
        $("introOk").onclick = function () { data.introDone = true; save(); renderBanner(); };
        $("introTour").onclick = function () { data.introDone = true; save(); renderBanner(); startTour(); };
      } else b.innerHTML = backupCard() || billsCard();
      if ($("bkNow")) {
        $("bkNow").onclick = function () { $("sBackup").click(); renderBanner(); };
        $("bkLater").onclick = function () { try { localStorage.setItem("spending-last-backup", String(Date.now() - 23 * 864e5)); } catch (e) {} renderBanner(); };
      }
      if ($("billsAdd")) {
        $("billsAdd").onclick = function () {
          var bills = Core.billsToCopy(allEntries(), data.codes, view.month);
          remember("Added " + bills.length + " bills");
          bills.forEach(function (x, i) { data.entries.push({ id: uid(), date: x.date, amount: x.amount, desc: x.desc, code: x.code, t: Date.now() + i, u: Date.now() }); });
          sortEntries(); save(); renderAll();
        };
        $("billsSkip").onclick = function () { (data.prefs.billsSkipped = data.prefs.billsSkipped || []).push(view.month); save(); renderBanner(); };
      }
      return;
    }
    if (pending.kind === "unknown") {
      b.innerHTML = '<div class="card"><b>This note has text Pocketbook can’t read.</b><br>Nothing has been changed. Switch this note back to its old editor, or start a new note for Spending.</div>';
      return;
    }
    var r = pending.parsed, months = {};
    r.entries.forEach(function (e) { months[monthOf(e.date)] = 1; });
    var mk = Object.keys(months).sort();
    b.innerHTML = '<div class="card"><b>This note is a ' + (pending.kind === "kendo" ? "spreadsheet" : "CSV") + ".</b><br>" +
      "Found " + r.entries.length + " entries" + (mk.length ? " from " + monthLabel(mk[0]) + (mk.length > 1 ? " to " + monthLabel(mk[mk.length - 1]) : "") : "") +
      (Object.keys(r.targets).length ? ", plus your targets" : "") + ". The preview above is read-only. Nothing is saved until you convert." +
      '<div class="hint" style="margin-top:6px">The original is kept inside the note, so Settings can put it back later.</div>' +
      '<div class="btnrow"><button class="primary" id="convert">Convert this note</button></div></div>';
    $("convert").onclick = function () {
      data.original = pending.raw; data.importedAt = new Date().toISOString();
      pending = null; computeCodeOrder(); sel.code = null;
      save(true); renderAll();
    };
  }
  function lastBackup() { try { return +localStorage.getItem("spending-last-backup") || 0; } catch (e) { return 0; } }
  function backupCard() {
    // Standalone only: the data lives in this browser, so nudge a backup every 30 days once there's something to lose.
    if (!standalone || data.entries.length < 10 || Date.now() - lastBackup() < 30 * 864e5) return "";
    return '<div class="card"><b>Time for a backup</b><div class="hint" style="margin-top:3px">Your entries are only in this browser. A backup file keeps them safe if it\u2019s cleared.</div>' +
      '<div class="btnrow"><button class="primary" id="bkNow">Download backup</button><button id="bkLater">In a week</button></div></div>';
  }
  function billsCard() {
    var m = view.month;
    if (m > monthOf(todayISO()) || isCarryMonth(m) || Core.hasRecurring(data.entries, data.codes, m)) return "";
    if ((data.prefs.billsSkipped || []).indexOf(m) >= 0) return "";
    var bills = Core.billsToCopy(allEntries(), data.codes, m); if (!bills.length) return "";
    var sum = bills.reduce(function (s, x) { return s + x.amount; }, 0);
    var names = bills.slice(0, 4).map(function (x) { return esc(x.desc || codeInfo(x.code).name) + " " + money(x.amount); }).join(", ") + (bills.length > 4 ? ", \u2026" : "");
    return '<div class="card bills"><b>Add last month\u2019s bills?</b><div class="hint" style="margin-top:3px">' + names + " \u00b7 " + bills.length + " for " + money(sum) +
      '. Same days of the month. Edit any that changed.</div><div class="btnrow"><button class="primary" id="billsAdd">Add them</button><button id="billsSkip">Not this month</button></div></div>';
  }
  function renderList() {
    if (view.q) return renderSearch();
    var es = monthEntries(view.month).filter(function (e) { return !view.filter || e.code === view.filter; }).reverse();
    var f = $("filter");
    if (view.filter) {
      var t = es.reduce(function (s, e) { return s + e.amount; }, 0);
      f.hidden = false;
      f.innerHTML = "<span>" + esc(codeInfo(view.filter).name) + " · " + es.length + " entries · " + money(t) + '</span><button id="clearFilter">Show all</button>';
      $("clearFilter").onclick = function () { view.filter = null; renderSummary(); renderList(); };
    } else f.hidden = true;
    if (!es.length) { $("list").innerHTML = '<li class="empty">' + (view.filter ? "Nothing with this code this month." : "No entries for " + monthLabel(view.month) + " yet.") + "</li>"; return; }
    var ro = isCarryMonth(view.month);
    var html = ro ? '<li class="day ro"><span class="t">Carried over from the note this one was copied from, for comparisons and bills. Read-only.</span></li>' : "", day = null, dayTot = {};
    es.forEach(function (e) { dayTot[e.date] = (dayTot[e.date] || 0) + e.amount; });
    es.forEach(function (e) {
      if (e.date !== day) { day = e.date; html += '<li class="day"><span class="t">' + dayLabel(day) + '</span><span>' + money(dayTot[day]) + "</span></li>"; }
      html += rowHTML(e, !view.filter && !ro);
    });
    $("list").innerHTML = html;
  }
  function rowHTML(e, grip) {
    return '<li data-id="' + e.id + '" data-date="' + e.date + '">' + (grip ? '<span class="grip" aria-label="Drag to reorder" title="Drag to reorder"></span>' : "") +
      '<span class="t">' + (esc(e.desc) || '<span style="color:var(--muted)">No description</span>') + '</span><span class="chip"' + cvar(e.code) + '>' +
      esc(codeInfo(e.code).name) + '</span><span class="a' + (e.amount < 0 ? " neg" : "") + '">' + money(e.amount) + "</span></li>";
  }
  function renderSearch() {
    $("filter").hidden = true;
    var hits = Core.search(allEntries(), data.codes, view.q).slice().reverse();
    var sum = hits.reduce(function (s, e) { return s + e.amount; }, 0);
    var html = '<li class="day"><span class="t">' + hits.length + (hits.length === 1 ? " match" : " matches") + " in every month</span><span>" + money(sum) + "</span></li>";
    var m = null;
    hits.forEach(function (e) {
      if (monthOf(e.date) !== m) { m = monthOf(e.date); html += '<li class="day month"><span class="t">' + monthLabel(m) + "</span></li>"; }
      html += rowHTML(e, false).replace('<span class="t">', '<span class="d">' + shortDate(e.date) + '</span><span class="t">');
    });
    $("list").innerHTML = hits.length ? html : '<li class="empty">Nothing matches \u201c' + esc(view.q) + "\u201d.</li>";
  }
  function chipsHTML(selected) {
    return codeOrder.map(function (c) {
      return '<button type="button" class="cc' + (c === selected ? " on" : "") + '" data-code="' + esc(c) + '" title="' + esc(codeInfo(c).name) + '"' + cvar(c) + '>' + esc(codeInfo(c).name) + "</button>";
    }).join("");
  }
  function renderCodes() { $("codes").innerHTML = chipsHTML(sel.code); }
  function renderDate() {
    var d = sel.date || todayISO();
    $("date").value = d;
    $("dateText").textContent = sel.date && sel.date !== todayISO() ? shortDate(sel.date) : "Today";
    $("dateText").parentNode.classList.toggle("changed", !!sel.date && sel.date !== todayISO());
    renderAmount();
  }
  // The amount box is the single source of truth: a leading minus means money in.
  function renderAmount() {
    var v = $("amt").value, r = Core.evalAmount(v), neg = /^\s*[-\u2212]/.test(v);
    $("sign").textContent = neg ? "\u2212$" : "$";
    $("sign").classList.toggle("income", neg);
    $("amtCalc").hidden = !(r && r.math);
    if (r && r.math) $("amtCalc").textContent = "= " + money(r.neg ? -r.value : r.value);
  }
  var vocab = [];   // [{ name, code, n, last }]
  function renderDatalist() {
    var by = {};
    var put = function (name, code, n, last) {
      var k = name.toLowerCase(), v = by[k];
      if (!v) by[k] = v = { name: name, code: code, n: 0, last: "" };
      if (n) { v.n += n; if (last >= v.last) { v.last = last; v.code = code; v.name = name; v.amount = amt; } }
    };
    var amt;
    Object.keys(SEED).forEach(function (c) { SEED[c].forEach(function (nm) { put(nm, c, 0, ""); }); });
    data.codes.forEach(function (c) { if (c.name && c.name !== c.code) put(c.name, c.code, 0, ""); });
    Object.keys(data.suggestions || {}).forEach(function (w) {
      var v = by[w.toLowerCase()];
      if (v && !v.n) { v.code = data.suggestions[w]; v.name = w; v.custom = 1; }
      else if (!v) { put(w, data.suggestions[w], 0, ""); by[w.toLowerCase()].custom = 1; }
    });
    var mem = (data.carry && data.carry.memory) || {};
    Object.keys(mem).forEach(function (k) { var m = mem[k]; if (data.codes.some(function (c) { return c.code === m.code; })) { amt = m.amount; put(m.name, m.code, m.n, (m.last || "") + "0".repeat(15)); } });
    allEntries().forEach(function (e) { if (e.desc) { amt = e.amount; put(e.desc, e.code, 1, e.date + String(e.t || 0).padStart(15, "0")); } });
    amt = undefined;
    // drop seeds whose code no longer exists
    vocab = Object.keys(by).map(function (k) { return by[k]; }).filter(function (v) { return v.n || data.codes.some(function (c) { return c.code === v.code; }); });
    $("descs").innerHTML = vocab.filter(function (v) { return v.n; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 200)
      .map(function (v) { return '<option value="' + esc(v.name) + '">'; }).join("");
  }
  function suggest(q) {
    q = q.trim().toLowerCase(); if (!q) return [];
    var out = [];
    vocab.forEach(function (v) {
      var nm = v.name.toLowerCase(), score = nm.indexOf(q) === 0 ? 2 : (" " + nm).indexOf(" " + q) >= 0 ? 1 : 0;
      if (score) out.push({ v: v, s: score });
    });
    out.sort(function (a, b) { return b.s - a.s || b.v.n - a.v.n || (b.v.custom || 0) - (a.v.custom || 0) || (b.v.last > a.v.last ? 1 : -1) || a.v.name.length - b.v.name.length; });
    return out.slice(0, 4).map(function (x) { return x.v; });
  }
  function renderSugg() {
    var q = $("desc").value;
    suggestions = suggest(q);
    // hide if the only suggestion is exactly what's typed with the same code already picked
    var trivial = suggestions.length === 1 && suggestions[0].name.toLowerCase() === q.trim().toLowerCase() && suggestions[0].code === sel.code;
    $("sugg").hidden = !suggestions.length || trivial;
    $("sugg").innerHTML = suggestions.map(function (v, i) {
      return '<button type="button" class="sg' + (i === 0 ? " top" : "") + '" data-i="' + i + '"' + cvar(v.code) + '>' + esc(v.name) +
        (v.amount != null ? ' <span class="sgamt">' + money(v.amount) + "</span>" : "") +
        (v.name.toLowerCase() === codeInfo(v.code).name.toLowerCase() ? "" : " <b>" + esc(codeInfo(v.code).name) + "</b>") + "</button>";
    }).join("");
    if (!sel.manual) {
      var want = suggestions.length ? suggestions[0].code : sel.fallback;
      if (want !== sel.code) { sel.code = want; renderCodes(); }
    }
  }
  function takeSugg(v) {
    $("desc").value = v.name; sel.code = v.code; sel.manual = true;
    if (!$("amt").value.trim() && v.amount != null) { $("amt").value = String(v.amount); renderAmount(); }   // last time's amount
    renderCodes(); $("sugg").hidden = true;
  }

  /* ---------------- actions ---------------- */
  function addEntry(ev) {
    ev.preventDefault();
    var typed = $("desc").value.trim(), top = suggestions[0];
    var completes = top && typed && top.name.toLowerCase().indexOf(typed.toLowerCase()) === 0;
    // Nothing typed in the amount box? Use what the suggestion cost last time.
    if (!$("amt").value.trim() && completes && top.amount != null) { $("amt").value = String(top.amount); renderAmount(); }
    var amount = Core.signedAmount($("amt").value);
    if (isNaN(amount)) { $("amt").focus(); flash($("amt")); hint($("amt").value.trim() ? "That amount doesn\u2019t add up. Try something like 12.50 or 12+8." : ""); return; }
    if (completes) { $("desc").value = top.name; if (!sel.manual) sel.code = top.code; }
    if (!sel.code) { flash($("codes")); hint("Pick a category for this one."); return; }
    var desc = $("desc").value.trim();
    // Typo guard: way more than usual for this description? Ask once; pressing add again confirms.
    var odd = Core.unusualAmount(allEntries(), desc, amount), key = desc + "|" + amount;
    if (odd && sel.confirm !== key) {
      sel.confirm = key; flash($("amt"));
      hint(money(amount) + " is a lot more than usual for " + desc + " (about " + money(odd.usual) + "). Press + again if that\u2019s right.");
      return;
    }
    sel.confirm = null;
    var date = sel.date || todayISO();
    remember("Added " + (desc || codeInfo(sel.code).name) + " " + money(amount));
    data.entries.push({ id: uid(), date: date, amount: amount, desc: desc, code: sel.code, t: Date.now(), u: Date.now() });
    data.introDone = true;
    sortEntries();
    $("amt").value = ""; $("desc").value = "";
    sel.manual = false; suggestions = []; $("sugg").hidden = true; hint("");
    sel.date = null;                                             // back to today for the next one
    sel.fallback = data.prefs.rememberCode ? sel.code : null;    // forget the category unless asked to keep it
    sel.code = sel.fallback;
    view.month = monthOf(date);
    save(); renderAll();
    // On a phone, leave the keyboard down so the new entry and totals are visible (unless asked otherwise in settings).
    // With a real keyboard there's nothing to hide, so go straight back to the amount box.
    if (isTouch() && !data.prefs.reopenKeyboard) { if (document.activeElement) document.activeElement.blur(); }
    else $("amt").focus();
  }
  function isTouch() { try { return matchMedia("(pointer: coarse)").matches; } catch (e) { return false; } }
  /* ---------------- undo ---------------- */
  function remember(label, whole) {
    undoState = whole ? { whole: JSON.stringify(data), label: label }
      : { entries: JSON.stringify(data.entries), deleted: JSON.stringify(data.deleted || {}), prefs: JSON.stringify(data.prefs || {}), label: label };
    clearTimeout(undoTimer);
    $("toastText").textContent = label; $("toast").hidden = false;
    undoTimer = setTimeout(function () { $("toast").hidden = true; undoState = null; }, whole ? 15000 : 6000);
  }
  function undo() {
    if (!undoState) return;
    var now = Date.now();
    if (undoState.whole) { data = JSON.parse(undoState.whole); normalize(); }
    else { data.entries = JSON.parse(undoState.entries); data.deleted = JSON.parse(undoState.deleted); data.prefs = JSON.parse(undoState.prefs); }
    // touch everything so a sync merge treats the undo as the newest change
    data.entries.forEach(function (e) { e.u = now; delete data.deleted[e.id]; });
    undoState = null; $("toast").hidden = true; clearTimeout(undoTimer);
    sortEntries(); computeCodeOrder(); save(); renderAll();
  }
  function hint(t) { $("addHint").textContent = t; $("addHint").hidden = !t; }
  function flash(el) { el.style.outline = "2px solid var(--danger)"; setTimeout(function () { el.style.outline = ""; }, 900); }
  // Two-tap confirm (alert/confirm dialogs aren't reliable inside SN's editor frame).
  function armed(btn, label, fn) {
    var orig = btn.textContent;
    btn.onclick = function () {
      if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = orig; fn(); return; }
      btn.dataset.armed = "1"; btn.textContent = label;
      setTimeout(function () { if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = orig; } }, 3500);
    };
  }
  function openEdit(id) {
    editing = data.entries.filter(function (e) { return e.id === id; })[0];
    if (!editing) return;
    $("eAmt").value = editing.amount; $("eDesc").value = editing.desc; $("eDate").value = editing.date;
    $("eCodes").innerHTML = chipsHTML(editing.code); $("eCodes").dataset.code = editing.code;
    $("eDel").onclick = function () {
      remember("Deleted " + (editing.desc || codeInfo(editing.code).name) + " " + money(editing.amount));
      data.entries = data.entries.filter(function (e) { return e !== editing; });
      data.deleted[editing.id] = Date.now();
      close("editSheet"); save(); renderAll();
    };
    $("editSheet").hidden = false;
  }
  function saveEdit(ev) {
    ev.preventDefault();
    var a = Core.signedAmount($("eAmt").value);
    if (isNaN(a)) { flash($("eAmt")); return; }
    remember("Edited " + (editing.desc || codeInfo(editing.code).name));
    editing.amount = a; editing.desc = $("eDesc").value.trim();
    editing.date = $("eDate").value || editing.date; editing.code = $("eCodes").dataset.code; editing.u = Date.now();
    sortEntries(); close("editSheet"); save(); renderAll();
  }
  function close(id) { $(id).hidden = true; if (id === "setSheet") { computeCodeOrder(); renderAll(); } }

  /* ---------------- settings ---------------- */
  function openSettings() {
    $("sTotal").value = data.totalTarget || "";
    renderCodeRows();
    renderWords();
    $("sRemember").checked = !!data.prefs.rememberCode;
    $("sReopen").checked = !!data.prefs.reopenKeyboard;
    $("sPreset").hidden = true; $("sPreset").value = "";
    $("sRestore").hidden = !data.original;
    $("sRestore").textContent = "Put the original spreadsheet back";
    armed($("sRestore"), "Tap again: replaces this note with the original", function () {
      var raw = data.original;
      lastSaved = raw; backend.save(raw, "Spreadsheet");
      close("setSheet"); loadText(raw);
      status("Original restored. Switch this note's editor back to your spreadsheet editor.");
    });
    $("sVersion").textContent = "Pocketbook v" + VERSION + (standalone ? " \u00b7 standalone" : " \u00b7 Standard Notes");
    var cur = monthOf(todayISO()), hasOld = data.entries.some(function (e) { return monthOf(e.date) < cur; });
    $("sFresh").textContent = "Start fresh for " + monthLabel(cur);
    $("sFresh").disabled = false;
    $("sFreshHint").textContent = hasOld ? "" : "Nothing from before " + monthLabel(cur) + " in this note, so there's nothing to clear.";
    armed($("sFresh"), "Tap again: clear entries before " + MONTHS_LONG[+cur.slice(5) - 1], function () {
      var next = Core.startFresh(data, cur);
      if (!next) { status("Nothing from before " + monthLabel(cur) + " to clear."); return; }
      remember("Started " + monthLabel(cur) + " fresh", true);
      data = next; normalize(); view.month = cur; computeCodeOrder(); save(true); renderAll(); openSettings();
      status("Started fresh. Last month is kept as read-only reference for comparisons, bills and suggestions.");
    });
    $("sWhere").hidden = !standalone;
    var lb = lastBackup();
    $("sWhere").textContent = "Your data is stored in this browser on this device only. Back it up now and then, and use Merge in another copy to move it between devices." +
      (lb ? " Last backup: " + new Date(lb).toLocaleDateString() + "." : " No backup yet.");
    status("");
    $("setSheet").hidden = false;
  }
  function status(s) { $("sStatus").textContent = s; if (s && $("setSheet").hidden) { $("banner").innerHTML = '<div class="card">' + esc(s) + "</div>"; } }
  function renderCodeRows() {
    $("sCodes").innerHTML = data.codes.map(function (c, i) {
      return '<div class="coderow" data-i="' + i + '">' +
        '<input data-f="color" type="color" value="' + esc(colorOf(c.code)) + '" aria-label="Color">' +
        '<input data-f="code" value="' + esc(c.code) + '" autocapitalize="characters" aria-label="Short code" title="Short code, used when importing spreadsheets or CSVs">' +
        '<input data-f="name" value="' + esc(c.name) + '" aria-label="Name">' +
        '<button type="button" class="x" data-del="' + i + '" aria-label="Remove code">&times;</button>' +
        '<input data-f="target" class="tgt" inputmode="decimal" placeholder="Target" value="' + (c.target == null ? "" : c.target) + '" aria-label="Monthly target">' +
        '<select data-f="kind" class="kind" aria-label="Type"><option value="spend"' + (c.kind === "spend" ? " selected" : "") + '>Spending</option><option value="recurring"' + (c.kind === "recurring" ? " selected" : "") + '>Recurring</option><option value="growth"' + (c.kind === "growth" ? " selected" : "") + ">Growth</option></select>" +
        "</div>";
    }).join("");
  }
  function renderWords() {
    var opts = data.codes.map(function (c) { return '<option value="' + esc(c.code) + '">' + esc(c.name) + "</option>"; }).join("");
    $("wNewCat").innerHTML = opts;
    var words = Object.keys(data.suggestions || {}).sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; });
    $("sWords").innerHTML = words.length ? words.map(function (w) {
      var code = data.suggestions[w];
      return '<div class="wordrow" data-w="' + esc(w) + '"><span class="dot"' + cvar(code) + '></span><span class="w">' + esc(w) + "</span>" +
        '<select aria-label="Category for ' + esc(w) + '">' + opts.replace('value="' + esc(code) + '"', 'value="' + esc(code) + '" selected') + "</select>" +
        '<button type="button" class="x" aria-label="Remove ' + esc(w) + '">&times;</button></div>';
    }).join("") : '<div class="hint">No words yet. Your past entries are suggested anyway.</div>';
  }
  function findCategory(t) {
    // accepts a category name or its short code, any case
    t = t.trim().toLowerCase();
    return data.codes.filter(function (c) { return c.name.toLowerCase() === t; })[0] ||
           data.codes.filter(function (c) { return c.code.toLowerCase() === t; })[0] || null;
  }
  function makePreset() {
    // Your codes + autofill words (custom words plus what you've typed before). No amounts or dates.
    var words = {};
    var learned = {};
    data.entries.forEach(function (e) { if (e.desc) learned[e.desc] = e.code; });
    Object.keys(learned).sort().forEach(function (w) { words[w] = learned[w]; });
    Object.keys(data.suggestions || {}).forEach(function (w) { words[w] = data.suggestions[w]; });
    return { app: APP + "-preset", v: 1, totalTarget: data.totalTarget, codes: data.codes, suggestions: words };
  }
  function applyPreset(p) {
    if (!p || p.app !== APP + "-preset" || !Array.isArray(p.codes)) return "That isn't a Pocketbook preset.";
    var used = {}; data.entries.forEach(function (e) { used[e.code] = 1; });
    var codes = p.codes.filter(function (c) { return c && c.code; }).map(function (c) {
      return { code: String(c.code).toUpperCase(), name: c.name || c.code, target: c.target == null || c.target === "" ? null : +c.target,
        kind: ["spend", "recurring", "growth"].indexOf(c.kind) >= 0 ? c.kind : "spend", color: c.color || null };
    });
    // keep any code that existing entries still use
    data.codes.forEach(function (c) { if (used[c.code] && !codes.some(function (n) { return n.code === c.code; })) codes.push(c); });
    data.codes = codes;
    data.codes.forEach(function (c) { if (!c.color) c.color = nextColor(); });
    var n = 0;
    Object.keys(p.suggestions || {}).forEach(function (w) { data.suggestions[w] = String(p.suggestions[w]).toUpperCase(); n++; });
    if (p.totalTarget !== undefined) data.totalTarget = p.totalTarget;
    data.introDone = true;
    computeCodeOrder(); if (!data.codes.some(function (c) { return c.code === sel.code; })) sel.code = null;
    save(); renderAll();
    return "Imported " + codes.length + " codes and " + n + " autofill words.";
  }
  function download(name, text, type) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  function onCodeEdit(ev) {
    var row = ev.target.closest(".coderow"); if (!row) return;
    var c = data.codes[+row.dataset.i], f = ev.target.dataset.f, v = ev.target.value;
    if (f === "code") {
      v = v.trim().toUpperCase(); if (!v || v === c.code) return;
      if (data.codes.some(function (o) { return o !== c && o.code === v; })) { flash(ev.target); ev.target.value = c.code; return; }
      data.entries.forEach(function (e) { if (e.code === c.code) e.code = v; });   // rename moves its entries along
      if (sel.code === c.code) sel.code = v;
      c.code = v; ev.target.value = v;
    } else if (f === "target") { var n = parseAmount(v); c.target = v.trim() === "" || isNaN(n) ? null : n; }
    else c[f] = v;
    save();
    if (f === "color" || f === "code" || f === "name") { computeCodeOrder(); renderAll(); renderWords(); }
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    $("addForm").addEventListener("submit", addEntry);
    $("amt").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); $("desc").focus(); } });
    $("amt").addEventListener("input", function () {
      var v = $("amt").value;
      if (/^\s*\+/.test(v)) $("amt").value = v.replace(/^\s*\+/, "").replace(/^\s*[-\u2212]/, "");   // typing + means positive
      sel.confirm = null; hint(""); renderAmount();
    });
    $("desc").addEventListener("input", function () { if (!$("desc").value.trim()) sel.manual = false; renderSugg(); });
    $("desc").addEventListener("keydown", function (e) {
      if (e.key === "Tab" && !e.shiftKey && suggestions.length && !$("sugg").hidden) { e.preventDefault(); takeSugg(suggestions[0]); }
    });
    $("sugg").addEventListener("mousedown", function (e) { e.preventDefault(); });   // keep the keyboard up
    $("sugg").addEventListener("click", function (e) {
      var b = e.target.closest(".sg"); if (!b) return;
      takeSugg(suggestions[+b.dataset.i]);
      if (!$("amt").value) $("amt").focus(); else $("desc").focus();
    });
    $("codes").addEventListener("click", function (e) {
      var c = e.target.dataset.code; if (!c) return;
      if (sel.code === c && sel.manual) { sel.code = null; sel.manual = false; }   // tap again to unselect
      else { sel.code = c; sel.manual = true; }
      hint(""); renderCodes(); if (!sel.manual) renderSugg();
    });
    $("mini").addEventListener("click", function () {
      var open = $("layout").classList.toggle("open");
      $("mini").setAttribute("aria-expanded", open);
      try { localStorage.setItem("sn-spending-stats-open", open ? "1" : ""); } catch (e) {}
    });
    try { if (localStorage.getItem("sn-spending-stats-open")) { $("layout").classList.add("open"); $("mini").setAttribute("aria-expanded", "true"); } } catch (e) {}
    $("eCodes").addEventListener("click", function (e) {
      var c = e.target.dataset.code; if (!c) return;
      $("eCodes").dataset.code = c; $("eCodes").innerHTML = chipsHTML(c);
    });
    $("sign").addEventListener("click", function () {
      // toggles a leading minus in the amount box, so what you see is what gets saved
      var v = $("amt").value;
      $("amt").value = /^\s*[-\u2212]/.test(v) ? v.replace(/^\s*[-\u2212]\s*/, "") : "-" + v.trim();
      renderAmount(); $("amt").focus();
    });
    $("toastUndo").addEventListener("click", undo);
    $("searchBtn").addEventListener("click", function () {
      var open = $("searchBar").hidden;
      $("searchBar").hidden = !open;
      if (open) { $("q").focus(); } else { view.q = ""; $("q").value = ""; renderList(); }
    });
    $("q").addEventListener("input", function () { view.q = $("q").value.trim(); renderList(); });
    $("qClose").addEventListener("click", function () { $("searchBar").hidden = true; view.q = ""; $("q").value = ""; renderList(); });
    $("mExport").onclick = function () {
      var text = JSON.stringify(data);
      $("sMerge").hidden = false; $("sMerge").value = text; $("sMerge").select();
      try { navigator.clipboard.writeText(text).then(function () { status("Copied. Open the other copy of this note and tap Merge in another copy."); }, function () { status("It's in the box below; copy it from there."); }); }
      catch (e) { status("It's in the box below; copy it from there."); }
    };
    $("mImport").onclick = function () {
      var box = $("sMerge");
      if (box.hidden || !box.value.trim() || box.value === JSON.stringify(data)) { box.hidden = false; box.value = ""; box.focus(); status("Paste the other copy's data in the box, then tap Merge in another copy again."); return; }
      var other = null; try { other = JSON.parse(box.value); } catch (e) {}
      if (!other || other.app !== APP) { status("That isn't data from this editor. Use Copy all data in the other note."); return; }
      var before = data.entries.length;
      remember("Merged another copy");
      data = Core.mergeData(data, other, "a"); normalize(); computeCodeOrder(); save(); renderAll(); openSettings();
      var n = data.entries.length - before;
      status("Merged. " + n + (n === 1 ? " entry" : " entries") + " added; nothing was doubled up.");
    };
    $("date").addEventListener("change", function () { sel.date = $("date").value || null; renderDate(); });
    $("prev").onclick = function () { view.month = shiftMonth(view.month, -1); view.filter = null; renderAll(); };
    $("next").onclick = function () { view.month = shiftMonth(view.month, 1); view.filter = null; renderAll(); };
    $("monthLabel").onclick = function () { view.month = monthOf(todayISO()); view.filter = null; renderAll(); };
    $("cats").addEventListener("click", function (e) {
      var b = e.target.closest(".cat"); if (!b) return;
      view.filter = view.filter === b.dataset.code ? null : b.dataset.code; renderSummary(); renderList();
    });
    $("list").addEventListener("click", function (e) {
      if (e.target.closest(".grip") || dragJustEnded) return;
      var li = e.target.closest("li[data-id]"); if (li && !pending) openEdit(li.dataset.id);
    });
    $("editForm").addEventListener("submit", saveEdit);
    document.querySelectorAll("[data-close]").forEach(function (b) { b.onclick = function () { close(b.closest(".sheet").id); }; });
    document.querySelectorAll(".sheet").forEach(function (s) { s.addEventListener("click", function (e) { if (e.target === s) close(s.id); }); });
    $("gear").onclick = openSettings;
    $("sTotal").addEventListener("input", function () { var n = parseAmount($("sTotal").value); data.totalTarget = isNaN(n) ? null : n; save(); });
    $("sCodes").addEventListener("change", onCodeEdit);
    $("sCodes").addEventListener("input", function (e) { if (e.target.dataset.f === "color") onCodeEdit(e); });
    $("help").onclick = function () { startTour(); };
    $("sRemember").addEventListener("change", function () {
      data.prefs.rememberCode = $("sRemember").checked;
      if (!data.prefs.rememberCode) sel.fallback = null;
      save();
    });
    $("sReopen").addEventListener("change", function () { data.prefs.reopenKeyboard = $("sReopen").checked; save(); });
    // Tapping "Today" opens the date picker. showPicker() where supported; otherwise the
    // transparent date input over the chip takes the tap itself.
    if (HTMLInputElement.prototype.showPicker) $("dateChip").classList.add("picker");
    $("dateChip").addEventListener("click", function () {
      var inp = $("date");
      if (inp.showPicker) { try { inp.showPicker(); return; } catch (e) {} }
      inp.focus(); inp.click();
    });
    wireDrag();
    wireTour();
    $("wAdd").onclick = function () {
      var w = $("wNew").value.trim(); if (!w) { $("wNew").focus(); return; }
      data.suggestions[w] = $("wNewCat").value; $("wNew").value = ""; save(); renderWords(); renderDatalist(); $("wNew").focus();
    };
    $("wNew").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); $("wAdd").click(); } });
    $("sWords").addEventListener("change", function (e) {
      var row = e.target.closest(".wordrow"); if (!row) return;
      data.suggestions[row.dataset.w] = e.target.value; save(); renderWords(); renderDatalist();
    });
    $("sWords").addEventListener("click", function (e) {
      if (!e.target.classList.contains("x")) return;
      delete data.suggestions[e.target.closest(".wordrow").dataset.w]; save(); renderWords(); renderDatalist();
    });
    $("pExport").onclick = function () {
      var text = JSON.stringify(makePreset(), null, 1);
      $("sPreset").hidden = false; $("sPreset").value = text; $("sPreset").select();
      var done = function (ok) { status((ok ? "Preset copied. " : "Preset is in the box below; copy it from there. ") + "It has codes and autofill words, no amounts."); };
      try { navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); }); } catch (e) { done(false); }
      try { download("pocketbook-preset.json", text, "application/json"); } catch (e) {}
    };
    $("pImport").onclick = function () {
      var box = $("sPreset");
      if (box.hidden || !box.value.trim()) { box.hidden = false; box.value = ""; box.focus(); status("Paste a preset in the box, then tap Import preset again. Or use Import a file below."); return; }
      var p = null; try { p = JSON.parse(box.value); } catch (e) {}
      var msg = applyPreset(p); renderCodeRows(); renderWords(); $("sTotal").value = data.totalTarget || ""; status(msg);
    };
    $("sCodes").addEventListener("click", function (e) {
      var i = e.target.dataset.del; if (i == null) return;
      var c = data.codes[+i];
      if (data.entries.some(function (x) { return x.code === c.code; })) { status(c.code + " is used by entries. Rename it instead, or move those entries first."); return; }
      data.codes.splice(+i, 1); save(); renderCodeRows();
    });
    $("sAdd").onclick = function () {
      var n = 1; while (data.codes.some(function (c) { return c.code === "C" + n; })) n++;
      data.codes.push({ code: "C" + n, name: "New category", target: null, kind: "spend", color: nextColor() });
      renderCodeRows(); save();
      var rows = $("sCodes").querySelectorAll('[data-f="name"]'); var last = rows[rows.length - 1]; last.focus(); last.select();
    };
    $("sExport").onclick = exportCSV;
    $("sBackup").onclick = function () {
      download("pocketbook-backup-" + todayISO() + ".json", JSON.stringify(data), "application/json");
      try { localStorage.setItem("spending-last-backup", String(Date.now())); } catch (e) {}
      status("Backup downloaded. To restore, use Import a file."); if (standalone) openSettings();
    };
    $("sImport").onclick = function () { $("file").click(); };
    $("file").addEventListener("change", importFile);
  }
  function exportCSV() {
    var q = function (s) { s = String(s); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var csv = "Date,Amount,Description,Code\n" + data.entries.map(function (e) { return [e.date, e.amount, q(e.desc), q(e.code)].join(","); }).join("\n");
    download("pocketbook-" + todayISO() + ".csv", csv, "text/csv");
    status("Exported " + data.entries.length + " entries.");
  }
  function importFile(ev) {
    var f = ev.target.files[0]; ev.target.value = ""; if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      var text = String(rd.result), r = null, j = null;
      try { j = JSON.parse(text); } catch (e) {}
      if (j && j.app === APP + "-preset") { var msg = applyPreset(j); openSettings(); status(msg); return; }
      if (j && j.sheets) r = importKendo(j);
      else if (j && j.app === APP) {
        var before = data.entries.length;
        remember("Merged " + f.name);
        data = Core.mergeData(data, j, "a"); normalize(); computeCodeOrder(); save(); renderAll(); openSettings();
        status("Merged " + f.name + ": " + (data.entries.length - before) + " new entries, nothing doubled up.");
        return;
      }
      else r = importCSV(text);
      if (!r.entries.length) { status("Couldn't find any entries in " + f.name + "."); return; }
      var added = applyImport(r, false);
      computeCodeOrder(); save(); renderAll(); openSettings();
      status("Added " + added + " entries from " + f.name + (r.entries.length - added ? " (" + (r.entries.length - added) + " duplicates skipped)" : "") + ".");
    };
    rd.readAsText(f);
  }

  /* ---------------- drag to reorder (within a day) ---------------- */
  var dragJustEnded = false;
  function wireDrag() {
    var list = $("list"), drag = null;
    list.addEventListener("pointerdown", function (e) {
      var g = e.target.closest(".grip"); if (!g || pending) return;
      e.preventDefault();
      var li = g.closest("li");
      drag = { li: li, date: li.dataset.date, id: e.pointerId, moved: false };
      li.classList.add("dragging");
      try { g.setPointerCapture(e.pointerId); } catch (err) {}
    });
    list.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      e.preventDefault();
      var rows = [].slice.call(list.querySelectorAll('li[data-date="' + drag.date + '"]')).filter(function (r) { return r !== drag.li; });
      if (!rows.length) return;
      var before = null;
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i].getBoundingClientRect();
        if (e.clientY < r.top + r.height / 2) { before = rows[i]; break; }
      }
      // only move within this day's rows
      if (before) { if (drag.li.nextElementSibling !== before) { list.insertBefore(drag.li, before); drag.moved = true; } }
      else { var last = rows[rows.length - 1]; if (last.nextElementSibling !== drag.li) { last.after(drag.li); drag.moved = true; } }
      // keep the dragged row visible near the edges of the screen
      if (e.clientY < 70) window.scrollBy(0, -12); else if (e.clientY > window.innerHeight - 40) window.scrollBy(0, 12);
    });
    var end = function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      drag.li.classList.remove("dragging");
      if (drag.moved) {
        // Shown newest first, so the top row of a day gets the highest order value.
        var rows = [].slice.call(list.querySelectorAll('li[data-date="' + drag.date + '"]'));
        var byId = {}; data.entries.forEach(function (x) { byId[x.id] = x; });
        var snap = JSON.parse(JSON.stringify(data.entries));
        var base = Math.min.apply(null, rows.map(function (r) { return +(byId[r.dataset.id].t) || 0; }));
        rows.forEach(function (r, i) { byId[r.dataset.id].t = base + (rows.length - i); byId[r.dataset.id].u = Date.now(); });
        var cur = data.entries; data.entries = snap; remember("Moved " + (byId[drag.li.dataset.id].desc || "entry")); data.entries = cur;
        sortEntries(); save(); renderList();
        dragJustEnded = true; setTimeout(function () { dragJustEnded = false; }, 50);
      }
      drag = null;
    };
    list.addEventListener("pointerup", end);
    list.addEventListener("pointercancel", end);
  }

  /* ---------------- guided tour ---------------- */
  var tour = { i: 0, steps: [] };
  function visible(el) { return el && el.offsetParent !== null && el.getClientRects().length; }
  function startTour() {
    if (pending) return;
    close("setSheet"); close("editSheet");
    var wide = window.matchMedia("(min-width: 760px)").matches;
    var hasRows = !!$("list").querySelector("li[data-id]");
    tour.steps = [
      { el: "amt", text: "Start with the amount." },
      { el: "desc", text: "Then what it was. Matches show up as you type: \u201cgroc\u201d offers <b>Groceries</b>. Enter takes the highlighted one." },
      { el: "codes", text: "Every entry needs a category. A suggestion picks one for you, or tap one here. Tap it again to unselect." },
      { el: "dateChip", text: "New entries are dated today. Tap here to pick a different day for the next one." },
      { el: "sign", text: "Money coming in, like a refund? Tap <b>$</b> to switch to <b>\u2212$</b>, or just type a minus sign." },
      wide ? { el: "summary", text: "Your month at a glance: spending against your target, and a bar for each category that has one. Tap one to see just its entries." }
           : { el: "mini", text: "Your month at a glance. Tap it to see totals for each category." },
      hasRows ? { el: "list", text: "Tap an entry to edit or delete it. Drag the dots on the left to put a day\u2019s entries in the order they happened." }
              : { el: "list", text: "Your entries show up here, newest first. Tap one to edit it, or drag its dots to reorder that day." },
      { el: "monthLabel", text: "Move between months with the arrows. Tap the month name to jump back to this month." },
      { el: "gear", text: "Categories, colors, monthly targets, autofill words and presets live here." },
      { el: "help", text: "That\u2019s it. Tap <b>?</b> any time to see this again." }
    ].filter(function (st) { return visible($(st.el)); });
    tour.i = 0; $("tour").hidden = false; showStep();
  }
  function showStep() {
    var st = tour.steps[tour.i]; if (!st) return endTour();
    var el = $(st.el);
    el.scrollIntoView({ block: "center", inline: "nearest" });
    $("tourText").innerHTML = st.text;
    $("tourStep").textContent = (tour.i + 1) + " of " + tour.steps.length;
    $("tourBack").hidden = tour.i === 0;
    $("tourNext").textContent = tour.i === tour.steps.length - 1 ? "Done" : "Next";
    requestAnimationFrame(placeTour);
  }
  function placeTour() {
    if ($("tour").hidden) return;
    var st = tour.steps[tour.i], r = $(st.el).getBoundingClientRect(), pad = 6;
    var vw = window.innerWidth, vh = window.innerHeight;
    var top = Math.max(4, r.top - pad), bottom = Math.min(vh - 4, r.bottom + pad);
    var hole = $("tourHole").style;
    hole.left = (r.left - pad) + "px"; hole.top = top + "px"; hole.width = (r.width + pad * 2) + "px"; hole.height = (bottom - top) + "px";
    var tip = $("tourTip"), w = Math.min(320, vw - 24);
    tip.style.width = w + "px";
    tip.style.left = Math.max(12, Math.min(vw - w - 12, r.left + r.width / 2 - w / 2)) + "px";
    var th = tip.offsetHeight;
    tip.style.top = (bottom + 10 + th < vh ? bottom + 10 : Math.max(8, top - th - 10)) + "px";
  }
  function endTour() { $("tour").hidden = true; }
  function wireTour() {
    $("tourNext").onclick = function () { tour.i++; showStep(); };
    $("tourBack").onclick = function () { tour.i = Math.max(0, tour.i - 1); showStep(); };
    $("tourSkip").onclick = endTour;
    window.addEventListener("resize", placeTour);
    window.addEventListener("scroll", placeTour, true);
    document.addEventListener("keydown", function (e) {
      if ($("tour").hidden) return;
      if (e.key === "Escape") endTour(); else if (e.key === "ArrowRight" || e.key === "Enter") { e.preventDefault(); tour.i++; showStep(); } else if (e.key === "ArrowLeft") { tour.i = Math.max(0, tour.i - 1); showStep(); }
    });
  }

  /* ---------------- startup ---------------- */
  var standalone = false;
  function startStandalone() {
    // Opened directly in a browser (self-hosted or installed): data lives in this browser's storage.
    standalone = true;
    document.documentElement.classList.add("standalone");
    var KEY = "spending-data";
    try { if (!localStorage.getItem(KEY) && localStorage.getItem("sn-spending-preview")) localStorage.setItem(KEY, localStorage.getItem("sn-spending-preview")); } catch (e) {}
    backend = { save: function (text) {
      try { localStorage.setItem(KEY, text); }
      catch (e) { status("Couldn't save in this browser (storage full or blocked). Download a backup from \u2699."); }
    } };
    // Ask the browser not to clear this site's storage under pressure (matters most on iPhone).
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
    // Another tab or window of the app saved: merge it in rather than overwrite.
    window.addEventListener("storage", function (e) {
      if (e.key !== KEY || !e.newValue || e.newValue === lastSaved) return;
      var j = null; try { j = JSON.parse(e.newValue); } catch (err) {}
      if (!j || j.app !== APP || pending) return;
      lastSaved = e.newValue;
      data = Core.mergeData(data, j, "b"); normalize(); computeCodeOrder(); renderAll();
      if (JSON.stringify(data) !== e.newValue) save(true);
    });
    var fx = new URLSearchParams(location.search).get("fixture");
    if (fx) {
      fetch(fx).then(function (r) { return r.text(); }).then(function (t) { lastSaved = t; loadText(t); });
    } else {
      var t = ""; try { t = localStorage.getItem(KEY) || ""; } catch (e) {}
      lastSaved = t; loadText(t);
    }
    // Offline support + installability. Only when running as its own app, never inside Standard Notes.
    if ("serviceWorker" in navigator && location.protocol !== "file:" && !fx) {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    }
  }
  function startSN(api) {
    api.initialize({ debounceSave: 300 });
    var connected = false;
    api.subscribe(function () {
      var incoming = api.text, isFirst = !connected;
      if (!connected) {
        connected = true;
        backend = {
          save: function (text, preview) { api.text = text; api.preview = preview; },
          locked: function () { try { return !!api.locked; } catch (e) { return false; } }
        };
      } else if (incoming === lastSaved) return;   // echo of our own save
      lastSaved = incoming;
      var j = null; try { j = JSON.parse(incoming); } catch (e) {}
      if (!isFirst && j && j.app === APP && data && data.app === APP && !pending && data.entries) {
        // A change synced from another device while this one may have unsaved edits: merge entry by entry
        // (newest edit wins, deletions stick) instead of overwriting, then save the result if it differs.
        clearTimeout(saveTimer);
        data = Core.mergeData(data, j, "b"); normalize(); computeCodeOrder();
        renderAll();
        if (JSON.stringify(data) !== incoming) save(true);
        return;
      }
      loadText(incoming);
    });
  }

  wire();
  data = freshData(); computeCodeOrder(); renderAll();
  $("addForm").hidden = true;
  var api = window.snApi;
  if (window.parent !== window && api && api.initialize) startSN(api);
  else startStandalone();
})();
