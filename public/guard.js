// guard.js — prevents entering Muse without accepting terms (fixes loophole via legal pages)
(function() {
    try {
        var accepted = localStorage.getItem('muse_terms_accepted_v1') === 'true';
        if (accepted) return;

        // Pages that DO NOT require acceptance (readable before agreeing)
        var allowedPaths = [
            '/', '/index.html',
            '/terms.html', '/privacy.html', '/sitemap.html', '/sitemap.xml', '/legal.html',
            '/login.html', '/register.html',
            '/contact-muse.html'
        ];
        var path = location.pathname.replace(/\/+$/, '') || '/';
        if (allowedPaths.indexOf(path) !== -1) return;

        // Otherwise redirect to index and remember where they wanted to go
        try {
            if (path !== '/' && path !== '/index.html') {
                sessionStorage.setItem('muse_redirect_after_accept', location.pathname + location.search);
            }
        } catch (e) {}
        location.replace('/index.html');
    } catch (e) {}
})();
