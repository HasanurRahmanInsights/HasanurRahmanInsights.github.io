/* admin.js — login, article list, editor. Talks to Firebase Auth and Firestore.
   Real security is enforced by Firestore Security Rules, not by this file. */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc, serverTimestamp, Timestamp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// Version stamp for the self-check (the page compares it with the other files)
window.__ADMIN_BUILD = "20261201";
(function () { var m = document.querySelector('meta[name="build"]'); if (!m || m.content !== "20261201") window.__notice && window.__notice("admin.html is out of date. Upload the latest admin.html (and all other site files), then reload."); })();

const $ = (s) => document.querySelector(s);
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const show = (v) => ["login", "dash", "editor"].forEach((x) => ($("#" + x).hidden = x !== v));
const ms = (t) => (t && t.toMillis ? t.toMillis() : 0);
const fmt = (t) => (t && t.toDate ? t.toDate().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "No date");
const isoDay = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);

function say(text, bad) {
  const m = $("#msg");
  m.textContent = text; m.className = bad ? "err" : "ok"; m.hidden = !text;
  if (text) window.scrollTo({ top: 0, behavior: "smooth" });
}

if (/^PASTE/.test(FIREBASE_CONFIG.apiKey)) {
  show("login"); say("Firebase is not configured yet. Add your keys in articles.js (see README).", true);
  throw new Error("Firebase not configured");
}
const auth = getAuth(initializeApp(FIREBASE_CONFIG));
const db = getFirestore(auth.app);
const col = collection(db, "articles");
let items = [], editing = null, slugTouched = false;

// ---------- Login / logout ----------
const authMsg = (e) =>
  /invalid-credential|wrong-password|user-not-found|invalid-email/.test(e.code) ? "Incorrect email or password."
  : e.code === "auth/too-many-requests" ? "Too many attempts. Please wait a few minutes and try again."
  : e.code === "auth/network-request-failed" ? "No internet connection."
  : e.code === "auth/operation-not-allowed" ? "Email/Password sign-in is not enabled in Firebase (Authentication > Sign-in method)."
  : /api-key-not-valid|invalid-api-key/.test(e.code) ? "The Firebase API key in articles.js is not valid."
  : e.code === "auth/user-disabled" ? "This account has been disabled in Firebase."
  : "Login failed (" + (e.code || "unknown error") + "). Please try again.";

$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault(); say("");
  try { await signInWithEmailAndPassword(auth, $("#email").value.trim(), $("#password").value); $("#password").value = ""; }
  catch (err) { say(authMsg(err), true); }
});
$("#logout").addEventListener("click", () => signOut(auth));
onAuthStateChanged(auth, (u) => { $("#logout").hidden = !u; if (u) tab("articles"); else show("login"); });

// ---------- Dashboard ----------
async function loadList() {
  show("dash"); $("#lists").innerHTML = `<p class="empty">Loading&hellip;</p>`;
  try {
    items = (await getDocs(col)).docs.map((d) => ({ id: d.id, ...d.data() }));
    items.sort((a, b) => ms(b.updatedAt || b.createdAt) - ms(a.updatedAt || a.createdAt));
    $("#seriesList").innerHTML = [...new Set(items.map((a) => a.series).filter(Boolean))].map((v) => `<option value="${esc(v)}">`).join("");
    drawList();
  } catch (e) {
    if (e.code === "permission-denied") { say("Logged in, but this account is not authorised. The UID in the Firestore rules must match this account\u2019s User UID, and the rules must be published.", true); signOut(auth); }
    else say("Could not load articles. Please refresh and try again.", true);
  }
}

function drawList() {
  const group = (title, arr) => `<h2 class="gh">${title} (${arr.length})</h2>` + (arr.length
    ? `<ul class="rows">${arr.map((a) => `<li class="row"><div><strong>${esc(a.title)}</strong><span class="meta">${esc(a.category)} &middot; ${fmt(a.publishedAt || a.createdAt)}</span></div>
        <div class="acts"><button class="abtn sm" data-a="edit" data-id="${esc(a.id)}">Edit</button>
        <button class="abtn sm light" data-a="toggle" data-id="${esc(a.id)}">${a.status === "published" ? "Unpublish" : "Publish"}</button>
        <button class="abtn sm danger" data-a="del" data-id="${esc(a.id)}">Delete</button></div></li>`).join("")}</ul>`
    : `<p class="empty">None yet.</p>`);
  $("#lists").innerHTML = group("Published", items.filter((a) => a.status === "published")) + group("Drafts", items.filter((a) => a.status !== "published"));
}

$("#lists").addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const a = items.find((x) => x.id === b.dataset.id); if (!a) return;
  if (b.dataset.a === "edit") return openEditor(a);
  say("");
  try {
    if (b.dataset.a === "toggle") {
      const pub = a.status === "published";
      await updateDoc(doc(db, "articles", a.id), { status: pub ? "draft" : "published", updatedAt: serverTimestamp(), ...(!pub && !a.publishedAt ? { publishedAt: Timestamp.now() } : {}) });
      say(pub ? "Article unpublished. It is now a draft." : "Article published.");
    } else if (b.dataset.a === "del") {
      if (!confirm(`Delete "${a.title}" permanently? This cannot be undone.`)) return;
      await deleteDoc(doc(db, "articles", a.id)); say("Article deleted.");
    }
    loadList();
  } catch (err) { say("The action failed. Check your connection and try again.", true); }
});
$("#newBtn").addEventListener("click", () => openEditor(null));

