// Gitvora website: hero demo, theme preview, downloads, copy buttons.
(() => {
  "use strict";

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /* ------------------------------------------------------------ nav border on scroll */
  const nav = $("[data-nav]");
  if (nav) {
    const onScroll = () => nav.classList.toggle("is-scrolled", window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  /* ------------------------------------------------------------ hero: live staging demo */
  const demo = $("[data-demo]");
  if (demo) {
    const BRANCH = "fix/hunk-parser";
    const summary = $("[data-summary]", demo);
    const commitBtn = $("[data-commit]", demo);
    const selbar = $("[data-selbar]", demo);
    const selcount = $("[data-selcount]", demo);
    const stageBtn = $("[data-stage]", demo);
    const toast = $("[data-toast]", demo);
    const ahead = $("[data-ahead]", demo);
    const gutters = $$("button.g", demo);
    const adds = $("[data-adds]", demo);
    const dels = $("[data-dels]", demo);
    const fileCount = $("[data-filecount]", demo);
    const replay = $("[data-replay]");
    const labels = new Map(gutters.map((g) => [g, g.getAttribute("aria-label")]));
    let staged = 0;
    let commits = 0;
    let toastTimer;

    const selected = () => gutters.filter((g) => g.getAttribute("aria-pressed") === "true" && !g.closest(".ln").dataset.staged);

    const render = () => {
      const n = selected().length;
      selbar.hidden = n === 0;
      selcount.textContent = `${n} line${n === 1 ? "" : "s"} selected`;
      const ready = staged > 0 && summary.value.trim().length > 0;
      commitBtn.disabled = !ready;
      commitBtn.textContent = staged > 0 ? `Commit ${staged} line${staged === 1 ? "" : "s"}` : `Commit to ${BRANCH}`;
      commitBtn.title = `Commit to ${BRANCH}`;
      // The diff header counts what is still uncommitted, like the app.
      const live = $$(".ln", demo).filter((l) => !l.classList.contains("is-committed"));
      const a = live.filter((l) => l.classList.contains("ln--add")).length;
      const d = live.filter((l) => l.classList.contains("ln--del")).length;
      adds.textContent = `+${a}`;
      dels.textContent = `\u2212${d}`;
      fileCount.textContent = a + d > 0 ? "2" : "1";
    };

    const say = (text) => {
      toast.textContent = text;
      toast.classList.add("is-on");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove("is-on"), 2600);
    };

    const toggle = (g) => {
      const line = g.closest(".ln");
      if (line.dataset.staged || line.classList.contains("is-committed")) return;
      g.setAttribute("aria-pressed", g.getAttribute("aria-pressed") === "true" ? "false" : "true");
      render();
    };

    const stage = () => {
      const picked = selected();
      picked.forEach((g) => {
        g.closest(".ln").dataset.staged = "true";
        g.setAttribute("aria-label", g.getAttribute("aria-label").replace("Select", "Staged"));
      });
      staged += picked.length;
      render();
      if (picked.length) say(`Staged ${picked.length} line${picked.length === 1 ? "" : "s"}`);
    };

    const commit = () => {
      if (commitBtn.disabled) return;
      const lines = $$(".ln[data-staged]", demo).filter((l) => !l.classList.contains("is-committed"));
      lines.forEach((l) => l.classList.add("is-committed"));
      const n = staged;
      staged = 0;
      commits += 1;
      ahead.textContent = `${commits}`;
      summary.value = "";
      render();
      say(`Committed ${n} line${n === 1 ? "" : "s"} to ${BRANCH}`);
      replay.hidden = false;
      // Collapse committed lines after they fade, as the real diff would.
      setTimeout(() => lines.forEach((l) => (l.hidden = true)), reduceMotion ? 0 : 340);
    };

    // Drag across the gutter to select several lines, like the app.
    let dragValue = null;
    gutters.forEach((g) => {
      g.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        stopAutoplay();
        toggle(g);
        dragValue = g.getAttribute("aria-pressed");
      });
      g.addEventListener("pointerenter", () => {
        if (dragValue !== null && g.getAttribute("aria-pressed") !== dragValue) toggle(g);
      });
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          stopAutoplay();
          toggle(g);
        }
      });
      // Pointer clicks are handled on pointerdown; keep click from toggling twice.
      g.addEventListener("click", (e) => e.preventDefault());
    });
    window.addEventListener("pointerup", () => (dragValue = null));
    replay.addEventListener("click", () => {
      stopAutoplay();
      $$(".ln", demo).forEach((l) => {
        l.hidden = false;
        l.classList.remove("is-committed");
        l.removeAttribute("data-staged");
      });
      gutters.forEach((g) => {
        g.setAttribute("aria-pressed", "false");
        g.setAttribute("aria-label", labels.get(g));
      });
      staged = 0;
      commits = 0;
      ahead.textContent = "0";
      summary.value = "";
      replay.hidden = true;
      render();
      gutters[0].focus();
    });
    stageBtn.addEventListener("click", () => {
      stopAutoplay();
      stage();
    });
    commitBtn.addEventListener("click", () => {
      stopAutoplay();
      commit();
    });
    summary.addEventListener("input", () => {
      stopAutoplay();
      render();
    });
    summary.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) commit();
    });

    // One orchestrated sequence on load. It never loops, and any interaction ends it.
    let playing = !reduceMotion;
    function stopAutoplay() {
      playing = false;
      demo.classList.remove("is-playing");
    }
    demo.addEventListener("keydown", stopAutoplay, { once: true });

    const autoplay = async () => {
      if (!playing) return;
      demo.classList.add("is-playing");
      await wait(1300);
      for (const key of ["b", "c"]) {
        if (!playing) return;
        toggle($(`[data-line="${key}"] .g`, demo));
        await wait(380);
      }
      await wait(350);
      if (!playing) return;
      stage();
      await wait(650);
      const text = "Parse hunk ranges";
      for (const ch of text) {
        if (!playing) return;
        summary.value += ch;
        render();
        await wait(28);
      }
      await wait(450);
      if (!playing) return;
      commitBtn.classList.add("is-pressed");
      commit();
      stopAutoplay();
    };

    render();
    // Start only when the window is actually on screen.
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          autoplay();
        }
      },
      { threshold: 0.4 },
    );
    io.observe(demo);
  }

  /* ------------------------------------------------------------ theme preview */
  const themeSwitch = $("[data-theme-switch]");
  if (themeSwitch) {
    const imgs = $$("[data-theme-img]");
    const sys = window.matchMedia("(prefers-color-scheme: dark)");
    let choice = "light";
    const apply = () => {
      const want = choice === "system" ? (sys.matches ? "dark" : "light") : choice;
      imgs.forEach((img) => img.classList.toggle("is-on", img.dataset.themeImg === want));
    };
    radioGroup(themeSwitch, "[data-theme-value]", (btn) => {
      choice = btn.dataset.themeValue;
      apply();
    });
    sys.addEventListener("change", () => choice === "system" && apply());
  }

  /* ------------------------------------------------------------ downloads */
  const REPO = "ammarqaisar11a55/gitvora";
  // Latest release at build time; replaced by the GitHub API answer when it loads.
  // Bump this together with package.json when releasing.
  const FALLBACK_VERSION = "0.1.0";
  const pkgs = $$("[data-pkg]");
  let arch = "x86_64";
  let version = FALLBACK_VERSION;
  let assets = [];

  const matchers = {
    deb: (a) => (arch === "x86_64" ? /_amd64\.deb$/ : /_arm64\.deb$/).test(a),
    rpm: (a) => new RegExp(`\\.${arch}\\.rpm$`).test(a),
    appimage: (a) => new RegExp(`${arch}\\.AppImage$`).test(a),
    tar: (a) => new RegExp(`linux-${arch}\\.tar\\.gz$`).test(a),
  };
  // Release asset names, as produced by .github/workflows/release.yml.
  const fileNames = {
    deb: (v) => `gitvora_${v}_${arch === "x86_64" ? "amd64" : "arm64"}.deb`,
    rpm: (v) => `gitvora-${v}-1.${arch}.rpm`,
    appimage: (v) => `Gitvora-${v}-${arch}.AppImage`,
    tar: (v) => `gitvora-${v}-linux-${arch}.tar.gz`,
  };
  const commands = {
    deb: (v) => `sudo apt install ./gitvora_${v}_${arch === "x86_64" ? "amd64" : "arm64"}.deb`,
    rpm: (v) => `sudo dnf install ./gitvora-${v}-1.${arch}.rpm`,
    appimage: (v) => `chmod +x Gitvora-${v}-${arch}.AppImage && ./Gitvora-${v}-${arch}.AppImage`,
    tar: (v) => `tar -xzf gitvora-${v}-linux-${arch}.tar.gz`,
  };

  const renderDownloads = () => {
    const v = version;
    const urlFor = (kind) => {
      const asset = assets.find((a) => matchers[kind](a.name));
      return asset ? asset.browser_download_url : `https://github.com/${REPO}/releases/download/v${v}/${fileNames[kind](v)}`;
    };
    pkgs.forEach((li) => {
      const kind = li.dataset.pkg;
      $("[data-cmd]", li).textContent = commands[kind](v);
      $("[data-asset]", li).href = urlFor(kind);
    });
    const label = $("[data-version]");
    if (label) label.textContent = `Version ${v}.`;
    const primary = $("[data-download-primary]");
    if (primary && isDebianLike()) primary.href = urlFor("deb");
  };

  function isDebianLike() {
    return /ubuntu|debian|mint/i.test(navigator.userAgent);
  }

  const archSwitch = $("[data-arch-switch]");
  if (archSwitch) {
    if (/aarch64|arm64/i.test(navigator.userAgent)) {
      arch = "aarch64";
      $$("[data-arch]", archSwitch).forEach((b) => b.setAttribute("aria-checked", String(b.dataset.arch === arch)));
    }
    radioGroup(archSwitch, "[data-arch]", (btn) => {
      arch = btn.dataset.arch;
      renderDownloads();
    });
  }

  if (pkgs.length) {
    renderDownloads();
    fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: "application/vnd.github+json" } })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((rel) => {
        version = String(rel.tag_name || "").replace(/^v/, "") || FALLBACK_VERSION;
        assets = rel.assets || [];
        renderDownloads();
      })
      .catch(() => {
        /* API unavailable (offline or rate-limited): keep the built-in version's links. */
      });
  }

  /* ------------------------------------------------------------ copy buttons */
  $$("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const text = $("[data-cmd]", btn.parentElement).textContent;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = "Copied";
        btn.classList.add("is-done");
      } catch {
        btn.textContent = "Select";
        const range = document.createRange();
        range.selectNodeContents($("[data-cmd]", btn.parentElement));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      }
      setTimeout(() => {
        btn.textContent = "Copy";
        btn.classList.remove("is-done");
      }, 1800);
    });
  });

  /* ------------------------------------------------------------ helpers */
  // Accessible radio group: click and arrow keys move the checked option.
  function radioGroup(group, selector, onChange) {
    const items = $$(selector, group);
    const select = (btn, focus) => {
      items.forEach((b) => {
        const on = b === btn;
        b.setAttribute("aria-checked", String(on));
        b.tabIndex = on ? 0 : -1;
      });
      if (focus) btn.focus();
      onChange(btn);
    };
    items.forEach((b) => (b.tabIndex = b.getAttribute("aria-checked") === "true" ? 0 : -1));
    items.forEach((btn, i) => {
      btn.addEventListener("click", () => select(btn, false));
      btn.addEventListener("keydown", (e) => {
        const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
        if (!dir) return;
        e.preventDefault();
        select(items[(i + dir + items.length) % items.length], true);
      });
    });
  }
})();
