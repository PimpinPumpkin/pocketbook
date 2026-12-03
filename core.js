/* Pocketbook core: pure logic with no DOM, so it can be tested in Node and reused by any front end
 * (Standard Notes editor today; a standalone or installable app later).
 */
(function (root) {
  "use strict";

  /* ---------- amounts ---------- */
  // Parses what's typed in the amount box. A leading minus means money coming in.
  // The rest may be simple math: "12+8.50", "3*4.25", "(20+15)/2". Returns { value, neg, math } or null.
  function evalAmount(input) {
    var s = String(input == null ? "" : input).replace(/[$,\s]/g, "").replace(/−/g, "-");
    if (!s) return null;
    var neg = false;
    if (s[0] === "-") { neg = true; s = s.slice(1); }
    else if (s[0] === "+") s = s.slice(1);
    if (!s || /[^0-9.+\-*/x×()]/.test(s)) return null;
    s = s.replace(/[x×]/g, "*");
    var i = 0;
    function peek() { return s[i]; }
    function num() {
      var m = s.slice(i).match(/^\d*\.?\d+|^\d+\./);
      if (!m) throw 0;
      i += m[0].length; return parseFloat(m[0]);
    }
    function factor() {
      if (peek() === "(") { i++; var v = expr(); if (peek() !== ")") throw 0; i++; return v; }
      if (peek() === "-") { i++; return -factor(); }
      return num();
    }
    function term() {
      var v = factor();
      while (peek() === "*" || peek() === "/") { var op = s[i++], r = factor(); v = op === "*" ? v * r : v / r; }
      return v;
    }
    function expr() {
      var v = term();
      while (peek() === "+" || peek() === "-") { var op = s[i++], r = term(); v = op === "+" ? v + r : v - r; }
      return v;
    }
    try {
      var v = expr();
      if (i !== s.length || !isFinite(v)) return null;
      return { value: Math.round(Math.abs(v) * 100) / 100 * (v < 0 ? -1 : 1), neg: neg, math: /[+\-*/()]/.test(s) };
    } catch (e) { return null; }
  }
  // Final signed amount for an entry, or NaN.
  function signedAmount(input) {
    var r = evalAmount(input);
    if (!r || r.value === 0) return NaN;
    return r.neg ? -r.value : r.value;
  }

  /* ---------- months ---------- */
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function monthOf(iso) { return iso.slice(0, 7); }
  function shiftMonth(m, by) {
    var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + by;
    y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12;
    return y + "-" + pad(mo + 1);
  }
  function daysIn(m) { return new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(); }

  /* ---------- totals ---------- */
  function kindOf(codes, code) {
    for (var i = 0; i < codes.length; i++) if (codes[i].code === code) return codes[i].kind || "spend";
    return "spend";
  }
  // uptoDay: only count entries on or before this day of the month (for "this point last month").
  function totals(entries, codes, month, uptoDay) {
    var t = { spent: 0, positive: 0, income: 0, nrc: 0, growth: 0, nrcGrowth: 0, byCode: {}, count: 0 };
    entries.forEach(function (e) {
      if (monthOf(e.date) !== month) return;
      if (uptoDay && +e.date.slice(8, 10) > uptoDay) return;
      var a = e.amount, k = kindOf(codes, e.code);
      t.count++; t.spent += a;
      if (a >= 0) t.positive += a; else t.income -= a;
      if (k === "spend") t.nrc += a;
      if (k === "growth") t.growth += a;
      t.byCode[e.code] = (t.byCode[e.code] || 0) + a;
    });
    t.nrcGrowth = t.nrc + t.growth;
    return t;
  }

  /* ---------- typo guard ---------- */
  // Is this amount far above what this description usually costs? Needs at least 2 past entries.
  function unusualAmount(entries, desc, amount) {
    if (!desc || amount <= 0) return null;
    var k = desc.trim().toLowerCase();
    var past = entries.filter(function (e) { return e.desc && e.desc.trim().toLowerCase() === k && e.amount > 0; })
      .map(function (e) { return e.amount; }).sort(function (a, b) { return a - b; });
    if (past.length < 2) return null;
    var mid = past.length >> 1, median = past.length % 2 ? past[mid] : (past[mid - 1] + past[mid]) / 2;
    return amount >= median * 5 && amount - median >= 20 ? { usual: median } : null;
  }

  /* ---------- recurring bills ---------- */
  // Copies of last month's recurring entries, dated the same day this month (clamped to month length).
  function billsToCopy(entries, codes, month) {
    var prev = shiftMonth(month, -1), max = daysIn(month);
    return entries.filter(function (e) { return monthOf(e.date) === prev && kindOf(codes, e.code) === "recurring"; })
      .map(function (e) {
        var d = Math.min(+e.date.slice(8, 10), max);
        return { date: month + "-" + pad(d), amount: e.amount, desc: e.desc, code: e.code };
      });
  }
  function hasRecurring(entries, codes, month) {
    return entries.some(function (e) { return monthOf(e.date) === month && kindOf(codes, e.code) === "recurring"; });
  }

  /* ---------- merging two copies of a note ---------- */
  // Entries are matched by id. The newer edit (u) wins; deletions are kept as tombstones in `deleted`.
  // Settings (categories, targets, autofill words, prefs) come from `prefer` ("a" or "b"), with any
  // category or autofill word only the other side has added in.
  function mergeData(a, b, prefer) {
    var win = prefer === "a" ? a : b, other = win === a ? b : a;
    var out = JSON.parse(JSON.stringify(win));
    var deleted = {};
    [a.deleted || {}, b.deleted || {}].forEach(function (d) {
      Object.keys(d).forEach(function (id) { deleted[id] = Math.max(deleted[id] || 0, d[id]); });
    });
    var byId = {};
    [a.entries || [], b.entries || []].forEach(function (list) {
      list.forEach(function (e) {
        var cur = byId[e.id];
        if (!cur || (e.u || 0) > (cur.u || 0)) byId[e.id] = JSON.parse(JSON.stringify(e));
      });
    });
    out.entries = Object.keys(byId).map(function (id) { return byId[id]; })
      .filter(function (e) { return !(deleted[e.id] && deleted[e.id] >= (e.u || 0)); });
    out.deleted = deleted;
    var have = {}; (out.codes || []).forEach(function (c) { have[c.code] = 1; });
    (other.codes || []).forEach(function (c) { if (!have[c.code]) { out.codes.push(JSON.parse(JSON.stringify(c))); have[c.code] = 1; } });
    out.suggestions = out.suggestions || {};
    Object.keys(other.suggestions || {}).forEach(function (w) { if (!(w in out.suggestions)) out.suggestions[w] = other.suggestions[w]; });
    sortEntries(out.entries);
    return out;
  }
  function sortEntries(list) {
    list.sort(function (x, y) { return x.date < y.date ? -1 : x.date > y.date ? 1 : (x.t || 0) - (y.t || 0); });
    return list;
  }

  /* ---------- search ---------- */
  function search(entries, codes, q) {
    q = String(q || "").trim().toLowerCase(); if (!q) return [];
    var names = {}; codes.forEach(function (c) { names[c.code] = (c.name || "").toLowerCase(); });
    return entries.filter(function (e) {
      return (e.desc || "").toLowerCase().indexOf(q) >= 0 || (names[e.code] || "").indexOf(q) >= 0;
    });
  }

  /* ---------- starting fresh (one note per month) ---------- */
  // For people who duplicate last month's note: clears entries from before `month`, but keeps the
  // previous month's entries as read-only reference (`carry`) so totals comparison, bills and the typo
  // guard still work, and folds everything removed into `carry.memory` (description -> category, amount, count)
  // so autofill keeps its history. Entries already in `month` stay.
  function startFresh(data, month) {
    var out = JSON.parse(JSON.stringify(data));
    var prev = shiftMonth(month, -1);
    var old = out.entries.filter(function (e) { return monthOf(e.date) < month; });
    if (!old.length) return null;
    var memory = (out.carry && out.carry.memory) ? out.carry.memory : {};
    var fold = function (e) {
      if (!e.desc) return;
      var k = e.desc.trim().toLowerCase(), m = memory[k];
      if (!m) m = memory[k] = { name: e.desc.trim(), code: e.code, amount: e.amount, n: 0, last: "" };
      m.n++;
      if (e.date >= m.last) { m.last = e.date; m.code = e.code; m.amount = e.amount; m.name = e.desc.trim(); }
    };
    // (the previous reference month was already folded in when it was cleared, so don't count it again)
    old.forEach(fold);
    // keep memory from growing forever: most used 500
    var keys = Object.keys(memory);
    if (keys.length > 500) {
      keys.sort(function (x, y) { return memory[y].n - memory[x].n; }).slice(500).forEach(function (k) { delete memory[k]; });
    }
    var ref = old.filter(function (e) { return monthOf(e.date) === prev; })
      .map(function (e) { return { id: e.id, date: e.date, amount: e.amount, desc: e.desc, code: e.code, t: e.t }; });
    out.carry = { month: prev, entries: ref, memory: memory, from: month };
    out.entries = out.entries.filter(function (e) { return monthOf(e.date) >= month; });
    out.deleted = {};
    delete out.original;
    return out;
  }

  var api = {
    evalAmount: evalAmount, signedAmount: signedAmount, monthOf: monthOf, shiftMonth: shiftMonth, daysIn: daysIn,
    totals: totals, unusualAmount: unusualAmount, billsToCopy: billsToCopy, hasRecurring: hasRecurring,
    mergeData: mergeData, sortEntries: sortEntries, search: search, startFresh: startFresh
  };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SpendCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
