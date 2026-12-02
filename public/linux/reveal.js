(function () {
    if (window.__linuxRevealArmed) return;
    window.__linuxRevealArmed = true;
    var path = location.pathname;
    if (path !== "/linux" && path.indexOf("/linux/") !== 0) return;
    document.documentElement.classList.add("linux-glass-wait");

    function reveal() {
        if (window.__linuxRevealed) return;
        window.__linuxRevealed = true;
        var veil = document.querySelector(".linux-backdrop-veil");
        if (veil) veil.classList.add("is-shown");
        document.documentElement.classList.add("linux-revealed");
        document.documentElement.classList.remove("linux-glass-wait");
        document.dispatchEvent(new Event("linux-guide-ready"));
    }

    function afterPaint(fn) {
        if (window.requestAnimationFrame) requestAnimationFrame(function () { requestAnimationFrame(fn); });
        else fn();
    }

    function whenVeil(fn) {
        if (document.querySelector(".linux-backdrop-veil")) return fn();
        var finished = false;
        var go = function () {
            if (finished) return;
            finished = true;
            obs.disconnect();
            fn();
        };
        var obs = new MutationObserver(function () {
            if (document.querySelector(".linux-backdrop-veil")) go();
        });
        obs.observe(document.documentElement, { childList: true, subtree: true });
        // The veil can arrive between the first lookup and observe.
        if (document.querySelector(".linux-backdrop-veil")) go();
        setTimeout(go, 4000);
    }

    function whenFonts(fn, cap) {
        var finished = false;
        var go = function () {
            if (finished) return;
            finished = true;
            fn();
        };
        var start = function () {
            if (!document.fonts) return go();
            if (document.fonts.status === "loading") document.fonts.ready.then(go);
            else go();
        };
        // New text in a streamed body may start font loads on the next task.
        setTimeout(start, 0);
        setTimeout(go, cap || 1500);
    }

    function arm() {
        whenVeil(function () {
            whenFonts(function () { afterPaint(reveal); }, 1500);
        });
    }

    // The veil lives in the layout, immediately after this script, so reveal
    // can start before a long checklist or oneshot body has finished parsing.
    arm();

    window.whenGuideReady = function (callback) {
        if (window.__linuxRevealed) {
            callback();
            return;
        }
        document.addEventListener("linux-guide-ready", callback, { once: true });
    };
})();