// ---------- Editor ----------
const stamp = () => { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return "article-" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()); };
const slugify = (t) => {
  const s = t.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (s.length <= 60) return s;
  const cut = s.slice(0, 60), at = cut.lastIndexOf("-");
  return at > 20 ? cut.slice(0, at) : cut.replace(/-+$/, ""); // keep the web address short, ending on a whole word
};
const showLink = () => { $("#linkPreview").textContent = location.host + "/articles/" + ($("#alias").value.trim().toLowerCase() || $("#slug").value.trim() || "\u2026") + "/"; };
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
  // drop empty bullets, quotes and headings left behind while editing
  doc.body.querySelectorAll("li,ul,ol,blockquote,h2,h3,figcaption,cite").forEach((e) => { if (!e.textContent.trim() && !e.querySelector("img,iframe,table,hr")) e.remove(); });
  return doc.body.innerHTML;
}


function openEditor(a) {
  say(""); editing = a ? a.id : null; slugTouched = !!a;
  $("#edTitle").textContent = a ? "Edit article" : "New article";
  $("#title").value = a ? a.title : ""; $("#subtitle").value = a ? a.subtitle || "" : "";
  $("#slug").value = a ? a.id : ""; $("#slug").readOnly = !!a; $("#slugHint").hidden = !!a; $("#alias").value = a ? a.alias || "" : ""; showLink();
  setCustomSel("category", a ? norm("topic", a.category) : ""); setCustomSel("region", a ? norm("region", a.region) : ""); setSel("atype", a ? norm("type", a.type) : ""); setSel("confidence", a ? a.confidence : ""); $("#series").value = a ? a.series || "" : ""; setActors(a ? a.actors || [] : []); $("#tags").value = a ? (a.tags || []).join(", ") : "";
  $("#cover").value = a ? a.coverImage || "" : ""; $("#excerpt").value = a ? a.excerpt || "" : "";
  $("#video").value = a ? a.videoLink || "" : ""; $("#pdf").value = a ? a.pdfLink || "" : "";
  $("#ed").innerHTML = a ? clean(a.content || "") : "<p><br></p>";
  $("#date").value = isoDay(a && a.publishedAt ? a.publishedAt.toDate() : new Date());
  $("#status").value = a ? a.status : "draft";
  $("#featured").checked = !!(a && a.featured); $("#startHere").checked = !!(a && a.startHere); $("#coverAlt").value = a ? a.coverAlt || "" : ""; $("#coverCredit").value = a ? a.coverCredit || "" : ""; $("#coverCaption").value = a ? a.coverCaption || "" : ""; $("#refs").value = a ? (a.references || []).join("\n") : "";
  $("#take").value = a ? (a.takeaways || []).join("\n") : "";
  dirty = false; restoreDraft();
  show("editor"); window.scrollTo(0, 0);
}
$("#cancel").addEventListener("click", () => {
  if (dirty && !confirm("Discard your unsaved changes?")) return;
  clearDraft(); say(""); show("dash");
});
$("#slug").addEventListener("input", () => { slugTouched = true; showLink(); });
$("#alias").addEventListener("input", showLink);
$("#title").addEventListener("input", () => { if (!slugTouched) { const t = $("#title").value.trim(); $("#slug").value = t ? slugify(t) || stamp() : ""; showLink(); } });

// ---- Rich-text toolbar (Word-like). The selection is remembered so dropdowns and prompts never lose it. ----
document.execCommand("defaultParagraphSeparator", false, "p");
const EDT = $("#ed"), TBAR = $("#tb"), TTAB = $("#tbTable");
let saved = null;
const fire = () => EDT.dispatchEvent(new Event("input", { bubbles: true }));
const selNode = () => { const s = getSelection(); const n = s.rangeCount ? s.anchorNode : null; return n && (n.nodeType === 3 ? n.parentNode : n); };
const inEd = (n) => n && n.closest && EDT.contains(n);
const restore = () => { EDT.focus(); if (saved) { const s = getSelection(); s.removeAllRanges(); s.addRange(saved); } };
const cellOf = () => { const n = selNode(), c = inEd(n) && n.closest("td,th"); return c || null; };
const blocksIn = () => { const s = getSelection(); if (!s.rangeCount) return []; const r = s.getRangeAt(0); return [...EDT.querySelectorAll("p,h2,h3,blockquote,li")].filter((b) => r.intersectsNode(b)); };

const STATE = ["bold", "italic", "underline", "strikeThrough", "superscript", "subscript", "insertUnorderedList", "insertOrderedList"];
function syncTools() {
  STATE.forEach((c) => { const b = TBAR.querySelector(`[data-c="${c}"]`); if (b) { let on = false; try { on = document.queryCommandState(c); } catch (_) {} b.setAttribute("aria-pressed", on); } });
  const n = selNode(), m = TBAR.querySelector('[data-c="mark"]'); if (m) m.setAttribute("aria-pressed", !!(inEd(n) && n.closest("mark")));
  let f = ""; try { f = String(document.queryCommandValue("formatBlock") || "").toLowerCase().replace(/[<>]/g, ""); } catch (_) {}
  $("#blockFmt").value = ["h2", "h3", "blockquote"].includes(f) ? f : "p";
  TTAB.hidden = !cellOf();
}
document.addEventListener("selectionchange", () => { const s = getSelection(); if (s.rangeCount && EDT.contains(s.anchorNode)) { saved = s.getRangeAt(0).cloneRange(); syncTools(); } });

