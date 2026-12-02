(function () {
    if (window.__linuxRevealArmed) return;
    window.__linuxRevealArmed = true;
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
        var done = false;
        var run = function () {
            if (done) return;
            done = true;
            fn();
        };
        if (window.requestAnimationFrame) requestAnimationFrame(function () { requestAnimationFrame(run); });
        setTimeout(run, 50);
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
        setTimeout(go, 4000);
    }

    function whenFonts(fn, cap) {
        var finished = false;
        var go = function () {
            if (finished) return;
            finished = true;
            fn();
        };
        setTimeout(go, cap || 1500);
        var start = function () {
            if (finished) return;
            if (!document.fonts) return go();
            if (document.fonts.status === "loading") {
                document.fonts.ready.then(go);
                return;
            }
            // Faces already on the document can reveal now; if none have been
            // requested yet, check again on the next task.
            if (document.fonts.size > 0) return go();
            setTimeout(start, 50);
        };
        setTimeout(start, 0);
    }

    function arm() {
        whenVeil(function () {
            whenFonts(function () { afterPaint(reveal); }, 1500);
        });
    }

    arm();

    window.whenGuideReady = function (callback) {
        if (window.__linuxRevealed) {
            callback();
            return;
        }
        document.addEventListener("linux-guide-ready", callback, { once: true });
    };
})();
