// muse-watermark.js — draggable video watermark + display overlay
(function () {
    function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]); }); }
    function parseW(v) {
        if (!v) return null;
        if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { return null; } }
        if (!v || typeof v !== 'object') return null;
        return { text: String(v.text || '@Muse'), x: clamp(Number(v.x) || 50, 0, 100), y: clamp(Number(v.y) || 50, 0, 100), size: Number(v.size) || 14, color: v.color || '#FFD700', opacity: Number(v.opacity) || 0.85 };
    }
    function makeEl(w) {
        var el = document.createElement('div');
        el.className = 'muse-wm';
        el.style.cssText = 'position:absolute;left:' + w.x + '%;top:' + w.y + '%;transform:translate(-50%,-50%);padding:4px 8px;border-radius:6px;background:rgba(0,0,0,.35);color:' + w.color + ';font:700 ' + w.size + 'px -apple-system,Arial,sans-serif;text-shadow:0 1px 3px rgba(0,0,0,.8);cursor:grab;user-select:none;z-index:20;white-space:nowrap;border:1px dashed rgba(255,215,0,.6);opacity:' + w.opacity + ';';
        el.textContent = w.text || '@Muse';
        return el;
    }
    function overlayHTML(v) {
        var w = parseW(v); if (!w) return '';
        return '<div class="muse-wm" style="position:absolute;left:' + w.x + '%;top:' + w.y + '%;transform:translate(-50%,-50%);padding:3px 7px;border-radius:5px;background:rgba(0,0,0,.3);color:' + w.color + ';font:700 ' + w.size + 'px -apple-system,Arial,sans-serif;text-shadow:0 1px 3px #000;pointer-events:none;z-index:5;white-space:nowrap;opacity:' + w.opacity + ';">' + esc(w.text) + '</div>';
    }
    function attachPreview(container, opts) {
        opts = opts || {};
        var w = { text: opts.text || '@Muse · MuseSocial', x: opts.x != null ? opts.x : 85, y: opts.y != null ? opts.y : 90, size: opts.size || 14, color: opts.color || '#FFD700', opacity: opts.opacity || 0.9 };
        if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
        var el = makeEl(w); container.appendChild(el);
        var dragging = false, startX = 0, startY = 0, startPX = 0, startPY = 0, rect = null;
        function down(e) { if (e.button !== undefined && e.button !== 0) return; e.preventDefault(); dragging = true; rect = container.getBoundingClientRect(); var p = e.touches ? e.touches[0] : e; startX = p.clientX; startY = p.clientY; startPX = w.x; startPY = w.y; el.style.cursor = 'grabbing'; }
        function move(e) { if (!dragging) return; var p = e.touches ? e.touches[0] : e; var dx = (p.clientX - startX) / rect.width * 100; var dy = (p.clientY - startY) / rect.height * 100; w.x = clamp(startPX + dx, 2, 98); w.y = clamp(startPY + dy, 2, 98); el.style.left = w.x + '%'; el.style.top = w.y + '%'; if (e.cancelable) e.preventDefault(); }
        function up() { if (!dragging) return; dragging = false; el.style.cursor = 'grab'; }
        el.addEventListener('mousedown', down); el.addEventListener('touchstart', down, { passive: false });
        window.addEventListener('mousemove', move); window.addEventListener('touchmove', move, { passive: false });
        window.addEventListener('mouseup', up); window.addEventListener('touchend', up);
        return {
            get: function () { return Object.assign({}, w); },
            set: function (nw) { var p = parseW(nw); if (p) { Object.assign(w, p); el.textContent = w.text; el.style.left = w.x + '%'; el.style.top = w.y + '%'; el.style.color = w.color; el.style.fontSize = w.size + 'px'; el.style.opacity = w.opacity; } },
            destroy: function () { try { el.remove(); } catch (e) {} window.removeEventListener('mousemove', move); window.removeEventListener('touchmove', move); window.removeEventListener('mouseup', up); window.removeEventListener('touchend', up); },
            el: el
        };
    }
    function scan(root) {
        root = root || document;
        root.querySelectorAll('[data-watermark]').forEach(function (el) {
            if (el.dataset.wmDone) return;
            el.dataset.wmDone = '1';
            var w; try { w = JSON.parse(el.getAttribute('data-watermark')); } catch (e) { w = null; }
            if (!w) return;
            var host = el.parentElement || el;
            if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
            var d = makeEl(parseW(w)); d.style.pointerEvents = 'none'; d.style.cursor = 'default'; d.style.border = 'none'; d.style.background = 'rgba(0,0,0,.25)'; host.appendChild(d);
        });
    }
    window.MuseWatermark = { attachPreview: attachPreview, parse: parseW, overlayHTML: overlayHTML, scan: scan, toJSON: function (w) { return JSON.stringify(parseW(w) || w); } };
})();