function setAlign(cls) { blocksIn().forEach((b) => { ALIGN.forEach((x) => b.classList.remove(x)); if (cls) b.classList.add(cls); if (!b.getAttribute("class")) b.removeAttribute("class"); }); fire(); }
function toggleMark() {
  const s = getSelection(), n = selNode(), m = inEd(n) && n.closest("mark");
  if (m) { m.replaceWith(...m.childNodes); fire(); return; }
  if (!s.rangeCount || s.isCollapsed) return say("Select some text first, then press Highlight.", true);
  const box = document.createElement("div"); box.append(s.getRangeAt(0).cloneContents());
  document.execCommand("insertHTML", false, "<mark>" + box.innerHTML + "</mark>");
}
function clearFormat() {
  document.execCommand("removeFormat"); document.execCommand("unlink");
  const s = getSelection(); if (s.rangeCount) { const r = s.getRangeAt(0); EDT.querySelectorAll("mark,u,s,strike,sub,sup").forEach((e) => { if (r.intersectsNode(e)) e.replaceWith(...e.childNodes); }); }
  blocksIn().forEach((b) => b.removeAttribute("class"));
  fire();
}
function link() {
  const s = getSelection(), collapsed = !s.rangeCount || s.isCollapsed;
  let u = prompt("Link address (for example https://example.com)"); if (!u) return;
  u = u.trim(); if (!/^(https?:|mailto:)/i.test(u)) u = "https://" + u;
  restore();
  if (collapsed) document.execCommand("insertHTML", false, `<a href="${esc(u)}">${esc(u)}</a>&nbsp;`);
  else document.execCommand("createLink", false, u);
}
function tableOp(op) {
  const c = cellOf(); if (!c) return;
  const tr = c.parentNode, table = c.closest("table"), idx = c.cellIndex, mk = (t) => { const e = document.createElement(t); e.innerHTML = t === "th" ? "Heading" : "&nbsp;"; return e; };
  if (op === "addRow") {
    const nr = document.createElement("tr"); for (let i = 0; i < tr.cells.length; i++) nr.append(mk("td"));
    if (tr.parentNode.tagName === "THEAD") { const tb = table.tBodies[0] || table.appendChild(document.createElement("tbody")); tb.prepend(nr); } else tr.after(nr);
  } else if (op === "addCol") {
    [...table.rows].forEach((r) => { const ref = r.cells[idx], n = mk(r.parentNode.tagName === "THEAD" ? "th" : "td"); if (ref) ref.after(n); else r.append(n); });
  } else if (op === "delRow") {
    if (tr.parentNode.tagName === "THEAD") return say("The heading row cannot be deleted. Use Delete table instead.", true);
    tr.remove(); if (!table.tBodies[0] || !table.tBodies[0].rows.length) op = "delTable";
  } else if (op === "delCol") {
    [...table.rows].forEach((r) => r.cells[idx] && r.cells[idx].remove()); if (!table.rows[0] || !table.rows[0].cells.length) op = "delTable";
  }
  if (op === "delTable") { if (!confirm("Delete this whole table?")) return; table.remove(); if (!EDT.textContent.trim() && !EDT.querySelector("img,iframe")) EDT.innerHTML = "<p><br></p>"; }
  fire(); syncTools();
}

// mousedown is blocked on buttons so the text selection is not lost (the dropdown needs its normal behaviour)
TBAR.addEventListener("mousedown", (e) => { if (!e.target.closest("select")) e.preventDefault(); });
TTAB.addEventListener("mousedown", (e) => e.preventDefault());
$("#blockFmt").addEventListener("change", (e) => {
  restore();
  const keep = blocksIn().map((b) => [...b.classList].find((c) => ALIGN.has(c)) || "").find(Boolean) || ""; // keep the alignment when the style changes
  document.execCommand("formatBlock", false, "<" + e.target.value + ">");
  if (keep) blocksIn().forEach((b) => b.classList.add(keep));
  fire();
});
TTAB.addEventListener("click", (e) => { const b = e.target.closest("button[data-t]"); if (b) { restore(); tableOp(b.dataset.t); } });

function setFull(on) { $("#edWrap").classList.toggle("full", on); document.body.classList.toggle("noscroll", on); const b = TBAR.querySelector('[data-c="fullscreen"]'); b.setAttribute("aria-pressed", on); if (on) EDT.focus(); }
addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("#edWrap").classList.contains("full")) setFull(false);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && document.activeElement === EDT) { e.preventDefault(); link(); }
});

TBAR.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const c = b.dataset.c;
  if (c === "fullscreen") return setFull(!$("#edWrap").classList.contains("full"));
  const s = getSelection(), r = s.rangeCount && EDT.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : saved;
  if (r) saved = r;
  restore();
  if (c === "table") {
    const v = prompt("Table size: columns x rows (example 3x4)", "3x4"), m = v && v.match(/^\s*(\d{1,2})\s*[x\u00d7]\s*(\d{1,2})\s*$/i);
    if (!m) return;
    const nc = Math.min(+m[1], 8), nr = Math.min(+m[2], 30);
    const row = (t) => "<tr>" + Array.from({ length: nc }, () => `<${t}>${t === "th" ? "Heading" : "&nbsp;"}</${t}>`).join("") + "</tr>";
    restore();
    document.execCommand("insertHTML", false, `<table><thead>${row("th")}</thead><tbody>${Array.from({ length: nr }, () => row("td")).join("")}</tbody></table><p><br></p>`);
    return;
  }
  if (c.startsWith("media-")) {
    const k = c.slice(6);
    if (k === "image") return openImgDlg(null);
    const u = prompt(k === "video" ? "Paste the YouTube video link" : "Paste the Google Drive link (shared as 'Anyone with the link')"); if (!u) return;
    const src = k === "video" ? ytEmbed(u) : k === "image" ? (driveId(u) ? imgSrc(u) : "") : pdfEmbed(u);
    const alt = k === "image" && src ? (prompt("Describe the image in one sentence (for visually impaired readers and search engines)") || "").slice(0, 200) : "";
    if (!src) return say("That link is not valid. Use a " + (k === "video" ? "YouTube" : "Google Drive file") + " link.", true);
    restore();
    let fig = "";
    if (k === "image") {
      const credit = (prompt("Image credit shown in the corner (optional, example: Reuters)") || "").trim().slice(0, 60);
      const cap = (prompt("Caption shown below the image (optional)") || "").trim().slice(0, 220);
      fig = `<figure><img src="${src}" alt="${esc(alt)}">${credit ? `<cite>${esc(credit)}</cite>` : ""}${cap ? `<figcaption>${esc(cap)}</figcaption>` : ""}</figure><p><br></p>`;
    }
    restore();
    document.execCommand("insertHTML", false, k === "image" ? fig : `<iframe src="${src}"></iframe><p><br></p>`);
    return;
  }
  if (c === "link") return link();
  if (c === "mark") return toggleMark();
  if (c === "clear") return clearFormat();
  if (c.startsWith("align-")) return setAlign({ l: "", c: "ta-c", r: "ta-r", j: "ta-j" }[c.slice(6)]);
  document.execCommand(c, false, null);
  syncTools();
});

