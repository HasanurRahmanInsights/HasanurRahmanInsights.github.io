/* script.js — renders articles, search, filters, contact links and article reader.
   You normally never need to edit this file. */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getFirestore, collection, query, where, getDocs, doc, getDoc } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// Version stamp for the self-check (the page compares it with the other files)
window.__SCRIPT_BUILD = "20261201";
(function () { var m = document.querySelector('meta[name="build"]'); if (!m || m.content !== "20261201") window.__notice && window.__notice("index.html is out of date. Upload the latest index.html (and all other site files), then reload."); })();

(function () {
  "use strict";
  // If an element is missing (for example an older page file next to a newer script), a harmless dummy is returned
  // so one missing piece can never stop the rest of the page from being drawn.
  const $ = (s) => document.querySelector(s) || document.createElement("div");
  const safe = (...fns) => fns.forEach((f) => { try { f(); } catch (e) { console.error(f.name || "render", e); } });
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (d) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

  // Settings: defaults come from articles.js, and are overridden by Site Settings from the admin panel
  const cfg = { email: SITE.email, social: SITE.social, photo: "", bio: "Writing on geopolitics, international relations and strategic studies.", profile: {}, newsletter: "" };
  let shareData = null;
  const NAMES = { x: "X (Twitter)", facebook: "Facebook", linkedin: "LinkedIn", instagram: "Instagram", youtube: "YouTube" };
  let list = []; // filled from Firestore (published articles only), newest first
  let vids = [], res = [], pubs = [], gloss = []; // published videos, maps/reports and publications
  const state = { topic: "", region: "", type: "", actor: "", q: "" };

  // ----- Mobile menu -----
  const menuBtn = $("#menuBtn"), nav = $("#nav");
  const scrim = document.createElement("div"); scrim.className = "navscrim"; scrim.hidden = true; document.body.append(scrim);
  function setMenu(open) {
    nav.classList.toggle("open", open); scrim.hidden = !open;
    menuBtn.setAttribute("aria-expanded", open); menuBtn.setAttribute("aria-label", open ? "Close menu" : "Menu");
  }
  menuBtn.addEventListener("click", () => setMenu(!nav.classList.contains("open")));
  const subs = [...nav.querySelectorAll(".has-sub")], desk = matchMedia("(min-width: 860px)");
  function closeSubs(except) { subs.forEach((li) => { if (li !== except) { li.classList.remove("open"); li.firstElementChild.setAttribute("aria-expanded", "false"); } }); }
  subs.forEach((li) => {
    const b = li.firstElementChild;
    b.addEventListener("click", (e) => { e.stopPropagation(); const o = !li.classList.contains("open"); closeSubs(li); li.classList.toggle("open", o); b.setAttribute("aria-expanded", o); });
    li.addEventListener("mouseleave", () => { if (desk.matches) { li.classList.remove("open"); b.setAttribute("aria-expanded", "false"); } });
  });
  document.addEventListener("click", (e) => { if (!e.target.closest(".has-sub")) closeSubs(); });
  nav.addEventListener("click", (e) => { if (e.target.closest("a")) { setMenu(false); closeSubs(); } });
  scrim.addEventListener("click", () => setMenu(false));
  addEventListener("keydown", (e) => { if (e.key !== "Escape") return; if (nav.classList.contains("open")) { setMenu(false); menuBtn.focus(); } closeSubs(); });
  desk.addEventListener("change", (e) => { if (e.matches) setMenu(false); closeSubs(); });

  // Highlight the menu item of the section being read
  const spyItems = [...nav.querySelectorAll("[data-spy]")];
  const mark = (id) => spyItems.forEach((li) => { const t = li.querySelector(":scope > a, :scope > button"); if (id && li.dataset.spy.split(" ").includes(id)) t.setAttribute("aria-current", "true"); else t.removeAttribute("aria-current"); });
  if ("IntersectionObserver" in window) {
    const spy = new IntersectionObserver((es) => es.forEach((en) => { if (en.isIntersecting) mark(en.target.id === "home" ? "" : en.target.id); }), { rootMargin: "-40% 0px -55% 0px" });
    ["home", "articles", "research", "media", "about", "contact"].forEach((id) => { const t = document.getElementById(id); if (t) spy.observe(t); });
  }

  // ----- Article pieces -----
  const href = (a) => "#article-" + encodeURIComponent(a.id);
  // Articles without a cover image get a branded cover: the hero photo with the topic name, cropped differently for each article
  const phStyle = (id) => { const h = [...String(id)].reduce((s, c) => (s * 31 + c.charCodeAt(0)) >>> 0, 7); return `background-position:${h % 100}% ${(h >> 3) % 100}%`; };
  const imageHtml = (a) => a.image
    ? `<img class="thumb" src="${esc(imgSrc(a.image))}" alt="${esc(a.coverAlt)}" loading="lazy">`
    : `<div class="ph" aria-hidden="true" style="${phStyle(a.id)}"></div>`;

  // Friendly placeholder shown whenever a section has no content yet (every section is always visible)
  const soon = (title, text) => `<div class="emptybox"><strong>${esc(title)}</strong><p>${esc(text)}</p></div>`;

  // The one lead article: the one ticked "Featured" in the admin, otherwise the newest. It appears in the hero card only.
  const spotlight = () => list.find((x) => x.featured) || list[0];
  const skeleton = () => `<div class="card" aria-hidden="true"><div class="ph sk"></div><div class="cbody"><p class="sk-line w40"></p><p class="sk-line"></p><p class="sk-line w70"></p></div></div>`.repeat(3) + `<span class="sr" role="status">Loading articles</span>`;

  const chipSpans = (a, all) => [a.type, a.region].filter(Boolean).map((t) => `<span class="chip${t === "Bangladesh" ? " bd" : ""}">${esc(t)}</span>`).join("") + (all ? a.actors : a.actors.slice(0, 3)).map((v) => `<span class="chip act">${esc(v)}</span>`).join("");
  // Cards stay simple: cover picture, headline and a few lines (the whole card is one link)
  // Reading time and the small author line shown at the bottom of every article card
  const readMin = (a) => Math.max(1, Math.ceil(String(a.content || "").replace(/<[^>]*>/g, " ").trim().split(/\s+/).filter(Boolean).length / 200));
  const byline = (a) => `<div class="cby"><img class="av${cfg.photo ? "" : " lg"}" src="${esc(cfg.photo ? imgSrc(cfg.photo) : "/logo.png")}" alt="" width="28" height="28" loading="lazy"><span>Hasanur Rahman</span><span class="dot" aria-hidden="true">&middot;</span><span>${readMin(a)} min read</span></div>`;
  // One card design everywhere: cover picture on top, then topic and date, the headline, and a short summary.
  const cardHtml = (a, label) => `<article class="card">${imageHtml(a)}<div class="cbody"><p class="meta">${label ? esc(label) : esc(a.category) + " &middot; " + fmt(a.date)}</p><h3><a href="${href(a)}">${esc(a.title)}</a></h3><p class="excerpt">${esc(a.summary)}</p>${byline(a)}</div></article>`;

  function renderList() {
    const q = state.q.toLowerCase(), f = spotlight(), plain = !(state.topic || state.region || state.type || state.actor || q);
    let shown = list.filter((a) =>
      (!state.topic || a.category === state.topic) && (!state.region || a.region === state.region) && (!state.type || a.type === state.type) && (!state.actor || a.actors.includes(state.actor)) &&
      [a.title, a.summary, a.category, a.region, a.type, a.series, ...a.actors, ...a.tags].join(" ").toLowerCase().includes(q));
    if (plain && f) shown = shown.filter((a) => a !== f); // the lead article is already in the hero card, so it is not repeated here (filters and search still include it)
    const note = $("#note");
    note.hidden = plain;
    if (!plain) note.innerHTML = `Showing: ${esc([state.topic, state.region, state.type, state.actor, state.q && "\u201c" + state.q + "\u201d"].filter(Boolean).join(" \u00b7 "))} <button type="button" id="clearQ">Show all</button>`;
    $("#list").innerHTML = shown.length ? shown.map((a) => cardHtml(a)).join("") : (plain ? `<p class="morenote">${list.length ? "More analysis is on the way." : "The first analyses will appear here soon."}</p>` : soon("No matching articles", "Try a different topic, region or keyword, or press Show all."));
  }

  // Topic / Region / Type dropdowns: the full list from articles.js plus any custom values used in published articles
  function renderFilters() {
    const fill = (id, label, sk, field, order) => {
      const rank = (v) => (order.indexOf(v) < 0 ? 99 : order.indexOf(v));
      const vals = [...new Set([...order, ...list.map((a) => a[field]).filter(Boolean)])].sort((x, y) => rank(x) - rank(y));
      const sel = $(id);
      sel.hidden = false;
      sel.innerHTML = `<option value="">All ${label}</option>` + vals.map((v) => `<option>${esc(v)}</option>`).join("");
      sel.value = state[sk];
    };
    fill("#fTopic", "topics", "topic", "category", TOPICS);
    fill("#fRegion", "regions", "region", "region", REGIONS);
    fill("#fType", "types", "type", "type", TYPES);
    // Country filter: appears only after a region with a country list is chosen
    const cs = REGION_COUNTRIES[state.region] || [], cSel = $("#fCountry");
    if (!cs.includes(state.actor)) state.actor = "";
    cSel.hidden = !cs.length;
    if (cs.length) {
      const n = (c) => list.filter((a) => a.region === state.region && a.actors.includes(c)).length;
      cSel.innerHTML = `<option value="">All countries in ${esc(state.region)}</option>` + cs.map((c) => `<option value="${esc(c)}">${esc(c)}${n(c) ? ` (${n(c)})` : ""}</option>`).join("");
      cSel.value = state.actor;
    }
  }
  [["#fTopic", "topic"], ["#fRegion", "region"], ["#fType", "type"], ["#fCountry", "actor"]].forEach(([id, k]) => $(id).addEventListener("change", (e) => { state[k] = e.target.value; if (k === "region") { state.actor = ""; renderFilters(); } renderList(); }));
  $("#search").addEventListener("input", (e) => { state.q = e.target.value.trim(); renderList(); });
  $("#note").addEventListener("click", (e) => {
    if (e.target.id !== "clearQ") return;
    Object.assign(state, { topic: "", region: "", type: "", actor: "", q: "" }); $("#search").value = "";
    renderFilters(); renderList();
  });
  // Links with data-topic / data-region / data-type / data-clear (menu, hero, issues, footer) open the articles with that filter
  document.addEventListener("click", (e) => {
    const l = e.target.closest("[data-topic],[data-region],[data-type],[data-clear]"); if (!l) return;
    e.preventDefault();
    Object.assign(state, { topic: l.dataset.topic || "", region: l.dataset.region || "", type: l.dataset.type || "", actor: "", q: "" });
    $("#search").value = ""; renderFilters(); renderList();
    if ($("#reader").hidden) $("#articles").scrollIntoView({ behavior: "smooth" }); else location.hash = "#articles";
  });

  // If a picture cannot be loaded (wrong link, private file), hide it instead of showing a broken-image icon
  document.addEventListener("error", (e) => {
    const t = e.target; if (!t || t.tagName !== "IMG") return;
    if (!t.dataset.fb) t.dataset.fb = JSON.stringify(imgFallbacks(t.getAttribute("src")));   // other addresses of the same picture
    const next = JSON.parse(t.dataset.fb);
    if (next.length) { t.dataset.fb = JSON.stringify(next.slice(1)); t.src = next[0]; return; }
    if (t.matches(".thumb, .rimg, .hl-img, .av")) t.classList.add("imgfail");
  }, true);

  // Hero card: the newest published article (or a placeholder until there is one)
  function renderHeroLatest() {
    const a = spotlight();
    $("#heroLatest").innerHTML = a
      ? `<a class="hlatest" href="${href(a)}"><span class="hl-media">`
        + (a.image ? `<img class="hl-img" src="${esc(imgSrc(a.image))}" alt="${esc(a.coverAlt || a.title)}" decoding="async">` : `<span class="hl-ph" aria-hidden="true" style="${phStyle(a.id)}"></span>`)
        // the image credit is shown inside the article, not on this card
        + `</span><span class="hl-body"><span class="hl-label">${a.featured ? "Featured analysis" : "Latest analysis"}</span><strong>${esc(a.title)}</strong><span class="hl-meta">${esc(a.category)} &middot; ${fmt(a.date)} <i aria-hidden="true">&rarr;</i></span></span></a>`
      : `<div class="hlatest soon"><span class="hl-body"><span class="hl-label">Latest analysis</span><strong>Coming soon</strong><span class="hl-sum">The first in-depth analysis will appear here.</span></span></div>`;
  }

  // ----- Contact and social (only filled-in values are shown) -----
  // Simple line icons (Feather icon set, MIT licence)
  const svg = (p) => `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">${p}</svg>`;
  // Brand logos are filled shapes (official glyphs); the other icons are outlines
  const brand = (d) => `<svg class="bi" viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
  const ICON = {
    mail: brand("M20 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 4l-8 5-8-5V6l8 5 8-5v2z"),
    x: brand("M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z"),
    facebook: brand("M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z"),
    linkedin: brand("M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z"),
    instagram: brand("M12 0C8.74 0 8.333.015 7.053.072 5.775.132 4.905.333 4.14.63c-.789.306-1.459.717-2.126 1.384S.935 3.35.63 4.14C.333 4.905.131 5.775.072 7.053.012 8.333 0 8.74 0 12s.015 3.667.072 4.947c.06 1.277.261 2.148.558 2.913.306.788.717 1.459 1.384 2.126.667.666 1.336 1.079 2.126 1.384.766.296 1.636.499 2.913.558C8.333 23.988 8.74 24 12 24s3.667-.015 4.947-.072c1.277-.06 2.148-.262 2.913-.558.788-.306 1.459-.718 2.126-1.384.666-.667 1.079-1.335 1.384-2.126.296-.765.499-1.636.558-2.913.06-1.28.072-1.687.072-4.947s-.015-3.667-.072-4.947c-.06-1.277-.262-2.149-.558-2.913-.306-.789-.718-1.459-1.384-2.126C21.319 1.347 20.651.935 19.86.63c-.765-.297-1.636-.499-2.913-.558C15.667.012 15.26 0 12 0zm0 2.16c3.203 0 3.585.016 4.85.071 1.17.055 1.805.249 2.227.415.562.217.96.477 1.382.896.419.42.679.819.896 1.381.164.422.36 1.057.413 2.227.057 1.266.07 1.646.07 4.85s-.015 3.585-.074 4.85c-.061 1.17-.256 1.805-.421 2.227-.224.562-.479.96-.899 1.382-.419.419-.824.679-1.38.896-.42.164-1.065.36-2.235.413-1.274.057-1.649.07-4.859.07-3.211 0-3.586-.015-4.859-.074-1.171-.061-1.816-.256-2.236-.421-.569-.224-.96-.479-1.379-.899-.421-.419-.69-.824-.9-1.38-.165-.42-.359-1.065-.42-2.235-.045-1.26-.061-1.649-.061-4.844 0-3.196.016-3.586.061-4.861.061-1.17.255-1.814.42-2.234.21-.57.479-.96.9-1.381.419-.419.81-.689 1.379-.898.42-.166 1.051-.361 2.221-.421 1.275-.045 1.65-.06 4.859-.06l.045.03zm0 3.678c-3.405 0-6.162 2.76-6.162 6.162 0 3.405 2.76 6.162 6.162 6.162 3.405 0 6.162-2.76 6.162-6.162 0-3.405-2.76-6.162-6.162-6.162zM12 16c-2.21 0-4-1.79-4-4s1.79-4 4-4 4 1.79 4 4-1.79 4-4 4zm7.846-10.405c0 .795-.646 1.44-1.44 1.44-.795 0-1.44-.646-1.44-1.44 0-.794.646-1.439 1.44-1.439.793-.001 1.44.645 1.44 1.439z"),
    youtube: brand("M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"),
    link: svg('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>')
  };
  const UI = {
    share: svg('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>'),
    copy: ICON.link,
    check: svg('<polyline points="20 6 9 17 4 12"/>')
  };
  const netOf = (name) => Object.keys(ICON).find((k) => k !== "link" && new RegExp("^" + k, "i").test(String(name).replace(/^\W+/, ""))) || "link";
  const iconFor = (name) => ICON[Object.keys(ICON).find((k) => k !== "link" && new RegExp("^" + k, "i").test(name.replace(/^\W+/, "")))] || ICON.link;

  function renderContact() {
    const social = Object.entries(cfg.social).filter(([, u]) => /^https?:\/\//i.test(u));
    const mail = $("#mailBtn"), addr = $("#mailAddr");
    mail.hidden = addr.hidden = !cfg.email;
    if (cfg.email) { mail.href = "mailto:" + cfg.email; mail.innerHTML = ICON.mail + "<span>Write to me</span>"; addr.textContent = cfg.email; }
    $("#socialBox").innerHTML = social.map(([n, u]) => `<li><a class="sbtn" data-net="${netOf(n)}" href="${esc(u)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(n)}" title="${esc(n)}">${iconFor(n)}</a></li>`).join("");
    $("#ccSoon").hidden = !!cfg.email || social.length > 0;
  }

  // ----- Article reader (address like  #article-sample-article ) -----
  const base = (document.querySelector('meta[name="site-title"]') || {}).content || document.title; // generated article pages keep the site title here
  function route() {
    // a generated article page (articles/<name>/) opens straight on its article
    const h = decodeURIComponent(location.hash) || (window.__ARTICLE_ID ? "#article-" + window.__ARTICLE_ID : "");
    const a = h.startsWith("#article-") && list.find((x) => "#article-" + x.id === h || (x.alias && "#article-" + x.alias === h));
    const sn = h.startsWith("#series-") ? h.slice(8) : "";
    const sl = sn ? list.filter((x) => x.series === sn).sort((x, y) => x.date - y.date) : [];
    $("#site").hidden = !!a || sl.length > 0;
    $("#reader").hidden = !a;
    $("#seriesView").hidden = !sl.length;
    $("#progress").hidden = !a; $("#progress").style.width = "0";
    if (a) {
      $("#rLabel").textContent = [a.category, a.type].filter(Boolean).join(" · ");
      $("#rTitle").textContent = a.title;
      $("#rSub").textContent = a.subtitle || a.summary;
      $("#rCover").innerHTML = a.image
        ? `<div class="cov"><img class="rimg" src="${esc(imgSrc(a.image))}" alt="${esc(a.coverAlt || a.title)}">` + (a.coverCredit ? `<span class="ctag">${esc(a.coverCredit)}</span>` : "") + `</div>` + (a.coverCaption ? `<figcaption class="cap wrap">${esc(a.coverCaption)}</figcaption>` : "")
        : `<div class="rbanner" style="${phStyle(a.id)}" aria-hidden="true"></div>`;
      $("#rTags").textContent = a.tags.length ? "Tags: " + a.tags.join(", ") : "";
      $("#rBody").innerHTML = clean(a.content); // sanitized: only basic formatting and safe media survive
      $("#rRefs").innerHTML = refsHtml(a.refs);
      const ve = ytEmbed(a.video), pe = pdfEmbed(a.pdf);
      $("#rMedia").innerHTML = (ve ? `<div class="media"><iframe src="${esc(ve)}" title="Video" loading="lazy" allowfullscreen></iframe></div>` : "")
        + (a.pdf ? `<p><a class="abtn light" href="${esc(pdfView(a.pdf))}" target="_blank" rel="noopener noreferrer">Open PDF</a></p>` + (pe ? `<iframe class="pdf" src="${esc(pe)}" title="PDF" loading="lazy"></iframe>` : "") : "");
      enhanceReader(a);
      document.title = a.title + " | " + base;
      window.scrollTo(0, 0);
    } else if (sl.length) {
      renderSeries(sn, sl); document.title = sn + " | " + base; window.scrollTo(0, 0);
    } else {
      document.title = base;
      const t = h.length > 1 && document.getElementById(h.slice(1));
      const tk = TAB_ALIAS[h.slice(1)] || h.slice(1); if (TAB_KEYS.includes(tk)) { setTab(tk); $("#about").scrollIntoView(); } else if (t) t.scrollIntoView();
    }
  }
  // Reader extras: reading time, share bar, contents, author box, related articles
  function enhanceReader(a) {
    const words = $("#rBody").textContent.trim().split(/\s+/).filter(Boolean).length;
    $("#rMeta").innerHTML = `By <strong>Hasanur Rahman</strong> · ${fmt(a.date)} · ${Math.max(1, Math.ceil(words / 200))} min read`;
    $("#rNote").innerHTML = `<strong>Editorial note.</strong> This is independent analysis based on open sources. The views are my own. <a href="#standards">Editorial standards</a>`;
    $("#rTake").innerHTML = takeawaysHtml(a.takeaways);
    const conf = a.confidence ? `<span class="chip conf" title="My own judgement of how well the available open-source evidence supports the conclusions">Analytical confidence: ${esc(a.confidence)}</span>` : "";
    $("#rChips").innerHTML = chipSpans(a, true) + (a.series ? `<a class="chip" href="#series-${encodeURIComponent(a.series)}">Series: ${esc(a.series)} &rarr;</a>` : "") + conf;
    const url = location.origin + "/articles/" + encodeURIComponent(a.alias || a.id) + "/", u = encodeURIComponent(url), t = encodeURIComponent(a.title);
    shareData = { url, title: a.title };
    const ext = 'target="_blank" rel="noopener noreferrer"';
    const btn = (k, label, icon) => `<button type="button" data-s="${k}" aria-label="${label}" title="${label}">${icon}</button>`;
    const lnk = (label, icon, url) => `<a href="${url}" ${ext} aria-label="${label}" title="${label}">${icon}</a>`;
    $("#rShare").innerHTML = `<span>Share</span>` + (navigator.share ? btn("native", "Share", UI.share) : "") + btn("copy", "Copy link", UI.copy)
      + lnk("Share on X", ICON.x, `https://twitter.com/intent/tweet?url=${u}&text=${t}`)
      + lnk("Share on Facebook", ICON.facebook, `https://www.facebook.com/sharer/sharer.php?u=${u}`)
      + lnk("Share on LinkedIn", ICON.linkedin, `https://www.linkedin.com/sharing/share-offsite/?url=${u}`);
    const hs = [...$("#rBody").querySelectorAll("h2")];
    hs.forEach((h, i) => (h.id = "sec" + i));
    $("#rToc").innerHTML = hs.length >= 3 ? `<nav class="toc" aria-label="Contents"><p>In this article</p><ol>${hs.map((h, i) => `<li><button type="button" data-t="sec${i}">${esc(h.textContent)}</button></li>`).join("")}</ol></nav>` : "";
    const d = a.date, cite = `Rahman, H. (${d.getFullYear()}, ${d.toLocaleString("en-US", { month: "long" })} ${d.getDate()}). ${a.title}. Hasanur Rahman. ${url}`;
    $("#rCite").innerHTML = `<div class="cite"><p class="meta">Cite this article</p><p id="citeText">${esc(cite)}</p><button type="button" id="copyCite" class="abtn light sm">Copy citation</button></div>`;
    $("#rAuthor").innerHTML = `<div class="abox"><img class="${cfg.photo ? "" : "lg"}" src="${esc(cfg.photo ? imgSrc(cfg.photo) : "/logo.png")}" alt="" width="64" height="64"><div><p class="an">Hasanur Rahman</p><p>${esc(cfg.bio)}</p><a href="#about">More about the author</a></div></div>`;
    const rel = [...list.filter((x) => x !== a && x.category === a.category), ...list.filter((x) => x !== a && x.category !== a.category)].slice(0, 3);
    $("#rRelated").innerHTML = rel.length ? `<h2 class="relh">Related articles</h2><div class="grid">${rel.map((a) => cardHtml(a)).join("")}</div>` : "";
  }
  $("#rShare").addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b || !shareData) return;
    if (b.dataset.s === "native") { try { await navigator.share(shareData); } catch (_) {} return; }
    try { await navigator.clipboard.writeText(shareData.url); b.innerHTML = UI.check; b.classList.add("ok"); b.title = "Copied"; setTimeout(() => { b.innerHTML = UI.copy; b.classList.remove("ok"); b.title = "Copy link"; }, 1800); }
    catch (_) { prompt("Copy this link", shareData.url); }
  });
  $("#rToc").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) document.getElementById(b.dataset.t).scrollIntoView({ behavior: "smooth" }); });
  async function copyText(text, btn, label) {
    try { await navigator.clipboard.writeText(text); btn.textContent = "Copied"; setTimeout(() => (btn.textContent = label), 1800); }
    catch (_) { prompt("Copy this text", text); }
  }
  $("#rCite").addEventListener("click", (e) => { if (e.target.id === "copyCite") copyText($("#citeText").textContent, e.target, "Copy citation"); });
  $("#copyBio").addEventListener("click", (e) => copyText($("#shortBio").textContent, e.target, "Copy bio"));

  // Modern touches: reading progress bar, header shadow on scroll, gentle reveal of sections
  const bar = $("#progress"), top = document.querySelector(".top");
  addEventListener("scroll", () => {
    top.classList.toggle("scrolled", scrollY > 8);
    if (!$("#reader").hidden) { const h = document.documentElement, m = h.scrollHeight - h.clientHeight; bar.style.width = (m > 0 ? Math.min(100, (h.scrollTop / m) * 100) : 0) + "%"; }
  }, { passive: true });
  if ("IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } }), { threshold: 0.06 });
    document.querySelectorAll("main section").forEach((sec) => { sec.classList.add("reveal"); io.observe(sec); });
  }

  window.addEventListener("hashchange", route);

  // ----- Academic profile and newsletter (always visible; a placeholder shows until filled in) -----
  const PROF = [["cv", "Curriculum Vitae"], ["statement", "Research Statement"], ["orcid", "ORCID"], ["scholar", "Google Scholar"], ["researchgate", "ResearchGate"], ["academia", "Academia.edu"]];
  function renderProfile() {
    const items = PROF.filter(([k]) => /^https:\/\//i.test(cfg.profile[k] || ""));
    $("#profile").hidden = !items.length;
    $("#profileBox").innerHTML = items.map(([k, label]) => `<a class="plink2" href="${esc(pdfView(cfg.profile[k]))}" target="_blank" rel="noopener noreferrer"><span>${label}</span><span aria-hidden="true">&rarr;</span></a>`).join("");
  }
  function renderSubscribe() {
    $("#subLink").hidden = !cfg.newsletter; $("#subSoon").hidden = !!cfg.newsletter;
    if (cfg.newsletter) $("#subLink").href = cfg.newsletter;
  }

  // ----- Site Settings from the admin panel (settings/site) -----
  async function loadSettings(db) {
    try {
      const s = await getDoc(doc(db, "settings", "site"));
      if (!s.exists()) return;
      const d = s.data();
      if ("email" in d) cfg.email = d.email;
      if (d.social) cfg.social = Object.fromEntries(Object.entries(d.social).map(([k, u]) => [NAMES[k] || k, u]));
      if (d.aboutLead) $("#aboutLead").textContent = d.aboutLead;
      if (d.aboutText) $("#aboutBody").innerHTML = d.aboutText.split(/\n\s*\n/).map((p) => `<p>${esc(p.trim())}</p>`).join("");
      if (d.photo) { cfg.photo = d.photo; const im = $("#founderImg"); im.src = imgSrc(d.photo); im.alt = "Hasanur Rahman"; im.removeAttribute("width"); im.removeAttribute("height"); im.classList.add("photo"); }
      if (d.bio) cfg.bio = d.bio;
      cfg.profile = d.profile || {};
      cfg.newsletter = /^https:\/\//i.test(d.newsletter || "") ? d.newsletter : "";
      safe(renderContact, renderProfile, renderSubscribe, renderList, renderHeroLatest, renderStart);
    } catch (e) { console.error(e); }
  }

  // Every section and menu link is always visible; sections without content show a friendly placeholder.
  function setSections() { document.querySelectorAll("[data-sec]").forEach((el) => (el.hidden = false)); }

  // ----- Videos and Maps/Reports (published entries from Firestore; vids/res are filled in load()) -----
  function renderVideos() {
    $("#videoBox").innerHTML = vids.filter((x) => ytEmbed(x.url)).map((x) =>
      `<figure class="video"><div class="frame"><iframe src="${esc(ytEmbed(x.url))}" title="${esc(x.title || "Video")}" loading="lazy" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe></div><figcaption>${esc(x.title || "")}</figcaption></figure>`).join("")
      || soon("Videos", "Video analysis is coming soon.");
  }
  function renderResources() {
    const link = (r, inner) => r.link ? `<a href="${esc(pdfView(r.link))}" target="_blank" rel="noopener noreferrer">${inner}</a>` : inner;
    const card = (r) => {
      const type = r.type || "Item";
      return `<article class="card">${r.image ? link(r, `<img class="thumb" src="${esc(imgSrc(r.image))}" alt="${esc(r.title || type)}" loading="lazy">`) : `<div class="ph" aria-hidden="true">${esc(type)}</div>`}<div class="cbody"><p class="meta">${esc(type)}</p><h3>${link(r, esc(r.title || ""))}</h3><p class="excerpt">${esc(r.description || "")}</p></div></article>`;
    };
    const isPod = (r) => /podcast/i.test(r.type || "");
    $("#podBox").innerHTML = res.filter(isPod).map(card).join("") || soon("Podcasts", "Podcast episodes are coming soon.");
    $("#resBox").innerHTML = res.filter((r) => !isPod(r)).map(card).join("") || soon("Maps & infographics", "Maps and infographics will be added here soon.");
  }

  // ----- Glossary (A to Z) -----
  function renderGloss() {
    $("#glossBox").innerHTML = [...gloss].sort((a, b) => (a.title || "").localeCompare(b.title || "")).map((g) => `<div class="gl"><dt>${esc(g.title || "")}</dt><dd>${esc(g.description || "")}</dd></div>`).join("") || soon("Glossary", "Key terms will be defined here soon.");
  }

  // ----- Research & Publications (newest year first) -----
  function renderPubs() {
    const link = (p, text) => p.link ? `<a class="plink" href="${esc(pdfView(p.link))}" target="_blank" rel="noopener noreferrer">${text}</a>` : "";
    const row = (p) => `<article class="pub"><div class="py">${esc(p.year || "")}</div><div><p class="meta">${esc(p.type || "Publication")}</p><h3>${esc(p.title || "")}</h3>`
      + (p.authors ? `<p class="pm">${esc(p.authors)}</p>` : "") + (p.venue ? `<p class="pm">${esc(p.venue)}</p>` : "")
      + (p.description ? `<p>${esc(p.description)}</p>` : "") + link(p, "View &rarr;") + `</div></article>`;
    const sorted = [...pubs].sort((a, b) => (+b.year || 0) - (+a.year || 0)), isBrief = (p) => /policy brief/i.test(p.type || "");
    $("#pubReports").innerHTML = sorted.filter((p) => !isBrief(p)).map(row).join("") || soon("Research reports", "Papers and research reports will be listed here soon.");
    $("#pubBriefs").innerHTML = sorted.filter(isBrief).map(row).join("") || soon("Policy briefs", "Short policy briefs will be listed here soon.");
  }

  // ----- Series page, series chips and "Start here" -----
  function renderSeries(name, sl) {
    $("#sTitle").textContent = name;
    $("#sCount").textContent = `${sl.length} ${sl.length === 1 ? "article" : "articles"} in this series, in reading order.`;
    $("#sList").innerHTML = sl.map((a, i) => cardHtml(a, `Part ${i + 1} · ${fmt(a.date)}`)).join("");
  }
  function renderSeriesRow() {
    const m = {};
    list.forEach((a) => { if (a.series) m[a.series] = (m[a.series] || 0) + 1; });
    const names = Object.keys(m).sort();
    $("#seriesRow").innerHTML = `<p>Series</p>` + (names.length ? names.map((n) => `<a href="#series-${encodeURIComponent(n)}">${esc(n)}<small>${m[n]}</small></a>`).join("") : `<span class="soonline">Article series will appear here.</span>`);
  }
  function renderStart() {
    const s = list.filter((a) => a.startHere).slice(0, 3);
    $("#startBox").innerHTML = s.map((a) => cardHtml(a)).join("") || soon("Start here", "Recommended starting points will appear here soon.");
  }

  // ----- Safety: keep only basic formatting tags in article HTML -----
  const OK = new Set(["P", "H2", "H3", "B", "STRONG", "I", "EM", "U", "S", "STRIKE", "SUB", "SUP", "MARK", "HR", "FIGURE", "FIGCAPTION", "CITE", "UL", "OL", "LI", "A", "BLOCKQUOTE", "BR", "IMG", "IFRAME", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD"]);
  const ALIGN = new Set(["ta-c", "ta-r", "ta-j"]), ALIGNABLE = new Set(["P", "H2", "H3", "BLOCKQUOTE", "LI"]);
  const SAFE = /^https:\/\/(drive\.google\.com\/thumbnail\?id=[\w-]+(&sz=w\d+)?|drive\.google\.com\/file\/d\/[\w-]+\/preview|[\w-]+\.github\.io\/[^"\s]+\.pdf|www\.youtube-nocookie\.com\/embed\/[\w-]{11})$/;
  function clean(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    (function walk(n) {
      [...n.childNodes].forEach((c) => {
        if (c.nodeType === 3) return;
        if (c.nodeType !== 1) { c.remove(); return; }
        if (c.tagName === "DIV") { const p = document.createElement("p"); p.append(...c.childNodes); c.replaceWith(p); c = p; }
        walk(c);
        if (!OK.has(c.tagName)) { c.replaceWith(...c.childNodes); return; }
        const src = c.getAttribute("src") || "", alt = (c.getAttribute("alt") || "").slice(0, 200);
        const cls = c.getAttribute("class");
        [...c.attributes].forEach((x) => { if (!(c.tagName === "A" && x.name === "href")) c.removeAttribute(x.name); });
        if (cls && ALIGN.has(cls) && ALIGNABLE.has(c.tagName)) c.className = cls;
        if (c.tagName === "IMG" || c.tagName === "IFRAME") {
          if (!(c.tagName === "IMG" ? /^https:\/\//i.test(src) : SAFE.test(src))) { c.remove(); return; }
          c.setAttribute("src", src); c.setAttribute("loading", "lazy");
          if (c.tagName === "IMG") c.setAttribute("alt", alt);
          else { c.setAttribute("allowfullscreen", ""); c.setAttribute("title", "Embedded media"); }
        }
        if (c.tagName === "A") {
          if (/^(https?:|mailto:|#)/i.test(c.getAttribute("href") || "")) { c.target = "_blank"; c.rel = "noopener noreferrer"; }
          else c.removeAttribute("href");
        }
      });
    })(doc.body);
    doc.body.querySelectorAll("li,ul,ol,blockquote,h2,h3,figcaption,cite").forEach((e) => { if (!e.textContent.trim() && !e.querySelector("img,iframe,table,hr")) e.remove(); });
    return doc.body.innerHTML;
  }

  // ----- Load published articles from Firestore -----
  async function load() {
    $("#list").innerHTML = skeleton();
    // Show every section right away (placeholders); real content replaces them as it loads
    safe(renderVideos, renderResources, renderGloss, renderPubs, renderProfile, renderSubscribe, renderSeriesRow, renderStart, renderFilters, renderHeroLatest, setSections);
    try {
      if (/^PASTE/.test(FIREBASE_CONFIG.apiKey)) throw new Error("not-configured");
      const db = getFirestore(initializeApp(FIREBASE_CONFIG));
      loadSettings(db);
      const snap = await getDocs(query(collection(db, "articles"), where("status", "==", "published")));
      list = snap.docs.map((d) => {
        const x = d.data(), t = x.publishedAt || x.createdAt;
        return { id: d.id, title: x.title || "Untitled", subtitle: x.subtitle || "", category: norm("topic", x.category || "General"),
          tags: x.tags || [], image: x.coverImage || "", summary: x.excerpt || "", content: x.content || "", featured: !!x.featured, region: norm("region", x.region || ""), actors: x.actors || [], type: norm("type", x.type || ""), confidence: x.confidence || "", series: x.series || "", refs: x.references || [], takeaways: x.takeaways || [], coverCredit: x.coverCredit || "", coverAlt: x.coverAlt || "", coverCaption: x.coverCaption || "", alias: x.alias || "", startHere: !!x.startHere, updated: x.updatedAt && x.updatedAt.toDate ? x.updatedAt.toDate() : null, video: x.videoLink || "", pdf: x.pdfLink || "",
          date: t && t.toDate ? t.toDate() : new Date() };
      }).sort((a, b) => b.date - a.date);
      const t = (x) => (x && x.toMillis ? x.toMillis() : 0);
      const pub = (name) => getDocs(query(collection(db, name), where("status", "==", "published"))).then((s) => s.docs.map((d) => d.data()).sort((a, b) => t(b.createdAt) - t(a.createdAt)));
      pub("videos").then((r) => { vids = r.filter((x) => ytEmbed(x.url)); renderVideos(); setSections(); }).catch(console.error);
      pub("resources").then((r) => { res = r; renderResources(); setSections(); }).catch(console.error);
      pub("glossary").then((r) => { gloss = r; renderGloss(); setSections(); }).catch(console.error);
      pub("publications").then((r) => { pubs = r; renderPubs(); setSections(); }).catch(console.error);
    } catch (e) {
      console.error(e);
      list = []; // visitors never see an error; sections show their placeholders
    }
    // each part is drawn on its own, so one problem can never leave the rest of the page blank
    safe(renderFilters, renderList, renderHeroLatest, renderSeriesRow, renderStart, setSections);
    try { route(); } catch (e) { console.error(e); }
  }

  // ----- About: tabs (one topic at a time; keyboard and screen-reader friendly) -----
  const tabBar = $(".atabs"), aTabs = [...tabBar.querySelectorAll('[role="tab"]')], TAB_KEYS = aTabs.map((t) => t.dataset.tab), TAB_ALIAS = { "about-platform": "overview", "about-author": "founder", "about-founder": "founder" };
  function setTab(key, focus) {
    aTabs.forEach((t) => {
      const on = t.dataset.tab === key;
      t.setAttribute("aria-selected", on); t.tabIndex = on ? 0 : -1;
      document.getElementById(t.dataset.tab).hidden = !on;
      if (on) {
        if (focus) t.focus({ preventScroll: true });
        tabBar.scrollTo({ left: t.offsetLeft - (tabBar.clientWidth - t.offsetWidth) / 2, behavior: "smooth" });
      }
    });
  }
  tabBar.addEventListener("click", (e) => { const t = e.target.closest('[role="tab"]'); if (t) setTab(t.dataset.tab); });
  tabBar.addEventListener("keydown", (e) => {
    const i = aTabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
    const to = { ArrowRight: (i + 1) % aTabs.length, ArrowLeft: (i - 1 + aTabs.length) % aTabs.length, Home: 0, End: aTabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault(); setTab(aTabs[to].dataset.tab, true);
  });

  $("#year").textContent = new Date().getFullYear();
  renderContact(); load();
})();
