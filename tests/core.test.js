// Run with: node --test tests/
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../core.js");

const codes = [
  { code: "F", name: "Groceries", kind: "spend" }, { code: "M", name: "Monthly", kind: "recurring" },
  { code: "GW", name: "Growth", kind: "growth" }
];

test("amounts: plain, signs, math", () => {
  assert.equal(C.signedAmount("12"), 12);
  assert.equal(C.signedAmount("$1,250.50"), 1250.5);
  assert.equal(C.signedAmount("-25"), -25);
  assert.equal(C.signedAmount("−25"), -25);
  assert.equal(C.signedAmount("+25"), 25);
  assert.equal(C.signedAmount("12+8.50"), 20.5);
  assert.equal(C.signedAmount("-12+8"), -20);           // leading minus applies to the whole thing
  assert.equal(C.signedAmount("3*4.25"), 12.75);
  assert.equal(C.signedAmount("3x4"), 12);
  assert.equal(C.signedAmount("(20+15)/2"), 17.5);
  assert.equal(C.signedAmount("0.1+0.2"), 0.3);
  assert.ok(Number.isNaN(C.signedAmount("")));
  assert.ok(Number.isNaN(C.signedAmount("0")));
  assert.ok(Number.isNaN(C.signedAmount("12+")));
  assert.ok(Number.isNaN(C.signedAmount("abc")));
  assert.ok(Number.isNaN(C.signedAmount("1/0")));
  assert.equal(C.evalAmount("12+8").math, true);
  assert.equal(C.evalAmount("12").math, false);
});

test("totals match the old spreadsheet formulas", () => {
  const e = [
    { date: "2026-11-01", amount: 50, code: "F" }, { date: "2026-11-09", amount: 180, code: "M" },
    { date: "2026-11-20", amount: -150, code: "GW" }, { date: "2026-12-01", amount: 9, code: "F" }
  ];
  const t = C.totals(e, codes, "2026-11");
  assert.equal(t.spent, 80);
  assert.equal(t.positive, 230);       // without negatives
  assert.equal(t.income, 150);         // GW income = abs(sum of negatives)
  assert.equal(t.nrc, 50);             // excludes recurring and growth
  assert.equal(t.nrcGrowth, -100);     // nrc + growth
  assert.equal(C.totals(e, codes, "2026-11", 5).spent, 50);   // month-to-date
});

test("shiftMonth crosses years", () => {
  assert.equal(C.shiftMonth("2026-01", -1), "2025-12");
  assert.equal(C.shiftMonth("2026-12", 1), "2027-01");
});

test("bills copy clamps day to month length", () => {
  const e = [{ date: "2026-01-31", amount: 14, desc: "Phone", code: "M" }, { date: "2026-01-05", amount: 9, desc: "Coffee", code: "F" }];
  assert.deepEqual(C.billsToCopy(e, codes, "2026-02"), [{ date: "2026-02-28", amount: 14, desc: "Phone", code: "M" }]);
  assert.equal(C.hasRecurring(e, codes, "2026-01"), true);
  assert.equal(C.hasRecurring(e, codes, "2026-02"), false);
});

test("typo guard", () => {
  const e = [5, 6, 5, 4].map((a, i) => ({ date: "2026-11-0" + (i + 1), amount: a, desc: "Coffee", code: "F" }));
  assert.ok(C.unusualAmount(e, "coffee", 50));
  assert.equal(C.unusualAmount(e, "Coffee", 12), null);
  assert.equal(C.unusualAmount(e, "Gas", 500), null);           // no history
  assert.equal(C.unusualAmount(e.slice(0, 1), "Coffee", 50), null);
});

test("merge: union by id, newer edit wins, deletions stick", () => {
  const base = { app: "sn-spending", codes: codes.slice(), suggestions: {}, deleted: {} };
  const a = { ...base, entries: [
    { id: "1", date: "2026-12-01", amount: 5, desc: "A", code: "F", u: 10 },
    { id: "2", date: "2026-12-01", amount: 7, desc: "B", code: "F", u: 10 },
    { id: "3", date: "2026-12-02", amount: 1, desc: "phone-only", code: "F", u: 20 } ] };
  const b = { ...base, codes: codes.concat([{ code: "Z", name: "New", kind: "spend" }]), suggestions: { Shell: "G" },
    deleted: { "2": 30 }, entries: [
    { id: "1", date: "2026-12-01", amount: 6, desc: "A edited", code: "F", u: 15 },
    { id: "4", date: "2026-12-03", amount: 2, desc: "laptop-only", code: "F", u: 25 } ] };
  const m = C.mergeData(a, b, "a");
  assert.deepEqual(m.entries.map(e => e.id + ":" + e.desc), ["1:A edited", "3:phone-only", "4:laptop-only"]);
  assert.ok(m.codes.some(c => c.code === "Z"));
  assert.equal(m.suggestions.Shell, "G");
  // an entry edited after it was deleted elsewhere comes back
  const c2 = C.mergeData({ ...base, entries: [{ id: "9", date: "2026-12-01", amount: 1, code: "F", u: 50 }] }, { ...base, deleted: { "9": 40 }, entries: [] }, "a");
  assert.equal(c2.entries.length, 1);
  // merging is order-independent for entries
  assert.deepEqual(C.mergeData(a, b, "b").entries.map(e => e.id), m.entries.map(e => e.id));
});

test("search matches description or category name", () => {
  const e = [{ date: "2026-11-01", amount: 5, desc: "Coffee", code: "F" }, { date: "2026-11-02", amount: 9, desc: "Phone", code: "M" }];
  assert.equal(C.search(e, codes, "coff").length, 1);
  assert.equal(C.search(e, codes, "monthly").length, 1);
  assert.equal(C.search(e, codes, "").length, 0);
});

test("start fresh keeps last month as reference and remembers descriptions", () => {
  const d = { app: "sn-spending", codes, suggestions: {}, deleted: { x: 1 }, original: "{}", entries: [
    { id: "a", date: "2026-10-03", amount: 4, desc: "Coffee", code: "F", u: 1 },
    { id: "b", date: "2026-11-02", amount: 6, desc: "Coffee", code: "F", u: 1 },
    { id: "c", date: "2026-11-09", amount: 180, desc: "Power", code: "M", u: 1 },
    { id: "d", date: "2026-12-01", amount: 9, desc: "Lunch", code: "F", u: 1 } ] };
  const f = C.startFresh(d, "2026-12");
  assert.deepEqual(f.entries.map(e => e.id), ["d"]);              // this month's entries stay
  assert.equal(f.carry.month, "2026-11");
  assert.deepEqual(f.carry.entries.map(e => e.id), ["b", "c"]);   // only last month is kept for reference
  assert.equal(f.carry.memory.coffee.n, 2);
  assert.equal(f.carry.memory.coffee.amount, 6);                   // most recent amount
  assert.deepEqual(f.deleted, {});
  assert.equal(f.original, undefined);
  assert.equal(d.entries.length, 4);                               // input untouched
  // bills still come from the reference month
  assert.equal(C.billsToCopy(f.entries.concat(f.carry.entries), codes, "2026-12").length, 1);
  // doing it again next month folds the reference into memory
  const g = C.startFresh({ ...f, entries: f.entries.concat([{ id: "e", date: "2026-12-05", amount: 5, desc: "Coffee", code: "F" }]) }, "2027-01");
  assert.equal(g.carry.month, "2026-12");
  assert.equal(g.carry.memory.coffee.n, 3);
  assert.equal(C.startFresh({ ...d, entries: [d.entries[3]] }, "2026-12"), null);   // nothing older to clear
});