// ---- Image dialog: link, alt text, credit and caption (insert new, or tap an image in the editor to edit it) ----
let imgTarget = null;
const dlg = $("#imgDlg");
function openImgDlg(target) {
  imgTarget = target;
  const im = target && (target.tagName === "IMG" ? target : target.querySelector("img"));
  $("#imgUrl").value = im ? im.getAttribute("src") || "" : "";
  $("#imgAlt").value = im ? im.getAttribute("alt") || "" : "";
  $("#imgCredit").value = target && target.querySelector ? (target.querySelector("cite") || {}).textContent || "" : "";
  $("#imgCap").value = target && target.querySelector ? (target.querySelector("figcaption") || {}).textContent || "" : "";
  $("#imgDlgT").textContent = target ? "Edit image" : "Insert image";
  $("#imgOk").textContent = target ? "Save image" : "Insert image";
  $("#imgDel").hidden = !target; $("#imgErr").hidden = true;
  dlg.hidden = false; document.body.classList.add("noscroll"); $(target ? "#imgCredit" : "#imgUrl").focus();
}
function closeImgDlg() { dlg.hidden = true; document.body.classList.toggle("noscroll", $("#edWrap").classList.contains("full")); imgTarget = null; }
$("#imgCancel").addEventListener("click", closeImgDlg);
dlg.addEventListener("mousedown", (e) => { if (e.target === dlg) closeImgDlg(); });
addEventListener("keydown", (e) => { if (e.key === "Escape" && !dlg.hidden) closeImgDlg(); });
$("#imgDel").addEventListener("click", () => { if (imgTarget && confirm("Remove this image from the article?")) { imgTarget.remove(); fire(); closeImgDlg(); } });
$("#imgForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const u = $("#imgUrl").value.trim(), err = (m) => { $("#imgErr").textContent = m; $("#imgErr").hidden = false; };
  if (!isImageLink(u)) return err("Please paste a Google Drive or GitHub image link, or a direct link to a .jpg, .png or .webp file.");
  const fig = document.createElement("figure"), im = document.createElement("img");
  im.src = imgSrc(u); im.alt = $("#imgAlt").value.trim().slice(0, 200); fig.append(im);
  const credit = $("#imgCredit").value.trim().slice(0, 60), cap = $("#imgCap").value.trim().slice(0, 220);
  if (credit) { const c = document.createElement("cite"); c.textContent = credit; fig.append(c); }
  if (cap) { const f = document.createElement("figcaption"); f.textContent = cap; fig.append(f); }
  if (imgTarget) { imgTarget.replaceWith(fig); fire(); }
  else { restore(); document.execCommand("insertHTML", false, fig.outerHTML + "<p><br></p>"); }
  closeImgDlg();
});
EDT.addEventListener("click", (e) => { const im = e.target.closest("img"); if (im && EDT.contains(im)) { e.preventDefault(); openImgDlg(im.closest("figure") || im); } });

// Live word count and reading time
function updateCount() {
  const w = EDT.textContent.trim().split(/\s+/).filter(Boolean).length;
  $("#edCount").textContent = w.toLocaleString("en") + (w === 1 ? " word" : " words") + " \u00b7 " + Math.max(1, Math.ceil(w / 200)) + " min read";
}
new MutationObserver(updateCount).observe(EDT, { childList: true, subtree: true, characterData: true });
updateCount();
// Paste as plain text (avoids messy formatting from Word / web pages)
$("#ed").addEventListener("paste", (e) => {
  e.preventDefault();
  const t = e.clipboardData.getData("text/plain").split(/\n+/).filter((x) => x.trim()).map((x) => `<p>${esc(x)}</p>`).join("");
  document.execCommand("insertHTML", false, t);
});

