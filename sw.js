/* 所见相机 Service Worker
 * 全部用相对路径（按 scope 解析），同源 GET 走「缓存优先 + 后台用 no-cache 重新校验」。
 * 每次发布改 VERSION，激活时清掉旧版本缓存。
 */
'use strict';
var VERSION = 'seen-cam-v3.1.1';
var ASSETS = [
  './', 'index.html', 'style.css', 'pipeline.js', 'cards.js', 'optics.js', 'colorsci.js', 'app.js', 'lab3d.js', 'gamut3d.js', 'manifest.webmanifest',
  'vendor/three.module.js', 'vendor/three.core.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
  'img/kitchen.jpg', 'img/night.jpg', 'img/sunset.jpg'
];
function abs(p) { return new URL(p, self.registration.scope).href; }

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(VERSION).then(function (c) {
    return Promise.all(ASSETS.map(function (p) { return c.add(new Request(abs(p), { cache: 'reload' })); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('seen-cam-') === 0 && k !== VERSION; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith(caches.open(VERSION).then(function (cache) {
    var key = req.mode === 'navigate' ? abs('index.html') : req;
    return cache.match(key, { ignoreSearch: true }).then(function (hit) {
      var refresh = fetch(req, { cache: 'no-cache' }).then(function (res) {
        if (res && res.ok && res.type === 'basic') cache.put(req.mode === 'navigate' ? abs('index.html') : req, res.clone());
        return res;
      });
      if (hit) { refresh.catch(function () {}); return hit; }
      return refresh.catch(function () { return cache.match(abs('index.html')).then(function (r) { return r || Response.error(); }); });
    });
  }));
});

self.addEventListener('message', function (e) {
  if (!e.data || e.data.type !== 'status' || !e.ports[0]) return;
  caches.open(VERSION).then(function (c) { return c.keys(); }).then(function (keys) {
    var have = {}; keys.forEach(function (k) { have[k.url] = 1; });
    var cached = ASSETS.filter(function (p) { return have[abs(p)]; }).length;
    e.ports[0].postMessage({ version: VERSION, cached: cached, total: ASSETS.length });
  });
});
