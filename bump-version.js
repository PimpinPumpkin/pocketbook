#!/usr/bin/env node
// Usage: node bump-version.js 1.7.0
// Updates every place the version lives, so Standard Notes and the offline app both pick up the release.
const fs = require("fs");
const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v || "")) { console.error("usage: node bump-version.js X.Y.Z"); process.exit(1); }
const edits = {
  "ext.json": (s) => s.replace(/"version": "[^"]+"/, `"version": "${v}"`),
  "app.js": (s) => s.replace(/var VERSION = "[^"]+"/, `var VERSION = "${v}"`),
  "index.html": (s) => s.replace(/\?v=\d+\.\d+\.\d+/g, `?v=${v}`),
  "sw.js": (s) => s.replace(/var VERSION = "[a-z]+-[^"]+"/, `var VERSION = "pocketbook-${v}"`).replace(/\?v=\d+\.\d+\.\d+/g, `?v=${v}`),
  "package.json": (s) => s.replace(/"version": "[^"]+"/, `"version": "${v}"`)
};
for (const [file, fn] of Object.entries(edits)) {
  const before = fs.readFileSync(file, "utf8"), after = fn(before);
  if (before === after) console.warn(`  ${file}: nothing changed (already ${v}?)`);
  fs.writeFileSync(file, after);
}
console.log(`Version set to ${v}. Commit and push to release.`);