$("#form").addEventListener("submit", async (e) => {
  e.preventDefault(); say("");
  const status = $("#status").value, day = $("#date").value;
  let slug = $("#slug").value.trim();
  if (!slug && !editing) slug = $("#slug").value = stamp();
  if ($("#category").value === CUSTOM) return say("Please type your own topic, or choose one from the list.", true);
  if ($("#region").value === CUSTOM) return say("Please type your own region, or choose one from the list.", true);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return say("The slug may contain only lowercase English letters, numbers and hyphens (example: indo-pacific-balance).", true);
  const alias = $("#alias").value.trim().toLowerCase();
  if (alias && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(alias)) return say("The short share link may contain only lowercase English letters, numbers and hyphens (example: social-media-politics).", true);
  if (alias && items.some((x) => x.id !== (editing || slug) && (x.id === alias || x.alias === alias))) return say("This short share link is already used by another article. Please choose a different one.", true);
  if (!$("#ed").textContent.trim()) return say("Please write the article content.", true);
  const cover = $("#cover").value.trim(), vid = $("#video").value.trim(), pdf = $("#pdf").value.trim();
  if (/drive\.google\.com/.test(cover) && !driveId(cover)) return say("The cover image link must be a Google Drive file link (not a folder).", true);
  if (cover && !isImageLink(cover)) return say("The cover image link is not a picture. Use a Google Drive or GitHub image link, or a direct link to a .jpg, .png or .webp file.", true);
  if (vid && !ytId(vid)) return say("The video link must be a valid YouTube link.", true);
  if (pdf && !isFileLink(pdf)) return say("The PDF link must be a Google Drive or GitHub link.", true);
  const data = {
    title: $("#title").value.trim(), slug, alias, subtitle: $("#subtitle").value.trim(), category: $("#category").value.trim(), region: $("#region").value, type: $("#atype").value, confidence: $("#confidence").value, series: $("#series").value.trim(), actors: getActors(),
    tags: $("#tags").value.split(",").map((t) => t.trim()).filter(Boolean), coverImage: cover, videoLink: vid, pdfLink: pdf,
    excerpt: $("#excerpt").value.trim(), content: clean($("#ed").innerHTML), status,
    featured: $("#featured").checked, startHere: $("#startHere").checked, coverAlt: $("#coverAlt").value.trim(), coverCredit: $("#coverCredit").value.trim(), coverCaption: $("#coverCaption").value.trim(), takeaways: $("#take").value.split("\n").map((t) => t.trim()).filter(Boolean).slice(0, 6), references: $("#refs").value.split("\n").map((t) => t.trim()).filter(Boolean).slice(0, 50),
    publishedAt: day ? Timestamp.fromDate(new Date(day + "T00:00:00")) : status === "published" ? Timestamp.now() : null,
    updatedAt: serverTimestamp()
  };
  try {
    if (editing) await updateDoc(doc(db, "articles", editing), data);
    else {
      if ((await getDoc(doc(db, "articles", slug))).exists()) return say("An article with this slug already exists. Please change the slug.", true);
      await setDoc(doc(db, "articles", slug), { ...data, createdAt: serverTimestamp() });
    }
    clearDraft(); await loadList(); say(status === "published" ? "Saved and published." : "Saved as draft.");
  } catch (err) { say("Could not save. Check your connection and try again.", true); }
});

// ---------- Videos and Maps & Reports (simple lists, each with a small form) ----------
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const KINDS = {
  videos: {
    fields: [
      { k: "title", l: "Video title", req: true },
      { k: "url", l: "YouTube video link", req: true, ph: "https://www.youtube.com/watch?v=..." }
    ],
    check: (d) => (ytId(d.url) ? "" : "The video link must be a valid YouTube link."),
    sub: () => "YouTube"
  },
  resources: {
    fields: [
      { k: "type", l: "Type", sel: ["Map", "Infographic", "Podcast", "Book", "Report"] },
      { k: "title", l: "Title", req: true },
      { k: "description", l: "Short description", area: true },
      { k: "image", l: "Image or cover art (Google Drive or GitHub link)", ph: "Google Drive or GitHub link of the image", hint: "A Drive file must be shared as &ldquo;Anyone with the link&rdquo;." },
      { k: "link", l: "Link (podcast page, PDF or website)", ph: "https://... or a Google Drive PDF link" }
    ],
    check: (d) => d.image && !isImageLink(d.image) ? "The image link is not a picture. Use a Google Drive or GitHub image link, or a direct link to a .jpg, .png or .webp file."
      : /drive\.google\.com/.test(d.image) && !driveId(d.image) ? "The image link must be a Google Drive file link (not a folder)."
      : d.link && !/^https?:\/\//i.test(d.link) ? "The PDF or website link must start with https://" : "",
    sub: (d) => d.type || "Item"
  }
};
KINDS.publications = {
  fields: [
    { k: "type", l: "Type", sel: ["Research report", "Policy brief", "Research paper", "Journal article", "Conference paper", "Essay", "Ongoing project", "Other"] },
    { k: "title", l: "Title", req: true },
    { k: "authors", l: "Authors (optional)", ph: "example: Hasanur Rahman" },
    { k: "venue", l: "Journal, outlet or institution (optional)" },
    { k: "year", l: "Year (optional)", ph: "example: 2026" },
    { k: "description", l: "Short abstract or description (optional)", area: true },
    { k: "link", l: "Link (Google Drive PDF or website, optional)", ph: "https://...", hint: "For a Drive PDF, share it as &ldquo;Anyone with the link&rdquo;." }
  ],
  check: (d) => d.year && !/^\d{4}$/.test(d.year) ? "The year must have 4 digits, for example 2026."
    : /drive\.google\.com/.test(d.link) && !driveId(d.link) ? "The link must be a Google Drive file link (not a folder)."
    : d.link && !/^https?:\/\//i.test(d.link) ? "The link must start with https://" : "",
  sub: (d) => (d.type || "Publication") + (d.year ? " \u00b7 " + d.year : "")
};
KINDS.glossary = {
  fields: [
    { k: "title", l: "Term", req: true, ph: "example: Deterrence" },
    { k: "description", l: "Definition", area: true, req: true }
  ],
  check: (d) => (d.description ? "" : "Please write the definition."),
  sub: () => "Glossary term"
};
const rows2 = { videos: [], resources: [], publications: [], glossary: [] }, editing2 = {};

