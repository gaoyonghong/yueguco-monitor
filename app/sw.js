/* Service Worker：静态资源预缓存；行情接口始终走网络 */
const CACHE = 'ygc-monitor-v43';
const ASSETS = [
  './', './index.html', './css.css',
  './config.js', './blocks.js', './lian2_data.js', './review_alerts_data.js', './api.js', './logger.js', './engine.js', './notify.js',
  './chart.js', './detail.js', './history_records.js', './record.js', './sellmonitor.js', './auction.js', './review.js', './ui.js', './main.js',
  './manifest.webmanifest', './icon.svg'
];

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS).catch(() => {})));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(k => k !== CACHE).map(k => caches.delete(k))
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  // 行情接口：网络优先，不缓存
  if (/eastmoney|gtimg\.cn|sinajs|10jqka/.test(url.host)) {
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
    return;
  }
  // 静态资源：缓存优先，后台更新
  e.respondWith(
    caches.match(e.request).then(hit => {
      const net = fetch(e.request).then(resp => {
        if (resp && resp.ok) caches.open(CACHE).then(c => c.put(e.request, resp.clone()));
        return resp;
      }).catch(() => hit);
      return hit || net;
    })
  );
});
