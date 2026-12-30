// ads-widget.js v3 — Muse Sponsored Ads (supports inline placement)
(function () {
    'use strict';
    var API_BASE = '/api';
    var pathname = (location.pathname || '/').toLowerCase();
    var fileName = pathname.split('/').pop() || '';
    var page = fileName.replace(/\.html$/, '') || 'index';
    var validPlacements = ['centre','hot','slideshow','explore','channels','shops','groups','events','polls','stories','profile','friends','messages','bookmarks'];
    var defaultPlacement = validPlacements.indexOf(page) !== -1 ? page : 'all';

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
            '.muse-ads-container{margin:12px 16px;display:block;}',
            '.muse-ad-slot{display:block;margin:8px 0;}',
            '.muse-ad-slot .muse-ads-container{margin:0;}',
            '.muse-ad-card{position:relative;background:linear-gradient(135deg,rgba(28,28,52,.96),rgba(18,18,34,.96));border:1px solid rgba(255,215,0,.45);border-radius:14px;overflow:hidden;box-shadow:0 6px 24px rgba(0,0,0,.35);}',
            '.muse-ad-top{display:flex;justify-content:space-between;align-items:center;padding:8px 12px;background:rgba(255,215,0,.1);border-bottom:1px solid rgba(255,215,0,.18);}',
            '.muse-ad-sponsored{font-size:.65rem;font-weight:700;text-transform:uppercase;letter-spacing:.8px;color:#FFD700;background:rgba(255,215,0,.18);padding:3px 8px;border-radius:10px;}',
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
        container.style.display = 'block';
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

    // ---- Public API ----
    // Insert an ad slot into a specific container.
    // Usage: MuseAds.insertAd(document.getElementById('feed'), 'centre');
    function insertAd(container, placement) {
        if (!container) return;
        var pl = (placement || defaultPlacement || 'all').toLowerCase();
        var slot = document.createElement('div');
        slot.className = 'muse-ad-slot';
        slot.setAttribute('data-placement', pl);
        container.appendChild(slot);
        var url = API_BASE + '/ads?placement=' + encodeURIComponent(pl) + '&_t=' + Date.now();
        fetch(url)
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (d && d.success && d.ads && d.ads.length) mountAds(slot, d.ads);
                else slot.remove(); // no ad available → remove empty slot
            })
            .catch(function () { slot.remove(); });
    }

    // Optional: still allow the old top-of-page auto ad
    function enableTopAd(placement) {
        var pl = (placement || defaultPlacement || 'all').toLowerCase();
        var slot = document.createElement('div');
        slot.className = 'muse-ad-slot';
        slot.setAttribute('data-placement', pl);
        var anchor = document.querySelector('.feed-toggle-bar') || document.querySelector('.filter-bar') || document.querySelector('header');
        var host = document.querySelector('.app-container') || document.body;
        if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(slot, anchor.nextSibling);
        else host.insertBefore(slot, host.firstChild);
        fetch(API_BASE + '/ads?placement=' + encodeURIComponent(pl) + '&_t=' + Date.now())
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (d && d.success && d.ads && d.ads.length) mountAds(slot, d.ads);
                else slot.remove();
            })
            .catch(function () { slot.remove(); });
    }

    window.MuseAds = {
        insertAd: insertAd,
        enableTopAd: enableTopAd,
        refresh: function () { /* no-op; inline ads are managed per page */ }
    };

    // No auto top ad by default — pages now control ad placement.
    // If you want the top ad back on a page, call MuseAds.enableTopAd('page') in that page's script.
})();