function tab(n) {
  ["articles", "videos", "resources", "publications", "glossary", "settings"].forEach((x) => ($("#p" + cap(x)).hidden = x !== n));
  document.querySelectorAll("#tabs button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.tab === n));
  if (n === "articles") loadList(); else if (n === "settings") { show("dash"); loadSettings(); } else { show("dash"); loadKind(n); }
}

async function loadKind(k) {
  $("#l" + cap(k)).innerHTML = `<p class="empty">Loading&hellip;</p>`;
  try {
    rows2[k] = (await getDocs(collection(db, k))).docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => ms(b.createdAt) - ms(a.createdAt));
    drawKind(k);
  } catch (e) {
    $("#l" + cap(k)).innerHTML = "";
    say(e.code === "permission-denied" ? "Access denied. Publish the updated Firestore rules (see README) and try again." : "Could not load. Please refresh and try again.", true);
  }
}

function drawKind(k) {
  const arr = rows2[k], K = KINDS[k];
  $("#l" + cap(k)).innerHTML = arr.length
    ? `<ul class="rows">${arr.map((x) => `<li class="row"><div><strong>${esc(x.title)}</strong><span class="meta">${esc(K.sub(x))} &middot; ${x.status === "published" ? "Published" : "Draft"}</span></div>
        <div class="acts"><button class="abtn sm" data-a="edit" data-id="${esc(x.id)}">Edit</button>
        <button class="abtn sm light" data-a="toggle" data-id="${esc(x.id)}">${x.status === "published" ? "Unpublish" : "Publish"}</button>
        <button class="abtn sm danger" data-a="del" data-id="${esc(x.id)}">Delete</button></div></li>`).join("")}</ul>`
    : `<p class="empty">None yet.</p>`;
}

function openForm(k, it) {
  const f = $("#f" + cap(k)), id = (x) => `${k}_${x.k}`;
  editing2[k] = it ? it.id : null;
  f.innerHTML = KINDS[k].fields.map((x) => {
    const v = it ? it[x.k] || "" : "";
    return `<label for="${id(x)}">${x.l}</label>` + (x.sel
      ? `<select id="${id(x)}">${x.sel.map((o) => `<option${v === o ? " selected" : ""}>${o}</option>`).join("")}</select>`
      : x.area ? `<textarea id="${id(x)}" rows="3">${esc(v)}</textarea>`
      : `<input id="${id(x)}" type="text" placeholder="${esc(x.ph || "")}" value="${esc(v)}"${x.req ? " required" : ""}>`) + (x.hint ? `<p class="hint">${x.hint}</p>` : "");
  }).join("") + `<label for="${k}_status">Status</label>
    <select id="${k}_status"><option value="draft">Draft (not public)</option><option value="published">Published (public)</option></select>
    <div class="acts"><button class="abtn" type="submit">Save</button><button class="abtn light" type="button" data-cancel="1">Cancel</button></div>`;
  $(`#${k}_status`).value = it ? it.status : "published";
  f.hidden = false; f.scrollIntoView({ behavior: "smooth", block: "start" });
}

document.querySelectorAll("#tabs button").forEach((b) => b.addEventListener("click", () => { say(""); tab(b.dataset.tab); }));

["videos", "resources", "publications", "glossary"].forEach((k) => {
  const panel = $("#p" + cap(k)), form = $("#f" + cap(k));
  panel.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.add) { say(""); return openForm(k, null); }
    if (b.dataset.cancel) { form.hidden = true; return; }
    const it = rows2[k].find((x) => x.id === b.dataset.id); if (!it) return;
    if (b.dataset.a === "edit") return openForm(k, it);
    say("");
    try {
      if (b.dataset.a === "toggle") { await updateDoc(doc(db, k, it.id), { status: it.status === "published" ? "draft" : "published", updatedAt: serverTimestamp() }); say(it.status === "published" ? "Unpublished. It is now a draft." : "Published."); }
      else if (b.dataset.a === "del") { if (!confirm(`Delete "${it.title}" permanently? This cannot be undone.`)) return; await deleteDoc(doc(db, k, it.id)); say("Deleted."); }
      loadKind(k);
    } catch (err) { say("The action failed. Check your connection and try again.", true); }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); say("");
    const d = {}; KINDS[k].fields.forEach((x) => (d[x.k] = $(`#${k}_${x.k}`).value.trim()));
    const err = KINDS[k].check(d); if (err) return say(err, true);
    d.status = $(`#${k}_status`).value; d.updatedAt = serverTimestamp();
    try {
      if (editing2[k]) await updateDoc(doc(db, k, editing2[k]), d);
      else await addDoc(collection(db, k), { ...d, createdAt: serverTimestamp() });
      form.hidden = true; await loadKind(k); say("Saved.");
    } catch (err2) { say("Could not save. Check your connection and try again.", true); }
  });
});

// ---------- Autosave in this browser + warning before leaving ----------
let dirty = false, saveTimer;
const FIELDS = ["title", "subtitle", "slug", "alias", "category", "region", "atype", "confidence", "series", "coverAlt", "coverCredit", "coverCaption", "tags", "cover", "excerpt", "video", "pdf", "refs", "take", "date", "status"];
const draftKey = () => "draft:" + (editing || "new");
function clearDraft() { dirty = false; try { localStorage.removeItem(draftKey()); } catch (e) {} }
function restoreDraft() {
  try {
    const raw = localStorage.getItem(draftKey()); if (!raw) return;
    const o = JSON.parse(raw);
    if (!confirm("An unsaved draft from " + new Date(o.t).toLocaleString("en-GB") + " was found in this browser. Restore it?")) { localStorage.removeItem(draftKey()); return; }
    FIELDS.forEach((f) => { if (o[f] !== undefined) $("#" + f).value = o[f]; });
    setCustomSel("category", o.category); setCustomSel("region", o.region);
    $("#featured").checked = !!o.featured; $("#startHere").checked = !!o.start; setActors(o.actors || []); $("#ed").innerHTML = clean(o.content || ""); slugTouched = true; dirty = true;
  } catch (e) {}
}
$("#form").addEventListener("input", () => {
  dirty = true; clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { const o = { t: Date.now(), featured: $("#featured").checked, start: $("#startHere").checked, content: $("#ed").innerHTML }; FIELDS.forEach((f) => (o[f] = $("#" + f).value)); o.actors = getActors(); localStorage.setItem(draftKey(), JSON.stringify(o)); } catch (e) {}
  }, 800);
});
window.addEventListener("beforeunload", (e) => { if (dirty && !$("#editor").hidden) { e.preventDefault(); e.returnValue = ""; } });

