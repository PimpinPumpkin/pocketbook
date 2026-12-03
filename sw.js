/* Offline support for the standalone app. Not used inside Standard Notes.
 * Serves from cache first so it opens instantly and offline, and refreshes the cache in the
 * background, so a new release shows up on the next open. Bump VERSION with each release. */
var VERSION = "pocketbook-1.7.0";
var FILES = ["./", "index.html", "style.css?v=1.7.0", "sn.min.css?v=1.7.0", "core.js?v=1.7.0", "app.js?v=1.7.0",
  "sn-api.js?v=1.7.0", "manifest.webmanifest", "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(function (cache) {
    return cache.match(req, { ignoreSearch: req.mode === "navigate" }).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    });
  }));
});
