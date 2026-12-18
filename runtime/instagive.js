/* Instagive runtime.
   One page, no framework: the printed mailer view (#mailer) and the story experience (stories, donation page,
   checkout, thank-you), built from window.INSTAGIVE.config. A config-driven port of the Digital Stories prototype
   (blueprint §6–10). In preview mode the builder drives it with postMessage:
     ig:config {config, at, fonts}  rebuild with a new config, then go to `at`; `fonts` is its font stylesheet
     ig:goto {at}             go to a step: {view, set, step: n|"donate"|"checkout"|"thanks", t, freeze, dedicate, intro}
     ig:freeze {t} / ig:play  hold the story clock at t ms, or let it run
     ig:measure {id}          fit check (blueprint §14.5); answers ig:fit {id, layout, issues}
     ig:edit {on}             click to edit: a click on something reports ig:edit-at {path}, its place in the config
   and it reports ig:ready, ig:state {at} and ig:handoff {url}. */
(() => {
  "use strict";
  const BOOT = window.INSTAGIVE || {};
  let mount = document.getElementById("instagive");
  if (!mount){ mount = document.createElement("div"); mount.id = "instagive"; document.body.appendChild(mount); }
  let current = null;
  const EDIT = { on: false }; // builder preview only; outlives a rebuild
  const start = (config, at) => { if (current) current.destroy(); current = boot(config, at); return current; };

  /* Builder preview only: the builder names the font stylesheet for the config it sends, so a change of
     typeface shows without a reload. The fit check waits on it before it measures. */
  let fontsReady = Promise.resolve();
  function useFonts(href){
    if (typeof href !== "string" || href.indexOf("https://fonts.googleapis.com/") !== 0) return;
    const old = [...document.querySelectorAll('link[rel="stylesheet"]')].filter(l => l.href.indexOf("https://fonts.googleapis.com/") === 0);
    if (old.some(l => l.href === href)) return;
    const el = document.createElement("link");
    el.rel = "stylesheet"; el.href = href;
    fontsReady = new Promise(done => {
      el.onload = () => { old.forEach(l => l.remove()); done(); };
      el.onerror = done;
      setTimeout(done, 4000);
    });
    document.head.appendChild(el);
  }

  if (BOOT.preview){
    addEventListener("message", e => {
      const m = e.data;
      if (!m || typeof m.type !== "string" || m.type.indexOf("ig:") !== 0) return;
      if (m.type === "ig:config"){ useFonts(m.fonts); start(m.config, m.at || (current && current.at())); }
      else if (m.type === "ig:edit"){ EDIT.on = !!m.on; if (current) current.command(m); }
      else if (current) current.command(m);
    });
  }
  start(BOOT.config, BOOT.preview ? BOOT.at || null : null);
  if (BOOT.preview && parent !== window) parent.postMessage({ type: "ig:ready" }, "*");

  function boot(C, AT){
    const PREVIEW = !!BOOT.preview;
    const ac = new AbortController();
    const on = (t, ev, fn, o) => t && t.addEventListener(ev, fn, Object.assign({ signal: ac.signal }, o || {}));
    const timers = new Set();
    const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); if (alive) fn(); }, ms); timers.add(t); return t; };
    let alive = true, raf = 0;

    /* ---------- Helpers ---------- */
    const S = C.strings || {};
    const esc = s => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const rich = s => esc(s).replace(/&lt;(\/?)(em|b|strong)&gt;/gi, "<$1$2>").replace(/&lt;br\s*\/?&gt;/gi, "<br>");
    const fill = (s, vals, html) => (html ? rich(s) : esc(s)).replace(/\{(\w+)\}/g, (m, k) => (vals && k in vals) ? vals[k] : m);
    const VER = C.build && C.build.assetVersion;
    const A = p => !p ? "" : /^(https?:|data:|blob:|\/)/.test(p) ? p
      : (BOOT.assetBase || "") + p + (VER && !PREVIEW ? (p.indexOf("?") >= 0 ? "&" : "?") + "v=" + encodeURIComponent(VER) : "");
    const R = f => (BOOT.runtimeBase == null ? "runtime/" : BOOT.runtimeBase) + f;
    const cur = C.donate.currency;
    const nf0 = new Intl.NumberFormat(cur.locale || "en-US", { maximumFractionDigits: 0 });
    const nf2 = new Intl.NumberFormat(cur.locale || "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const money = n => cur.symbol + (n % 1 ? nf2 : nf0).format(n);
    const TOK = { org: esc(C.org.name), campaign: esc(C.campaign.name), appeal: esc(C.campaign.appealCode), code: esc(cur.code), min: esc(money(C.donate.minimum)) };
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rgba = (hex, a) => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ""); const n = m ? parseInt(m[1], 16) : 0; return `rgba(${n >> 16 & 255},${n >> 8 & 255},${n & 255},${a})`; };
    const inches = n => String(Math.round(n * 1000) / 1000);
    function emit(event, detail){
      if (PREVIEW || !C.build.analytics) return;
      const d = Object.assign({ event: "instagive_" + event, appeal: C.campaign.appealCode, campaign: C.campaign.name, storySet: SET + 1 }, detail || {});
      (window.dataLayer = window.dataLayer || []).push(d);
      document.dispatchEvent(new CustomEvent("instagive", { detail: d }));
    }
    const post = (type, data) => { if (PREVIEW && parent !== window) parent.postMessage(Object.assign({ type }, data || {}), "*"); };

    /* ---------- Theme ---------- */
    const col = C.brand.colors, root = document.documentElement.style;
    const vars = {
      "--c-primary": col.primary, "--c-emphasis": col.emphasis, "--c-link": col.link, "--c-tint": col.tint,
      "--c-ink": col.ink, "--c-body": col.body, "--c-gray": col.gray, "--c-line": col.line, "--c-desk": col.desk,
      "--c-on-primary": col.onPrimary || "#FFFFFF", "--c-pulse": rgba(col.primary, .75), "--c-pulse0": rgba(col.primary, 0),
      "--c-hand": C.mailer.scanNoteColor || col.ink,
      "--font": `"${C.brand.fonts.body}",system-ui,-apple-system,"Segoe UI",sans-serif`,
      /* the big headlines: their own face when the campaign sets one, at its weight */
      "--font-head": `"${C.brand.fonts.head || C.brand.fonts.body}","${C.brand.fonts.body}",system-ui,-apple-system,"Segoe UI",sans-serif`,
      "--w-head": String(C.brand.fonts.headWeight || 300),
      "--font-title": `"${C.brand.fonts.mailerTitle}","${C.brand.fonts.body}",system-ui,sans-serif`,
      "--font-hand": `"${C.brand.fonts.handwriting}","Bradley Hand","Segoe Print",cursive`,
    };
    for (const k in vars) root.setProperty(k, vars[k]);
    /* button corners, one choice for the whole page; instagive.css has the radii */
    document.documentElement.setAttribute("data-corners", /^(soft|rounded)$/.test(C.cta.corners) ? C.cta.corners : "sharp");
    /* the client's own font files, when the campaign carries them (shared/fonts.ts writes the same rules) */
    {
      const FORMAT = { woff2: "woff2", woff: "woff", ttf: "truetype", otf: "opentype" };
      const name = String(C.brand.fonts.body || "").replace(/["\\<>{};\n\r]/g, "").trim();
      const css = (C.brand.fonts.files || []).map(f => {
        const format = FORMAT[String(f.path).split(".").pop().toLowerCase()];
        return format ? `@font-face{font-family:"${name}";src:url("${A(f.path)}") format("${format}");font-weight:${/^\d{1,4}( \d{1,4})?$/.test(f.weight) ? f.weight : "400"};font-style:normal;font-display:swap}` : "";
      }).join("");
      let own = document.getElementById("ig-own-faces");
      if (css && !own) { own = document.createElement("style"); own.id = "ig-own-faces"; document.head.appendChild(own); }
      if (own && own.textContent !== css) own.textContent = css;
    }
    document.title = `${C.org.shortName || C.org.name} Stories`;

    /* ---------- Story set (review toggle: ?option=N) ---------- */
    const sets = C.storySets || [];
    const multi = !!(C.build.reviewToggle && sets.length > 1);
    let SET = 0;
    if (AT && typeof AT.set === "number") SET = AT.set;
    else if (multi){ const o = parseInt(new URLSearchParams(location.search).get("option"), 10); if (o >= 1 && o <= sets.length) SET = o - 1; }
    if (!sets[SET]) SET = 0;
    const STORIES = ((sets[SET] && sets[SET].stories) || []).map(s => Object.assign({}, s, {
      dur: s.dur || 15000,
      captions: (s.captions || []).slice().sort((a, b) => a[0] - b[0]),
      placeholder: s.video ? null : (s.placeholder || { visual: "Video to come", audio: "" }),
    }));
    const DONATE_IDX = STORIES.length;
    const hasMailer = !!C.mailer.enabled;
    const INTRO = !PREVIEW || !!(AT && AT.intro);

    /* ---------- State ---------- */
    let idx = 0, elapsed = 0, paused = false, held = false, modal = false, freeze = false, last = performance.now();
    let capIdx = -1, view = "", given = false, wide = false, soundOn = false;
    const freqs = C.donate.frequencies;
    let freq = freqs.once ? "once" : "monthly";
    let amount = C.donate.preselect && C.donate.amounts.indexOf(C.donate.preselect) >= 0 ? C.donate.preselect : 0;
    let dedicate = false, dedType = (C.donate.dedication.types || [])[0] || "", dedName = "";
    const WKEY = "instagive:watched:" + (C.campaign.appealCode || C.campaign.name);
    const canStore = !!C.build.persistWatched && !PREVIEW;
    let saved = [];
    if (canStore){ try { saved = JSON.parse(sessionStorage.getItem(WKEY) || "[]"); } catch (e) { saved = []; } }
    const watched = new Set(saved);
    function markWatched(id){
      if (watched.has(id)) return;
      watched.add(id);
      if (canStore){ try { sessionStorage.setItem(WKEY, JSON.stringify([...watched])); } catch (e) {} }
      emit("story_watched", { story: id });
    }

    /* ---------- Markup ---------- */
    const ICON = {
      prev: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
      next: '<svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg>',
      back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>',
      arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
      x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
      sndOff: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 9.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
      sndOn: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
      pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
      play: '<path d="M7 5l12 7-12 7z"/>',
      shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l8 3v6c0 5-3.4 8.6-8 10-4.6-1.4-8-5-8-10v-6z"/><rect x="8.6" y="11" width="6.8" height="5.4" rx="1"/><path d="M10 11V9.4a2 2 0 0 1 4 0V11"/></svg>',
      heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z"/></svg>',
      image: '<svg viewBox="0 0 48 48"><rect x="5" y="9" width="38" height="30" rx="2"/><circle cx="17" cy="19" r="4"/><path d="M5 34l11-10 8 7 6-5 13 11"/></svg>',
      tick: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
      note: '<svg viewBox="0 0 60 34"><path d="M3 6c14 1 30 6 40 18"/><path d="M34 21l10 4 1-11"/></svg>',
    };
    const MARK = C.brand.mark ? `<img src="${esc(A(C.brand.mark))}" alt="">` : "";
    const links = (list, cls, aria) => list.length
      ? `<nav class="dz-links${cls}" aria-label="${esc(aria)}">${list.map(l => `<a href="${esc(l.url || C.org.siteUrl)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join("")}</nav>` : "";

    function mailerHTML(){
      const m = C.mailer, d = m.desk;
      const GROUP_START = [0, 850, 1500];
      const pieces = m.pieces.map((p, k) => {
        const delay = (p.group < 3 ? GROUP_START[p.group] : 1500 + (p.group - 2) * 650) + (p.order || 0) * 90;
        const spin = (k % 2 ? -1 : 1) * (5 + (k % 3) * 2);
        const cap = `${p.name} · ${inches(p.w)} × ${inches(p.h)} in`;
        const qr = p.qr ? `<a class="qr-hit" href="#stories" style="left:${p.qr.left}%;top:${p.qr.top}%;width:${p.qr.width}%;height:${p.qr.height}%" aria-label="${esc(fill(S.qrHit, { piece: esc(p.name.toLowerCase()) }))}"></a>` : "";
        return `<figure class="piece${p.w < 7 ? " small" : ""}" style="--x:${p.x};--y:${p.y};--w:${p.w};--z:${p.z};--d:${delay}ms;--spin:${spin}deg" tabindex="0" role="button" data-cap="${esc(cap)}" data-zw="${p.zoomWidth || 1100}px" aria-label="${esc(p.name)}. ${esc(S.openFull)}">
          <div class="pc" style="--rot:${p.rot}deg;--rot-m:${p.rotMobile || 0}deg"><img src="${esc(A(p.img))}"${p.pxW ? ` width="${p.pxW}" height="${p.pxH}"` : ""} alt="${esc(p.alt)}" decoding="async">${qr}</div></figure>`;
      }).join("");
      const logo = C.brand.logoColor ? `<img src="${esc(A(C.brand.logoColor))}" alt="${esc(C.org.name)}">` : "";
      const title = (logo || m.title) ? `<h1 class="pkg-title">${logo}${m.title ? `<span>${esc(m.title)}</span>` : ""}</h1>` : "";
      const qr = C.qr && C.qr.file ? `<img class="mailer-qr" src="${esc(A(C.qr.file))}" width="370" height="370" alt="${esc(S.qrAlt)}">` : "";
      const note = m.scanNote && qr ? `<p class="scan-note" aria-hidden="true">${esc(m.scanNote)}${ICON.note}</p>` : "";
      /* The white logo on the primary color; without one, the color logo as supplied, on white */
      const splashLogo = C.brand.logoWhite || C.brand.logoColor;
      const splash = m.splash && splashLogo ? `<div class="splash${C.brand.logoWhite ? "" : " light"}" id="splash" hidden aria-hidden="true"><img src="${esc(A(splashLogo))}" alt=""></div>` : "";
      return `<section class="mailer" id="mailer" hidden aria-label="${esc(S.printedMailer)}">
        <div class="mailer-inner">${title}
          <div class="pkg" style="--dw:${d.width};--dh:${d.height};--ps:${d.pieceScale}"><div class="pkg-stage" id="pkg">${pieces}</div></div>
          <div class="mailer-bar"><div class="mailer-go">${note}${qr}<a class="mailer-cta" href="#stories">${esc(m.openLabel)}${ICON.arrow}</a></div></div>
        </div>${splash}
        <div class="zoom" id="zoom" hidden role="dialog" aria-modal="true" aria-label="${esc(S.pieceViewer)}">
          <div class="zoom-scroll"><img id="zoomImg" alt=""></div><p id="zoomCap"></p>
          <button class="zoom-x" id="zoomX" aria-label="${esc(S.close)}">${ICON.x}</button>
          <button class="zoom-prev" id="zoomPrev" aria-label="${esc(S.prevPiece)}">${ICON.prev}</button>
          <button class="zoom-next" id="zoomNext" aria-label="${esc(S.nextPiece)}">${ICON.next}</button>
        </div></section>`;
    }

    function appHTML(){
      const opts = multi ? `<nav class="optbar" id="optbar" role="radiogroup" aria-label="${esc(S.storyOption)}">${sets.map((s, i) =>
        `<a role="radio" data-opt="${i}" href="?option=${i + 1}#stories" aria-checked="${i === SET}" aria-label="${esc(S.option)} ${i + 1}: ${esc(s.title)}"><small><span class="ow">${esc(S.option)} </span>${i + 1}</small>${esc(s.title)}</a>`).join("")}</nav>` : "";
      const hint = String(S.tapHint || "").split(/\s*·\s*/).filter(Boolean).map(t => `<span>${esc(t)}</span>`).join("<i></i>");
      const cm = C.donate.checkoutMethods;
      const pays = (cm.applePay ? `<button class="pay dark" data-pay="${esc(cm.applePayLabel)}">Pay with ${esc(cm.applePayLabel)}</button>` : "")
        + (cm.card ? `<button class="pay line" data-pay="${esc(cm.cardLabel)}">Pay with ${esc(/^card$/i.test(cm.cardLabel) ? "card" : cm.cardLabel)}</button>` : "");
      return `<main class="app${multi ? " has-opts" : ""}" id="app" aria-label="${esc(C.org.name)} stories" hidden>
        ${opts}<button class="skip" id="skip">Skip to the gift form</button>
        ${hasMailer ? `<a class="desk-link" href="#mailer" aria-label="${esc(S.backToMailer)}" title="${esc(S.backToMailer)}">${ICON.back}</a>` : ""}
        <div class="shell">
          <div class="side" id="side"><div class="side-top"><div class="side-brand">${MARK}<b>${esc(C.org.name)}</b></div><h2 class="side-head">${esc(C.campaign.name)}</h2></div>
            <div class="side-nav" id="sideNav" role="group" aria-label="${esc(S.stepThrough)}"></div><div class="side-rings" id="sideRings"></div>
            <div class="side-card" id="sideCard"><p class="lead"></p><h2></h2><p class="meta"></p></div></div>
          <button class="navbtn" id="prevBtn" aria-label="${esc(S.prev)}">${ICON.prev}</button>
          <div class="stage" id="stage">
            <div id="slides"></div>
            <div class="chrome"><div class="progress" id="progress"></div>
              <div class="hdr"><span class="mark" aria-hidden="true">${MARK}</span><div class="who"><b>${esc(C.org.name)}</b><span id="label"></span></div><div class="sp"></div>
                <button class="iconbtn snd" id="sndBtn" aria-label="${esc(S.soundOn)}"><svg viewBox="0 0 24 24" id="sndIcon">${ICON.sndOff}</svg></button>
                <button class="iconbtn pp" id="ppBtn" aria-label="${esc(S.pause)}"><svg viewBox="0 0 24 24" id="ppIcon">${ICON.pause}</svg></button></div></div>
            <div class="tap" id="tap" aria-hidden="true"></div>
            <div class="hint" id="hint">${hint}</div>
            <div class="ctaWrap" id="ctaWrap"><button class="cta${C.cta.arrow === false ? " plain" : ""}" id="cta"><span class="t"><strong id="ctaTitle">${esc(C.cta.title)}</strong><small id="ctaSub"></small></span>${C.cta.arrow === false ? "" : `<span class="go">${ICON.arrow}</span>`}</button></div>
            <div class="scrim" id="scrim"></div>
            <div class="sheet" id="sheet" role="dialog" aria-modal="true" aria-labelledby="sheetTitle">
              <div class="grab"></div><button class="x" id="sheetClose" aria-label="${esc(S.closeCheckout)}">${ICON.x}</button>
              <h3 id="sheetTitle">${esc(C.checkout.title)}</h3><div class="sum" id="sum"></div>${pays}
              ${C.checkout.fine ? `<p class="fine">${esc(C.checkout.fine)}</p>` : ""}</div>
          </div>
          <button class="navbtn" id="nextBtn" aria-label="${esc(S.next)}">${ICON.next}</button>
          <aside class="panel" id="panel" aria-label="${esc(S.give)}"></aside>
        </div>
        ${links(C.donate.help, " help-bar", "Donation help")}
      </main>`;
    }

    mount.innerHTML = (hasMailer ? mailerHTML() : "") + appHTML();
    const $ = s => mount.querySelector(s);
    const appEl = $("#app"), mailerEl = $("#mailer"), stage = $("#stage"), slidesEl = $("#slides"), progressEl = $("#progress");
    const panel = $("#panel"), side = $("#side"), sideNav = $("#sideNav"), hint = $("#hint"), ctaWrap = $("#ctaWrap");
    const prevBtn = $("#prevBtn"), nextBtn = $("#nextBtn"), sheet = $("#sheet"), scrim = $("#scrim");

    /* ---------- Story slides ---------- */
    function storySlide(s){
      const el = document.createElement("section");
      el.className = "slide story" + (s.video ? " footage" : " ph");
      el.setAttribute("aria-label", s.label || stripTags(s.name));
      const media = s.video
        ? `<video src="${esc(A(s.video))}"${s.poster ? ` poster="${esc(A(s.poster))}"` : ""} muted playsinline preload="metadata"></video>`
        : `<div class="ph-scene" aria-hidden="true">${ICON.image}</div>`;
      const ph = s.placeholder ? `<div class="ph-tag"><b>${esc(S.placeholder)}</b><span>${esc(S.visual)}: <b>${esc(s.placeholder.visual)}</b></span>${s.placeholder.audio ? `<span>${esc(S.audio)}: <b>${esc(s.placeholder.audio)}</b>${s.captions.length ? " " + esc(S.scriptAsCaptions) : ""}</span>` : ""}</div>` : "";
      el.innerHTML = `<div class="scene">${media}</div><div class="shade"></div>${ph}
        <div class="titlecard${s.lead ? " has-lead" : ""}">${s.lead ? `<p class="lead">${esc(s.lead)}</p>` : ""}<h2>${rich(s.name)}</h2>${s.meta ? `<p class="meta">${esc(s.meta)}</p>` : ""}</div>
        <p class="caption" aria-live="polite"></p>`;
      return el;
    }
    const stripTags = s => String(s || "").replace(/<[^>]+>/g, "");
    STORIES.forEach(s => slidesEl.appendChild(storySlide(s)));
    const donateEl = document.createElement("section");
    donateEl.className = "slide donate";
    donateEl.setAttribute("aria-label", S.give || "Give");
    slidesEl.appendChild(donateEl);
    const slideEls = [...slidesEl.children];
    STORIES.concat([null]).forEach((_, i) => {
      const seg = document.createElement("div");
      seg.className = "seg" + (i === DONATE_IDX ? " seg-give" : "");
      seg.innerHTML = "<i></i>";
      progressEl.appendChild(seg);
    });
    const segs = [...progressEl.children].map(s => s.firstChild);
    if (videoCount() === 0) $("#sndBtn").hidden = true;
    function videoCount(){ return STORIES.filter(s => s.video).length; }

    /* ---------- Donation page ---------- */
    function ringsHTML(){
      const lock = appEl.classList.contains("lockup");
      return `<div class="rings"><div class="rings-head"><b>${esc(C.donate.storiesLabel)}</b></div>
        <div class="ring-row">${STORIES.map((s, i) => `<button class="ring${watched.has(s.id) ? " seen" : ""}${s.poster ? " photo" : ""}${(wide || lock) && i === idx ? " now" : ""}" data-story="${i}" style="--thumb:${s.poster ? `url(&quot;${esc(A(s.poster))}&quot;) center 30%/cover` : "none"}" aria-label="${esc(fill(S.watchStory, { story: esc(s.label || s.ring) }))}">
          ${watched.has(s.id) ? "" : `<span class="new">${esc(S.newTag)}</span>`}<span class="r"><span></span></span>${esc(s.ring || stripTags(s.name))}</button>`).join("")}</div></div>`;
    }
    const giveLabel = () => amount
      ? fill(S.donateAmount, { amount: esc(money(amount)) }) + (freq === "monthly" ? " " + esc(S.monthly) : "")
      : esc(S.donate);
    function renderDonate(){
      if (given) return;
      const d = C.donate, m = C.campaign.match;
      const both = freqs.once && freqs.monthly;
      const ex = [d.express.googlePay && `<button type="button" class="xpay gpay" data-xpay="Google Pay" aria-label="${esc(fill(S.expressAria, { method: "Google Pay" }))}"><img src="${esc(R("gpay.png"))}" width="317" height="125" alt=""></button>`,
        d.express.paypal && `<button type="button" class="xpay paypal" data-xpay="PayPal" aria-label="${esc(fill(S.expressAria, { method: "PayPal" }))}"><img src="${esc(R("paypal.png"))}" width="371" height="100" alt=""></button>`].filter(Boolean);
      const pct = m.enabled && m.goal > 0 ? Math.max(0, Math.min(100, m.raised / m.goal * 100)) : 0;
      donateEl.innerHTML = `<div class="dz" id="ig-give">
        ${C.brand.logoColor || d.badges ? `<div class="dz-top">${C.brand.logoColor ? `<img class="dz-logo" src="${esc(A(C.brand.logoColor))}" alt="${esc(C.org.name)}">` : "<span></span>"}${d.badges ? `<img class="badges" src="${esc(A(d.badges))}" alt="${esc(d.badgesAlt)}">` : ""}</div>` : ""}
        <div class="dz-head"><p class="kicker">${esc(C.campaign.name)}</p><h1>${rich(C.campaign.headline)}</h1></div>
        ${C.campaign.body ? `<p class="lede">${esc(C.campaign.body)}</p>` : ""}
        ${m.enabled ? `<div class="match"><p><b>${esc(m.text)}</b>${m.goal > 0 ? ` · ${esc(money(m.raised))} of ${esc(money(m.goal))}` : ""}</p>${m.goal > 0 ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ""}</div>` : ""}
        ${STORIES.length ? ringsHTML() : ""}
        <form class="kform" id="giveForm" novalidate>
          <h2 class="w-title">${ICON.shield}${esc(d.widgetTitle)}</h2>
          ${both ? `<div class="freq" role="radiogroup" aria-label="${esc(S.howOften)}">
            <button type="button" role="radio" data-freq="once" aria-checked="${freq === "once"}">${esc(freqs.onceLabel)}</button>
            <button type="button" role="radio" data-freq="monthly" aria-checked="${freq === "monthly"}">${ICON.heart}${esc(freqs.monthlyLabel)}</button></div>` : ""}
          <div class="amts${d.amounts.length === 6 ? " six" : ""}" role="group" aria-label="${esc(S.giftAmount)}">
            ${d.amounts.map(a => `<button type="button" class="amt" data-amt="${a}" aria-pressed="${amount === a}">${esc(money(a))}</button>`).join("")}</div>
          <label class="amt-in"><span class="cur">${esc(cur.symbol)}</span><input id="otherAmt" inputmode="decimal" autocomplete="off" placeholder="${esc(S.otherAmount)}" value="${amount || ""}" aria-label="${esc(fill(S.amountAria, { code: esc(cur.code) }))}"><span class="code">${esc(cur.code)}</span></label>
          ${d.dedication.enabled ? `<div class="ded-row${dedicate ? " on" : ""}" id="dedRow">
            <label class="ded-check"><input type="checkbox" id="dedicate"${dedicate ? " checked" : ""}><span class="cb" aria-hidden="true"></span><span class="ded-txt">${esc(S.dedicate)}</span></label>
            <div class="ded" id="ded"${dedicate ? "" : " hidden"}>
              <select id="dedType" aria-label="${esc(S.dedTypeAria)}">${d.dedication.types.map(o => `<option${o === dedType ? " selected" : ""}>${esc(o)}</option>`).join("")}</select>
              <input id="dedName" autocomplete="off" placeholder="${esc(S.theirName)}" value="${esc(dedName)}" aria-label="${esc(S.dedNameAria)}"></div></div>` : ""}
          <p class="err" id="err" hidden></p>
          ${ex.length ? `<div class="express${ex.length === 1 ? " one" : ""}">${ex.join("")}</div>` : ""}
          <button type="submit" class="give" id="giveBtn">${giveLabel()}</button>
          ${d.cardMarks ? `<img class="cards" src="${esc(A(d.cardMarks))}" alt="${esc(d.cardMarksAlt)}">` : ""}
        </form>
        ${links(d.links, "", C.org.name)}
        ${links(d.help, " dz-help", "Donation help")}
      </div>`;
    }
    function refreshAmountUI(fillInput){
      donateEl.querySelectorAll("[data-amt]").forEach(b => b.setAttribute("aria-pressed", String(Number(b.dataset.amt) === amount)));
      const inp = donateEl.querySelector("#otherAmt");
      if (fillInput && inp) inp.value = amount || "";
      const gb = donateEl.querySelector("#giveBtn"); if (gb) gb.innerHTML = giveLabel();
      const er = donateEl.querySelector("#err"); if (er) er.hidden = true;
    }
    function amountOK(){
      if (amount >= C.donate.minimum) return true;
      const er = donateEl.querySelector("#err");
      if (er){ er.textContent = fill(S.amountError, { min: money(C.donate.minimum) }); er.hidden = false; }
      donateEl.querySelector("#otherAmt")?.focus({ preventScroll: true });
      return false;
    }
    on(donateEl, "click", e => {
      const t = e.target.closest("button");
      if (!t) return;
      if (t.dataset.story) return goTo(Number(t.dataset.story));
      if (t.dataset.amt){ amount = Number(t.dataset.amt); refreshAmountUI(true); emit("amount_select", { amount }); return; }
      if (t.dataset.freq){
        freq = t.dataset.freq;
        donateEl.querySelectorAll("[data-freq]").forEach(b => b.setAttribute("aria-checked", String(b === t)));
        refreshAmountUI(false); return;
      }
      if (t.dataset.xpay){ if (amountOK()) (C.payment.mode === "redirect" ? handoff(t.dataset.xpay) : showThanks(t.dataset.xpay)); return; }
      if (t.dataset.again !== undefined){ given = false; goTo(0); renderDonate(); }
    });
    on(donateEl, "change", e => {
      if (e.target.id === "dedicate"){
        dedicate = e.target.checked;
        donateEl.querySelector("#ded").hidden = !dedicate;
        donateEl.querySelector("#dedRow").classList.toggle("on", dedicate);
        if (dedicate) donateEl.querySelector("#dedName").focus({ preventScroll: true });
      }
      if (e.target.id === "dedType") dedType = e.target.value;
    });
    on(donateEl, "input", e => {
      if (e.target.id === "dedName"){ dedName = e.target.value; return; }
      if (e.target.id !== "otherAmt") return;
      const v = parseFloat(e.target.value.replace(/[^0-9.]/g, ""));
      amount = isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0;
      refreshAmountUI(false);
    });
    on(donateEl, "submit", e => {
      e.preventDefault();
      if (!amountOK()) return;
      if (C.payment.mode === "redirect") return handoff("Donate");
      openSheet();
    });

    /* ---------- Checkout, hand-off and thank-you ---------- */
    const appealTip = id => `<span class="tipanchor"><button type="button" class="tip" aria-label="${esc(S.appealWhat)}" aria-expanded="false" aria-describedby="${id}">i</button><span class="tip-bubble" role="tooltip" id="${id}">${esc(C.campaign.appealTooltip)}</span></span>`;
    on(document, "click", e => {
      const t = e.target.closest && e.target.closest(".tip");
      mount.querySelectorAll(".tipanchor.open").forEach(w => { if (!t || w !== t.parentElement){ w.classList.remove("open"); w.querySelector(".tip").setAttribute("aria-expanded", "false"); } });
      if (t){ const open = t.parentElement.classList.toggle("open"); t.setAttribute("aria-expanded", String(open)); }
    });
    function openSheet(){
      const ded = dedicate && dedName.trim() ? `<span>${esc(dedType)}</span><b>${esc(dedName.trim())}</b>` : "";
      const appeal = C.campaign.appealCode ? `<span class="tipwrap">${esc(S.appealLabel)} ${appealTip("tip-sum")}</span><b>${esc(C.campaign.appealCode)}</b>` : "";
      $("#sum").innerHTML = `<span>${fill(C.checkout.lineItem, TOK)}</span><b>${esc(money(amount))}${freq === "monthly" ? esc(S.perMonth) : ""}</b>${ded}${appeal}`;
      sheet.classList.add("open"); scrim.classList.add("open");
      if (framedMQ.matches){ modal = true; syncPause(); }
      sheet.querySelector(".pay")?.focus({ preventScroll: true });
      emit("checkout_open", { amount, frequency: freq });
      postState();
    }
    function closeSheet(refocus){
      if (!sheet.classList.contains("open")) return;
      sheet.classList.remove("open"); scrim.classList.remove("open");
      if (modal){ modal = false; syncPause(); }
      if (refocus !== false) donateEl.querySelector("#giveBtn")?.focus({ preventScroll: true });
      postState();
    }
    on(scrim, "click", () => closeSheet());
    on($("#sheetClose"), "click", () => closeSheet());
    sheet.querySelectorAll("[data-pay]").forEach(b => on(b, "click", () => { closeSheet(false); showThanks(b.dataset.pay); }));
    function handoff(method){
      const vals = { amount: String(amount), frequency: freq, appeal: C.campaign.appealCode, campaign: C.campaign.name, currency: cur.code, method,
        dedicationType: dedicate ? dedType : "", dedicationName: dedicate ? dedName.trim() : "", org: C.org.name };
      const url = String(C.payment.url || "").replace(/\{(\w+)\}/g, (m, k) => k in vals ? encodeURIComponent(vals[k]) : m);
      emit("handoff", { url, method, amount, frequency: freq });
      if (PREVIEW){ post("ig:handoff", { url }); return; }
      if (C.payment.newTab) window.open(url, "_blank", "noopener"); else location.assign(url);
    }
    function showThanks(method){
      given = true;
      donateEl.scrollTop = 0;
      const amt = money(amount) + (freq === "monthly" ? " " + S.monthly : "");
      const vals = Object.assign({}, TOK, { amount: `<b>${esc(amt)}</b>`, method: esc(method) });
      const so = (C.thanks.signoff || []).filter(l => String(l).trim());
      donateEl.innerHTML = `<div class="thanks" id="ig-give">
        <div class="tick">${ICON.tick}</div>
        <h1>${rich(C.thanks.title)}</h1>
        <p>${fill(C.thanks.body, vals, true)}</p>
        <dl class="receipt"><dt>${esc(S.receiptGift)}</dt><dd>${esc(money(amount))}${freq === "monthly" ? esc(S.perMonthLong) : ""}</dd><dt>${esc(S.receiptMethod)}</dt><dd>${esc(method)}</dd>${C.campaign.appealCode ? `<dt><span class="tipwrap">${esc(S.receiptAppeal)} ${appealTip("tip-receipt")}</span></dt><dd>${esc(C.campaign.appealCode)}</dd>` : ""}</dl>
        ${so.length ? `<p class="sig-line">${so.map((l, i) => i === 1 ? `<b>${fill(l, TOK)}</b>` : fill(l, TOK)).join("<br>")}</p>` : ""}
        ${C.thanks.receiptNote ? `<p>${esc(C.thanks.receiptNote)}</p>` : ""}
        <button class="ghost" data-again>${esc(C.thanks.again)}</button></div>`;
      emit("payment", { method, amount, frequency: freq, dedication: dedicate ? dedType : "" });
      postState();
    }

    /* ---------- Layout: the donation page is the last slide on phones and tablets, the column beside the frame when wide ---------- */
    const framedMQ = matchMedia("(min-width:600px) and (min-height:560px)");
    const lockMQ = matchMedia("(min-width:760px) and (min-height:560px)");
    const wideMQ = matchMedia("(min-width:1080px) and (min-height:560px), (min-width:1000px) and (min-height:760px)");
    const lastIdx = () => wide ? Math.max(0, STORIES.length - 1) : DONATE_IDX;
    function layout(){
      wide = wideMQ.matches && STORIES.length > 0;
      appEl.classList.toggle("wide", wide);
      if (wide) panel.append(donateEl); else slidesEl.append(donateEl);
      if (framedMQ.matches) appEl.append(scrim, sheet); else stage.append(scrim, sheet);
      const lock = lockMQ.matches && !wide;
      appEl.classList.toggle("lockup", lock);
      if (lock) side.append(ctaWrap); else hint.after(ctaWrap);
      if (lock) sideNav.append(prevBtn, nextBtn); else { stage.before(prevBtn); stage.after(nextBtn); }
      donateEl.classList.remove("active", "before");
      renderDonate();
    }
    function refreshRings(){
      const r = donateEl.querySelector(".rings");
      if (r) r.outerHTML = ringsHTML();
    }

    /* ---------- Sound: stories start muted; a tap turns it on and unlocks the other videos ---------- */
    function playVideo(v){
      v.muted = !soundOn;
      const p = v.play();
      if (p) p.catch(err => { if (!v.muted && err.name === "NotAllowedError"){ setSound(false); v.play().catch(() => {}); } });
    }
    function setSound(on_){
      soundOn = on_;
      slideEls.forEach((el, i) => {
        const v = el.querySelector("video"); if (!v) return;
        v.muted = !on_;
        if (on_ && i !== idx){ v.play().catch(() => {}); v.pause(); }
      });
      $("#sndBtn").setAttribute("aria-label", on_ ? S.mute : S.soundOn);
      $("#sndIcon").innerHTML = on_ ? ICON.sndOn : ICON.sndOff;
    }

    /* ---------- Navigation ---------- */
    const stopped = () => paused || held || modal || freeze;
    function goTo(n){
      n = Math.max(0, Math.min(lastIdx(), n));
      const was = STORIES[idx];
      if (was && elapsed > was.dur * .6) markWatched(was.id);
      slideEls[idx]?.querySelector("video")?.pause();
      idx = n; elapsed = 0; capIdx = -1;
      slideEls.forEach((el, i) => {
        el.classList.toggle("active", i === idx);
        el.classList.toggle("before", i < idx);
      });
      const s = STORIES[idx];
      if (s){
        const el = slideEls[idx];
        const v = el.querySelector("video");
        if (v){ v.preload = "auto"; try { v.currentTime = 0; } catch (e) {} if (!stopped()) playVideo(v); }
        slideEls[idx + 1]?.querySelector("video")?.setAttribute("preload", "auto");
        el.querySelector(".caption").innerHTML = "";
        $("#label").textContent = s.label;
        const sc = $("#sideCard");
        sc.classList.toggle("has-lead", !!s.lead);
        sc.querySelector(".lead").textContent = s.lead || "";
        sc.querySelector("h2").innerHTML = rich(s.name);
        sc.querySelector(".meta").textContent = s.meta || "";
        sc.classList.remove("in"); void sc.offsetWidth; sc.classList.add("in");
        $("#sideRings").innerHTML = ringsHTML();
        $("#ctaSub").textContent = s.cta || C.cta.subtitle;
        if (wide) refreshRings();
        emit("story_start", { story: s.id, index: idx + 1 });
      } else {
        $("#label").textContent = C.campaign.name;
        renderDonate();
        donateEl.scrollTop = 0;
        closeSheet(false);
      }
      stage.classList.toggle("on-donate", !s);
      side.classList.toggle("off", !s);
      prevBtn.disabled = idx === 0;
      nextBtn.disabled = idx === lastIdx() && !wide;
      if (freeze && s) seek(freezeT);
      updateProgress(); updateCaptions();
      postState();
    }
    /* On wide screens the donation page is the column beside the frame, so "next" on the last story pulses Donate */
    const next = () => (wide && idx === lastIdx()) ? goDonate() : goTo(idx + 1);
    const prev = () => (elapsed > 2500 && STORIES[idx]) ? goTo(idx) : goTo(idx - 1);
    function setPaused(p){
      paused = p;
      syncPause();
      $("#ppBtn").setAttribute("aria-label", p ? S.play : S.pause);
      $("#ppIcon").innerHTML = p ? ICON.play : ICON.pause;
    }
    function syncPause(){
      const v = slideEls[idx]?.querySelector("video");
      if (v) stopped() ? v.pause() : playVideo(v);
    }
    function updateProgress(){
      segs.forEach((f, i) => {
        let w = i < idx ? 1 : 0;
        if (i === idx) w = STORIES[idx] ? Math.min(1, elapsed / STORIES[idx].dur) : 1;
        f.style.width = (w * 100) + "%";
      });
    }
    function updateCaptions(){
      const s = STORIES[idx]; if (!s) return;
      const el = slideEls[idx];
      const titleUntil = s.captions.length ? s.captions[0][0] + 200 : (s.lead || stripTags(s.name).length > 32 ? 5200 : 4200);
      el.querySelector(".titlecard").classList.toggle("show", elapsed < titleUntil);
      let k = -1;
      s.captions.forEach(([t], i) => { if (elapsed >= t) k = i; });
      if (k !== capIdx){
        capIdx = k;
        const cap = el.querySelector(".caption");
        cap.classList.remove("swap"); void cap.offsetWidth;
        cap.innerHTML = k >= 0 ? `<span>${esc(s.captions[k][1])}</span>` : "";
        cap.classList.add("swap");
      }
    }
    let freezeT = 1200;
    function seek(t){
      freezeT = t; elapsed = t;
      const v = slideEls[idx]?.querySelector("video");
      if (v){ v.pause(); const go = () => { try { v.currentTime = t / 1000; } catch (e) {} }; v.readyState ? go() : on(v, "loadedmetadata", go, { once: true }); }
      updateProgress(); updateCaptions();
    }
    function tick(now){
      if (!alive) return;
      const dt = Math.min(100, now - last); last = now;
      const s = STORIES[idx];
      if (view === "stories" && s && !stopped() && !document.hidden){
        const v = slideEls[idx].querySelector("video");
        if (v && isFinite(v.duration) && v.duration > 0){
          s.dur = v.duration * 1000;
          if (v.ended) elapsed = s.dur;
          else if (!v.paused) elapsed = v.currentTime * 1000;
          else { elapsed += dt; if (now - (v._retry || 0) > 1000){ v._retry = now; playVideo(v); } }
        } else elapsed += dt;
        if (elapsed >= s.dur){ markWatched(s.id); (wide && idx === lastIdx()) ? goTo(0) : next(); }
        updateProgress(); updateCaptions();
      }
      raf = requestAnimationFrame(tick);
    }

    /* ---------- Input ---------- */
    const tap = $("#tap");
    let px = 0, py = 0, holdTimer = 0;
    on(tap, "pointerdown", e => {
      tap.setPointerCapture(e.pointerId);
      px = e.clientX; py = e.clientY;
      holdTimer = later(() => { held = true; syncPause(); }, 220);
    });
    on(tap, "pointerup", e => {
      clearTimeout(holdTimer);
      const dx = e.clientX - px, dy = e.clientY - py;
      const wasHeld = held; held = false; syncPause();
      hideHint();
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) return dx < 0 ? next() : prev();
      if (dy < -70 && Math.abs(dy) > Math.abs(dx)) return goDonate();
      if (wasHeld) return;
      const x = (e.clientX - stage.getBoundingClientRect().left) / stage.clientWidth;
      if (x < .3) prev(); else if (x < .7) setSound(!soundOn); else next();
    });
    on(tap, "pointercancel", () => { clearTimeout(holdTimer); held = false; syncPause(); });
    function goDonate(){
      const s = STORIES[idx];
      if (s && elapsed > s.dur * .4) markWatched(s.id);
      emit("give_tap", { story: s ? s.id : "" });
      if (!wide) return goTo(DONATE_IDX);
      if (!given){
        renderDonate();
        const f = donateEl.querySelector(".kform");
        if (f) donateEl.scrollTo({ top: Math.max(0, f.offsetTop - 40), behavior: reduce ? "auto" : "smooth" });
        panel.scrollTop = 0;
      }
      const gb = donateEl.querySelector("#giveBtn");
      if (gb){ gb.classList.remove("pulse"); void gb.offsetWidth; gb.classList.add("pulse"); }
    }
    on($("#cta"), "click", goDonate);
    on($("#skip"), "click", () => { goDonate(); later(() => donateEl.querySelector("#otherAmt, .amt, .ghost")?.focus(), 60); });
    /* The stage clips its slides and must never scroll (a Give tap once scrolled it ~300px and dragged the hidden sheet into view) */
    on(stage, "scroll", () => { if (stage.scrollTop || stage.scrollLeft){ stage.scrollTop = 0; stage.scrollLeft = 0; } });
    on($("#ppBtn"), "click", () => setPaused(!paused));
    on($("#sndBtn"), "click", () => setSound(!soundOn));
    on(prevBtn, "click", prev);
    on(nextBtn, "click", next);
    on(document, "keydown", e => {
      if (view !== "stories" || e.target.closest("input,select,textarea")) return;
      if (sheet.classList.contains("open")){ if (e.key === "Escape") closeSheet(); return; }
      if (e.key === "ArrowRight"){ e.preventDefault(); next(); }
      else if (e.key === "ArrowLeft"){ e.preventDefault(); prev(); }
      else if (e.key === " " && STORIES[idx] && !e.target.closest("button,a")){ e.preventDefault(); setPaused(!paused); }
      else if (e.key === "m" || e.key === "M") setSound(!soundOn);
      else if (e.key === "Escape") closeSheet();
    });
    function hideHint(){ hint.classList.add("gone"); }
    $("#sideRings") && on($("#sideRings"), "click", e => {
      const t = e.target.closest("button[data-story]");
      if (t) goTo(Number(t.dataset.story));
    });

    /* ---------- Mailer: splash, lay-down, full-size viewer ---------- */
    const pieces = mailerEl ? [...mailerEl.querySelectorAll("#pkg .piece")] : [];
    const splash = mailerEl && $("#splash");
    let splashShown = !INTRO;
    function playMailerIntro(){
      if (!mailerEl) return;
      mailerEl.classList.remove("lay");
      if (reduce || !INTRO) return;
      if (splashShown || !splash){ void mailerEl.offsetWidth; mailerEl.classList.add("lay"); splashShown = true; return; }
      splashShown = true;
      splash.hidden = false; splash.classList.remove("out");
      const loaded = Promise.all(pieces.map(p => p.querySelector("img").decode().catch(() => {})));
      const atLeast = new Promise(r => later(r, 1000)), atMost = new Promise(r => later(r, 4000));
      Promise.race([Promise.all([loaded, atLeast]), atMost]).then(() => {
        if (!alive) return;
        if (mailerEl.hidden){ splash.hidden = true; return; }
        splash.classList.add("out");
        mailerEl.classList.add("lay");
        on(splash, "animationend", () => { splash.hidden = true; }, { once: true });
      });
    }
    const zoom = mailerEl && $("#zoom"), zbox = zoom && zoom.querySelector(".zoom-scroll");
    let zi = -1;
    function zoomFrom(p){
      const to = zbox.getBoundingClientRect(), from = p.getBoundingClientRect();
      const s = from.width / to.width;
      const dx = (from.left + from.width / 2) - (to.left + to.width / 2);
      const dy = from.top - to.top - to.height * (1 - s) / 2;
      const rot = getComputedStyle(p.querySelector(".pc")).getPropertyValue("--rot").trim() || "0deg";
      return `translate(${dx}px,${dy}px) rotate(${rot}) scale(${s})`;
    }
    async function openZoom(i){
      if (!pieces.length) return;
      const wasOpen = !zoom.hidden;
      zi = (i + pieces.length) % pieces.length;
      const p = pieces[zi];
      pieces.forEach(q => q.classList.toggle("lifted", q === p));
      const img = p.querySelector("img");
      $("#zoomImg").src = img.src; $("#zoomImg").alt = img.alt;
      zoom.style.setProperty("--zw", p.dataset.zw || "1100px");
      $("#zoomCap").textContent = p.dataset.cap;
      zbox.scrollTop = 0;
      if (wasOpen){ $("#zoomImg").animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220 }); return; }
      zoom.hidden = false;
      $("#zoomX").focus({ preventScroll: true });
      if (reduce){ zoom.classList.add("on"); return; }
      await $("#zoomImg").decode().catch(() => {});
      if (!alive) return;
      zbox.style.transition = "none";
      zbox.style.transform = zoomFrom(p);
      void zbox.offsetWidth;
      zbox.style.transition = "";
      zbox.style.transform = "";
      zoom.classList.add("on");
    }
    function closeZoom(){
      if (!zoom || zoom.hidden) return;
      const p = pieces[zi];
      const done = () => {
        if (zoom.hidden) return;
        zoom.hidden = true; zbox.style.transform = "";
        pieces.forEach(q => q.classList.remove("lifted"));
        p?.focus({ preventScroll: true });
      };
      zoom.classList.remove("on");
      if (reduce || mailerEl.hidden || !p){ done(); return; }
      zbox.style.transform = zoomFrom(p);
      on(zbox, "transitionend", done, { once: true });
      later(done, 700);
    }
    if (mailerEl){
      pieces.forEach((p, i) => {
        on(p, "click", e => { if (!e.target.closest(".qr-hit")) openZoom(i); else emit("qr_hotspot", { piece: i }); });
        on(p, "keydown", e => { if (e.key === "Enter" || e.key === " "){ e.preventDefault(); openZoom(i); } });
      });
      on($("#zoomX"), "click", closeZoom);
      on($("#zoomPrev"), "click", () => openZoom(zi - 1));
      on($("#zoomNext"), "click", () => openZoom(zi + 1));
      on(zoom, "click", e => { if (e.target === zoom) closeZoom(); });
      on(document, "keydown", e => {
        if (zoom.hidden) return;
        if (e.key === "Escape") closeZoom();
        else if (e.key === "ArrowLeft") openZoom(zi - 1);
        else if (e.key === "ArrowRight") openZoom(zi + 1);
      });
    }

    /* ---------- Views ---------- */
    function setView(v){
      if (v === "mailer" && !mailerEl) v = "stories";
      const changed = v !== view; view = v;
      if (mailerEl) mailerEl.hidden = v !== "mailer";
      appEl.hidden = v !== "stories";
      if (v !== "mailer") closeZoom();
      if (v === "mailer" && changed) playMailerIntro();
      if (v === "stories" && changed){ given = false; hint.classList.remove("gone"); later(hideHint, 3600); goTo(0); }
      if (v === "mailer"){ slideEls[idx]?.querySelector("video")?.pause(); }
      last = performance.now();
      if (changed) emit(v === "mailer" ? "mailer_view" : "stories_view");
      postState();
    }
    const route = () => setView(location.hash === "#mailer" ? "mailer" : "stories");
    on(window, "hashchange", route);
    on(appEl, "click", e => {
      const a = e.target.closest(".optbar a");
      if (!a || !PREVIEW) return;
      e.preventDefault();
      post("ig:set", { set: Number(a.dataset.opt) });
    });
    layout();
    on(framedMQ, "change", () => { closeSheet(false); layout(); });
    on(lockMQ, "change", () => { layout(); if (STORIES[idx]) $("#sideRings").innerHTML = ringsHTML(); });
    on(wideMQ, "change", () => {
      layout();
      if (wide && idx === DONATE_IDX) goTo(0);
      else { stage.classList.toggle("on-donate", idx === DONATE_IDX); nextBtn.disabled = idx === lastIdx() && !wide; }
    });

    function atNow(){
      return { view: view || "stories", set: SET, step: given ? "thanks" : sheet.classList.contains("open") ? "checkout" : idx >= DONATE_IDX ? "donate" : idx, freeze, t: freeze ? freezeT : undefined };
    }
    function postState(){ if (view) post("ig:state", { at: atNow() }); }
    const sampleAmount = () => C.donate.amounts[Math.min(3, C.donate.amounts.length - 1)] || 50;
    function applyAt(at){
      if (!at){ route(); return; }
      if (typeof at.set === "number" && at.set !== SET && sets[at.set]){ later(() => start(C, at), 0); return; }
      freeze = !!at.freeze;
      if (typeof at.t === "number") freezeT = at.t;
      if (at.dedicate != null) dedicate = !!at.dedicate;
      if (at.view === "mailer"){ setView("mailer"); return; }
      setView("stories");
      const st = at.step;
      if (st === "donate" || st === "checkout" || st === "thanks"){
        if (st !== "checkout" && sheet.classList.contains("open")) closeSheet(false);
        if (st === "donate") amount = C.donate.preselect || 0;
        given = false;
        goTo(wide ? 0 : DONATE_IDX);
        if (st !== "donate" && !amount){ amount = sampleAmount(); }
        renderDonate();
        if (st === "checkout") openSheet();
        if (st === "thanks") showThanks(C.donate.checkoutMethods.card ? C.donate.checkoutMethods.cardLabel : C.donate.checkoutMethods.applePayLabel);
      } else {
        if (sheet.classList.contains("open")) closeSheet(false);
        given = false;
        goTo(Math.max(0, Math.min(Number(st) || 0, STORIES.length - 1)));
        if (wide) renderDonate();
      }
    }

    /* ---------- Fit check (blueprint §14.5): measured after fonts load ---------- */
    async function measure(){
      await fontsReady;
      /* ask for the faces by name: a stylesheet that has only just arrived hasn't started loading them */
      const faces = [300, 400, 700].map(w => document.fonts.load(`${w} 16px "${C.brand.fonts.body}"`).catch(() => {}));
      faces.push(document.fonts.load(`${C.brand.fonts.headWeight || 300} 16px "${C.brand.fonts.head || C.brand.fonts.body}"`).catch(() => {}));
      await Promise.race([Promise.all(faces), new Promise(r => setTimeout(r, 3000))]);
      await document.fonts.ready;
      const issues = [];
      const add = (level, code, msg) => { if (!issues.some(i => i.msg === msg)) issues.push({ level, code, msg }); };
      const layoutName = wide ? "wide" : appEl.classList.contains("lockup") ? "lockup" : framedMQ.matches ? "framed" : "phone";
      const keep = { idx, given, dedicate, freeze, freezeT, view };
      if (view !== "stories") setView("stories");
      given = false; freeze = true;
      const sideCard = $("#sideCard"), ctaSub = $("#ctaSub"), label = $("#label");
      const ctaStrong = $("#ctaTitle");
      const lh = el => parseFloat(getComputedStyle(el).lineHeight) || 20;
      for (let i = 0; i < STORIES.length; i++){
        goTo(i); seek(1200);
        await new Promise(r => requestAnimationFrame(() => r()));
        const s = STORIES[i], n = `Story ${i + 1}`;
        if (label.scrollWidth > label.clientWidth + 1 && layoutName !== "lockup") add("warn", "label-cut", `${n}: the header label is cut off.`);
        if (ctaStrong.offsetHeight > lh(ctaStrong) * 1.5) add("error", "cta-wraps", `The Give label wraps to two lines.`);
        if (layoutName === "lockup"){
          if (side.scrollHeight > side.clientHeight + 1) add("error", "side-overflow", `${n}: the story column is ${side.scrollHeight - side.clientHeight}px taller than the frame.`);
          const top = side.querySelector(".side-top").getBoundingClientRect().top, frameTop = stage.getBoundingClientRect().top;
          if (top < frameTop - 1) add("error", "side-top", `${n}: the column's head rises above the frame.`);
        } else {
          const tc = slideEls[i].querySelector(".titlecard");
          const chromeH = $(".chrome").offsetHeight;
          if (tc.offsetTop < chromeH + 8) add("error", "title-overlap", `${n}: the title card runs into the story header.`);
          if (!wide){
            const ctaTop = ctaWrap.offsetTop;
            if (ctaTop < tc.offsetTop + tc.offsetHeight + 4) add("error", "cta-overlap", `${n}: the Give button overlaps the title card (${s.cta ? "this story's" : "the"} sub-line is too long).`);
          }
        }
      }
      if (wide){
        for (const d of [false, true]){
          if (d && !C.donate.dedication.enabled) continue;
          dedicate = d; renderDonate();
          await new Promise(r => requestAnimationFrame(() => r()));
          const over = donateEl.scrollHeight - donateEl.clientHeight;
          if (over > 1) add("error", "panel-overflow", `The gift column is ${over}px taller than the frame${d ? " with Dedicate open" : ""}.`);
        }
      }
      if (!wide && !framedMQ.matches && STORIES.length){
        const r = donateEl.querySelector(".ring-row");
        if (r && r.scrollWidth > r.clientWidth + 1) add("warn", "rings", "The story circles are wider than the phone screen.");
      }
      dedicate = keep.dedicate; freeze = keep.freeze; freezeT = keep.freezeT;
      if (keep.view === "mailer") setView("mailer");
      else { given = keep.given; goTo(Math.min(keep.idx, lastIdx())); renderDonate(); if (keep.freeze) seek(keep.freezeT); }
      return { layout: layoutName, issues };
    }

    /* ---------- Click to edit (builder preview only) ----------
       Each entry is something on the page and where it lives in the config. The smallest one under the pointer
       wins, found by its box and not by who takes the click, since titles and captions sit under the tap layer. */
    let unhover = () => {};
    if (PREVIEW){
      const story = el => { const sl = el.closest(".slide"), i = sl ? slideEls.indexOf(sl) : idx; return `storySets.${SET}.stories.${Math.max(0, Math.min(i, STORIES.length - 1))}`; };
      const now = () => `storySets.${SET}.stories.${Math.min(idx, Math.max(0, STORIES.length - 1))}`;
      const EDITS = [
        [".pkg-title img", () => "brand.logoColor"], [".pkg-title span", () => "mailer.title"],
        [".piece", el => `mailer.pieces.${pieces.indexOf(el)}.name`],
        [".mailer-qr", () => "qr.file"], [".scan-note", () => "mailer.scanNote"], [".mailer-cta", () => "mailer.openLabel"],
        [".slide.story", el => story(el) + ".video"], [".slide.story .titlecard", el => story(el) + ".name"],
        [".slide.story .caption", el => story(el) + ".captions"], [".slide.story .ph-tag", el => story(el) + ".placeholder"],
        [".hdr .mark", () => "brand.mark"], [".hdr .who b", () => "org.name"],
        ["#label", () => STORIES[idx] ? now() + ".label" : "campaign.name"],
        ["#cta", () => "cta.title"],
        [".side-brand", () => "org.name"], [".side-head", () => "campaign.name"], ["#sideCard", () => now() + ".name"],
        [".ring[data-story]", el => `storySets.${SET}.stories.${el.dataset.story}.ring`], [".rings-head", () => "donate.storiesLabel"],
        [".dz-logo", () => "brand.logoColor"], [".dz-top .badges", () => "donate.badges"],
        [".dz-head .kicker", () => "campaign.name"], [".dz-head h1", () => "campaign.headline"], [".dz > .lede", () => "campaign.body"],
        [".match", () => "campaign.match.text"],
        [".w-title", () => "donate.widgetTitle"], [".freq", () => "donate.frequencies.onceLabel"],
        [".amts", () => "donate.amounts"], [".amt-in", () => "donate.minimum"],
        [".ded-row", () => "donate.dedication.enabled"], [".express", () => "donate.express.googlePay"],
        [".kform .cards", () => "donate.cardMarks"],
        [".dz-links:not(.dz-help)", () => "donate.links"], [".dz-help", () => "donate.help"], [".help-bar", () => "donate.help"],
        ["#sheetTitle", () => "checkout.title"], ["#sum", () => "checkout.lineItem"],
        [".sheet .pay", () => "donate.checkoutMethods.cardLabel"], [".sheet .fine", () => "checkout.fine"],
        [".thanks h1", () => "thanks.title"], [".thanks h1 + p", () => "thanks.body"], [".thanks .receipt", () => "campaign.appealCode"],
        [".thanks .sig-line", () => "thanks.signoff"], [".thanks .receipt ~ p:not(.sig-line)", () => "thanks.receiptNote"],
        [".thanks [data-again]", () => "thanks.again"],
      ];
      const hitAt = (x, y) => {
        if (!EDIT.on || !view) return null;
        const z = $("#zoom");
        if (z && !z.hidden) return null; // the full-size viewer is for looking
        const scope = sheet.classList.contains("open") ? sheet : view === "mailer" ? mailerEl : appEl;
        if (!scope) return null;
        let best = null;
        for (const [sel, path] of EDITS) scope.querySelectorAll(sel).forEach(el => {
          const sl = el.closest(".slide.story");
          if (sl && !sl.classList.contains("active")) return;
          if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true })) return;
          const r = el.getBoundingClientRect(), area = r.width * r.height;
          if (area < 16 || x < r.left || x > r.right || y < r.top || y > r.bottom) return;
          if (!best || area < best.area) best = { el, area, path };
        });
        return best;
      };
      const box = document.createElement("div");
      box.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;display:none;border-radius:4px;outline:2px solid #fff;box-shadow:0 0 0 4px rgba(20,18,19,.62)";
      mount.appendChild(box);
      const hover = h => {
        box.style.display = h ? "block" : "none";
        root.setProperty("cursor", h ? "pointer" : "");
        if (!h) return;
        const r = h.el.getBoundingClientRect();
        box.style.left = r.left + "px"; box.style.top = r.top + "px"; box.style.width = r.width + "px"; box.style.height = r.height + "px";
      };
      unhover = () => hover(null);
      on(document, "mousemove", e => hover(hitAt(e.clientX, e.clientY)));
      on(document, "mouseleave", unhover);
      on(document, "scroll", unhover, { capture: true });
      /* the tap layer works on press and release, so those are held back too */
      for (const ev of ["pointerdown", "pointerup"]) on(document, ev, e => { if (hitAt(e.clientX, e.clientY)) e.stopPropagation(); }, { capture: true });
      on(document, "click", e => {
        const h = hitAt(e.clientX, e.clientY);
        if (!h) return;
        e.preventDefault(); e.stopPropagation();
        post("ig:edit-at", { path: h.path(h.el) });
      }, { capture: true });
    }

    function command(m){
      if (m.type === "ig:edit"){ if (!EDIT.on) unhover(); return; }
      if (m.type === "ig:goto") applyAt(m.at);
      else if (m.type === "ig:freeze"){ freeze = true; seek(typeof m.t === "number" ? m.t : freezeT); syncPause(); postState(); }
      else if (m.type === "ig:play"){ freeze = false; last = performance.now(); syncPause(); postState(); }
      else if (m.type === "ig:intro") later(() => start(C, { view: "mailer", set: SET, intro: true }), 0);
      else if (m.type === "ig:measure") measure().then(r => post("ig:fit", Object.assign({ id: m.id }, r)));
    }

    if (PREVIEW && AT) applyAt(AT); else route();
    raf = requestAnimationFrame(t => { last = t; tick(t); });
    if (reduce) hideHint();

    return {
      at: atNow,
      command,
      destroy(){
        alive = false;
        ac.abort();
        timers.forEach(clearTimeout); timers.clear();
        cancelAnimationFrame(raf);
        mount.querySelectorAll("video").forEach(v => { v.pause(); v.removeAttribute("src"); v.load(); });
        mount.innerHTML = "";
      },
    };
  }
})();