// ---------- Preview (exactly how the article will look on the website) ----------
$("#preview").addEventListener("click", () => {
  const day = $("#date").value || isoDay(new Date()), ve = ytEmbed($("#video").value), pdf = $("#pdf").value.trim();
  $("#pvMeta").textContent = ($("#category").value.trim() || "Category") + " \u00b7 " + new Date(day + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  $("#pvTitle").textContent = $("#title").value.trim() || "Untitled"; $("#pvSub").textContent = $("#subtitle").value.trim();
  const cover = $("#cover").value.trim();
  $("#pvCover").innerHTML = cover ? `<div class="cov"><img class="rimg" src="${esc(imgSrc(cover))}" alt="${esc($("#coverAlt").value)}">` + ($("#coverCredit").value.trim() ? `<span class="ctag">${esc($("#coverCredit").value.trim())}</span>` : "") + `</div>` + ($("#coverCaption").value.trim() ? `<figcaption class="cap">${esc($("#coverCaption").value.trim())}</figcaption>` : "") : "";
  $("#pvTake").innerHTML = takeawaysHtml($("#take").value.split("\n").map((t) => t.trim()).filter(Boolean));
  $("#pvBody").innerHTML = clean($("#ed").innerHTML);
  $("#pvMedia").innerHTML = (ve ? `<div class="media"><iframe src="${esc(ve)}" title="Video" allowfullscreen></iframe></div>` : "") + (pdf ? `<p><a class="abtn light" href="${esc(pdfView(pdf))}" target="_blank" rel="noopener noreferrer">Open PDF</a></p>` : "");
  $("#pvRefs").innerHTML = refsHtml($("#refs").value.split("\n").map((t) => t.trim()).filter(Boolean));
  $("#pv").hidden = false; $("#pv").scrollTop = 0; document.body.style.overflow = "hidden";
});
$("#pvClose").addEventListener("click", () => { $("#pv").hidden = true; document.body.style.overflow = ""; });

// ---------- Site Settings (Firestore: settings/site) ----------
const SOCIALS = [["x", "X (Twitter)"], ["facebook", "Facebook"], ["linkedin", "LinkedIn"], ["instagram", "Instagram"], ["youtube", "YouTube"]];

const PROFILE = [["cv", "CV (Google Drive PDF link)"], ["statement", "Research statement (Google Drive PDF link)"], ["orcid", "ORCID profile link"], ["scholar", "Google Scholar profile link"], ["researchgate", "ResearchGate profile link"], ["academia", "Academia.edu profile link"]];
$("#s_profile").innerHTML = PROFILE.map(([k, l]) => `<label for="p_${k}">${l}</label><input id="p_${k}" type="text" placeholder="https://...">`).join("");

async function loadSettings() {
  try {
    const s = await getDoc(doc(db, "settings", "site"));
    const dflt = { email: SITE.email, social: Object.fromEntries(SOCIALS.map(([k, n]) => [k, SITE.social[n] || ""])) };
    const d = s.exists() ? s.data() : dflt;
    $("#s_email").value = d.email || "";
    SOCIALS.forEach(([k]) => ($("#s_" + k).value = (d.social || {})[k] || ""));
    $("#s_lead").value = d.aboutLead || ""; $("#s_about").value = d.aboutText || "";
    $("#s_photo").value = d.photo || ""; $("#s_bio").value = d.bio || ""; $("#s_news").value = d.newsletter || "";
    PROFILE.forEach(([k]) => ($("#p_" + k).value = (d.profile || {})[k] || ""));
  } catch (e) { say(e.code === "permission-denied" ? "Access denied. Publish the updated Firestore rules (see README)." : "Could not load settings.", true); }
}
$("#fSettings").addEventListener("submit", async (e) => {
  e.preventDefault(); say("");
  const social = {};
  for (const [k, n] of SOCIALS) { const v = $("#s_" + k).value.trim(); if (v && !/^https:\/\//i.test(v)) return say(n + " link must start with https://", true); social[k] = v; }
  const profile = {};
  for (const [k, l] of PROFILE) {
    const v = $("#p_" + k).value.trim();
    if (v && !/^https:\/\//i.test(v)) return say(l.split(" (")[0] + " must start with https://", true);
    if (/drive\.google\.com/.test(v) && !driveId(v)) return say(l.split(" (")[0] + " must be a Google Drive file link (not a folder).", true);
    profile[k] = v;
  }
  const photo = $("#s_photo").value.trim(), news = $("#s_news").value.trim();
  if (photo && !isImageLink(photo)) return say("The photo must be a Google Drive or GitHub image link, or a direct link to a .jpg, .png or .webp file.", true);
  if (news && !/^https:\/\//i.test(news)) return say("The newsletter link must start with https://", true);
  try {
    await setDoc(doc(db, "settings", "site"), { email: $("#s_email").value.trim(), social, photo, bio: $("#s_bio").value.trim(), profile, newsletter: news, aboutLead: $("#s_lead").value.trim(), aboutText: $("#s_about").value.trim(), updatedAt: serverTimestamp() });
    say("Settings saved. The website shows them within a minute.");
  } catch (err) { say("Could not save settings. Check your connection and the Firestore rules.", true); }
});

// ---------- Backup: download everything as one file ----------
const conv = (x) => (x && typeof x.toDate === "function" ? x.toDate().toISOString() : Array.isArray(x) ? x.map(conv) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, conv(v)])) : x);
$("#backup").addEventListener("click", async () => {
  say("");
  try {
    const out = { exportedAt: new Date().toISOString() };
    for (const c of ["articles", "videos", "resources", "publications", "glossary"]) out[c] = (await getDocs(collection(db, c))).docs.map((d) => ({ id: d.id, ...d.data() }));
    const s = await getDoc(doc(db, "settings", "site")); out.settings = s.exists() ? s.data() : null;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(conv(out), null, 2)], { type: "application/json" }));
    a.download = "backup-" + isoDay(new Date()) + ".json"; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    say("Backup downloaded. Keep the file safe (for example in Google Drive).");
  } catch (err) { say("Backup failed. Check your connection and try again.", true); }
});

