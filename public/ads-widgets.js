// ads-widget.js — Muse Sponsored Ads
// Usage: <script src="ads-widget.js"></script>
// Optional manual slot: <div class="muse-ad-slot" data-placement="centre"></div>
(function () {
    'use strict';
    var API_BASE = '/api';
    var path = (location.pathname || '/').replace(/\/+$/, '') || '/';
    var placementMap = {
        '/centre.html': 'centre', '/hot.html': 'hot', '/slideshow.html': 'slideshow',
        '/explore.html': 'explore', '/channels.html': 'channels', '/shops.html': 'shops',
        '/groups.html': 'groups', '/events.html': 'events', '/polls.html': 'polls',
        '/stories.html': 'stories', '/profile.html': 'profile', '/friends.html': 'friends',
        '/messages.html': 'messages', '/bookmarks.html': 'bookmarks'
    };
    var defaultPlacement = placementMap[path] || 'all';

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
            return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]);
        });
    }

    var cssInjected = false;
    function injectCSS() {
        if (cssInjected) return;
        cssInjected = true;
        var css = [
            '.muse-ads-container{margin:12px 16px;}',
            '.muse-ad-card{position:relative;background:linear-gradient(135deg,rgba(28,28,52,.95),rgba(18,18,34,.95));border:1px solid rgba(255,215,0,.35);border-radius:14px;overflow:hidden;box-shadow:0 6px 24px rgba(0,0,0,.35);}',
            '.muse-ad-top{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;background:rgba(255,215,0,.08);border-bottom:1px solid rgba(255,215,0,.15);}',
            '.muse-ad-sponsored{font-size:.65rem;font-weight:700;text-transform:uppercase;letter-spacing:.8px;color:#FFD700;background:rgba(255,215,0,.15);padding:3px 8px;border-radius:10px;}',
            '.muse-ad-sponsor-name{font-size:.75rem;color:#FFD700;font-weight:600;}',
            '.muse-ad-body{display:flex;gap:12px;padding:12px;align-items:center;}',
            '.muse-ad-img{width:96px;height:96px;border-radius:10px;object-fit:cover;flex-shrink:0;background:#1e1e35;cursor:pointer;}',
            '.muse-ad-img-placeholder{width:96px;height:96px;border-radius:10px;background:radial-gradient(circle at 30% 30%,#2a2a45,#121222);display:flex;align-items:center;justify-content:center;font-size:2rem;flex-shrink:0;cursor:pointer;}',
            '.muse-ad-info{flex:1;min-width:0;}',
            '.muse-ad-title{font-size:.95rem;font-weight:700;color:#fff;margin-bottom:4px;}',
            '.muse-ad-desc{font-size:.78rem;color:#c9c9dc;line-height:1.4;margin-bottom:8px;}',
            '.muse-ad-cta{display:inline-block;padding:7px 18px;background:#FFD700;color:#000;border:none;border-radius:18px;font-size:.78rem;font-weight:700;cursor:pointer;text-decoration:none;font-family:inherit;}',
            '.muse-ad-cta:hover{background:#ffe44d;}',
            '.muse-ad-dots{display:flex;gap:6px;justify-content:center;padding:0 0 10px;}',
            '.muse-ad-dot{width:7px;height:7px;border-radius:50%;background:#555;cursor:pointer;}',
            '.muse-ad-dot.active{background:#FFD700;}',
            '@media (max-width:480px){.muse-ad-img,.muse-ad-img-placeholder{width:72px;height:72px;}.muse-ad-desc{font-size:.75rem;}}'
        ].join('');
        var style = document.createElement('style');
        style.textContent = css;
        document.head.appendChild(style);
    }

    function mountAds(container, ads) {
        if (!ads || !ads.length) { container.innerHTML = ''; return; }
        injectCSS();
        var current = 0;
        var tracked = {};

        function clickAd(ad) {
            try { fetch(API_BASE + '/ads/' + encodeURIComponent(ad.id) + '/click', { method: 'POST' }).catch(function () {}); } catch (e) {}
            if (ad.link_url) window.open(ad.link_url, '_blank', 'noopener');
        }

        function render() {
            var ad = ads[current];
            var imgHtml = ad.image
                ? '<img class="muse-ad-img" src="' + esc(ad.image) + '" alt="Sponsored" data-ad-click="1">'
                : '<div class="muse-ad-img-placeholder" data-ad-click="1">📢</div>';
            container.innerHTML =
                '<div class="muse-ads-container"><div class="muse-ad-card">' +
                '<div class="muse-ad-top"><span class="muse-ad-sponsored">Sponsored</span><span class="muse-ad-sponsor-name">' + esc(ad.sponsor || 'Muse Sponsor') + '</span></div>' +
                '<div class="muse-ad-body">' + imgHtml +
                '<div class="muse-ad-info"><div class="muse-ad-title">' + esc(ad.title || '') + '</div>' +
                (ad.description ? '<div class="muse-ad-desc">' + esc(ad.description) + '</div>' : '') +
                '<button class="muse-ad-cta" data-ad-click="1">' + esc(ad.cta_text || 'Learn More') + '</button>' +
                '</div></div>' +
                (ads.length > 1 ? '<div class="muse-ad-dots">' + ads.map(function (a, i) {
                    return '<span class="muse-ad-dot ' + (i === current ? 'active' : '') + '" data-ad-dot="' + i + '"></span>';
                }).join('') + '</div>' : '') +
                '</div></div>';

            container.querySelectorAll('[data-ad-click]').forEach(function (el) {
                el.addEventListener('click', function (e) { e.preventDefault(); clickAd(ad); });
            });
            container.querySelectorAll('[data-ad-dot]').forEach(function (el) {
                el.addEventListener('click', function () {
                    current = parseInt(el.getAttribute('data-ad-dot'), 10) || 0;
                    render();
                });
            });

            if (!tracked[ad.id]) {
                tracked[ad.id] = true;
                try { fetch(API_BASE + '/ads/' + encodeURIComponent(ad.id) + '/impression', { method: 'POST' }).catch(function () {}); } catch (e) {}
            }
        }

        render();
        if (ads.length > 1) {
            setInterval(function () {
                if (document.hidden || !document.body.contains(container)) return;
                current = (current + 1) % ads.length;
                render();
            }, 9000);
        }
    }

    function loadAndMount() {
        var slots = Array.prototype.slice.call(document.querySelectorAll('.muse-ad-slot, [data-ad-slot]'));
        if (!slots.length) {
            var host = document.querySelector('.app-container') || document.body;
            var slot = document.createElement('div');
            slot.className = 'muse-ad-slot';
            slot.setAttribute('data-placement', defaultPlacement);
            var header = host.querySelector && host.querySelector('header');
            if (header && header.parentNode === host) host.insertBefore(slot, header.nextSibling);
            else host.insertBefore(slot, host.firstChild);
            slots = [slot];
        }

        slots.forEach(function (slot) {
            var pl = (slot.getAttribute('data-placement') || defaultPlacement || 'all').toLowerCase();
            fetch(API_BASE + '/ads?placement=' + encodeURIComponent(pl))
                .then(function (r) { return r.json(); })
                .then(function (d) {
                    if (d && d.success && d.ads && d.ads.length) mountAds(slot, d.ads);
                })
                .catch(function () {});
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', loadAndMount);
    else loadAndMount();
})();