// ---------- Topic / Region / Type dropdowns (lists live in articles.js) ----------
const fillSel = (id, arr, blank) => { $("#" + id).innerHTML = `<option value="">${blank}</option>` + arr.map((v) => `<option>${esc(v)}</option>`).join(""); };
function setSel(id, v) { const s = $("#" + id); if (v && ![...s.options].some((o) => o.value === v)) s.add(new Option(v, v)); s.value = v || ""; }
fillSel("category", TOPICS, "Choose a topic\u2026"); fillSel("region", REGIONS, "Not specified"); fillSel("atype", TYPES, "Not specified"); fillSel("confidence", CONFIDENCE, "Not specified");

// ---------- Topic and Region: choose from the list, or pick "Other" and type your own ----------
const CUSTOM = "__custom";
function makeCustom(id) {
  const s = $("#" + id), box = $("#" + id + "Custom");
  s.add(new Option("Other (type your own)\u2026", CUSTOM));
  const dyn = () => s.querySelectorAll("option[data-c]").forEach((o) => o.remove());
  box.addEventListener("input", () => {
    dyn(); const v = box.value.trim();
    if (v) { const o = new Option(v, v); o.dataset.c = "1"; s.insertBefore(o, s.querySelector(`option[value="${CUSTOM}"]`)); s.value = v; } else s.value = CUSTOM;
  });
  s.addEventListener("change", () => {
    if (s.value === CUSTOM) { box.hidden = false; box.focus(); }
    else { dyn(); box.value = ""; box.hidden = true; }
  });
}
function setCustomSel(id, v) {
  const s = $("#" + id), box = $("#" + id + "Custom");
  s.querySelectorAll("option[data-c]").forEach((o) => o.remove());
  if (!v || v === CUSTOM) { s.value = ""; box.value = ""; box.hidden = true; return; }
  if ([...s.options].some((o) => o.value === v)) { s.value = v; box.value = ""; box.hidden = true; return; }
  const o = new Option(v, v); o.dataset.c = "1"; s.insertBefore(o, s.querySelector(`option[value="${CUSTOM}"]`)); s.value = v; box.value = v; box.hidden = false;
}
makeCustom("category"); makeCustom("region");

// ---------- Countries & actors: type any name (suggestions help, but anything can be added) ----------
$("#actorList").innerHTML = ACTORS.map((v) => `<option value="${esc(v)}">`).join("");
let actorList = [];
const canon = (v) => ACTORS.find((x) => x.toLowerCase() === v.toLowerCase()) || v;
function renderChips() {
  $("#actorChips").innerHTML = actorList.map((v, i) => `<span class="tchip">${esc(v)}<button type="button" data-i="${i}" aria-label="Remove ${esc(v)}">&times;</button></span>`).join("");
}
function addActors(str) {
  let changed = false;
  String(str).split(/[,;\n]/).map((t) => t.trim().replace(/\s+/g, " ").slice(0, 40)).filter(Boolean).forEach((t) => {
    const v = canon(t);
    if (actorList.length < 30 && !actorList.some((x) => x.toLowerCase() === v.toLowerCase())) { actorList.push(v); changed = true; }
  });
  if (changed) { renderChips(); $("#form").dispatchEvent(new Event("input", { bubbles: true })); }
}
const actorIn = $("#actorIn");
actorIn.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === ",") { e.preventDefault(); addActors(actorIn.value); actorIn.value = ""; }
  else if (e.key === "Backspace" && !actorIn.value && actorList.length) { actorList.pop(); renderChips(); }
});
actorIn.addEventListener("input", () => { if (/[,;]$/.test(actorIn.value) || (actorIn.inputType === "insertReplacementText")) { addActors(actorIn.value); actorIn.value = ""; } });
actorIn.addEventListener("change", () => { if (actorIn.value.trim()) { addActors(actorIn.value); actorIn.value = ""; } });
actorIn.addEventListener("blur", () => { if (actorIn.value.trim()) { addActors(actorIn.value); actorIn.value = ""; } });
$("#actorChips").addEventListener("click", (e) => { const b = e.target.closest("button[data-i]"); if (!b) return; actorList.splice(+b.dataset.i, 1); renderChips(); $("#form").dispatchEvent(new Event("input", { bubbles: true })); });
$("#actorBox").addEventListener("click", (e) => { if (e.target === e.currentTarget) actorIn.focus(); });
const getActors = () => { addActors(actorIn.value); actorIn.value = ""; return [...actorList]; };
function setActors(vals) { actorList = [...new Set((vals || []).map((v) => String(v).trim()).filter(Boolean))]; actorIn.value = ""; renderChips(); }
