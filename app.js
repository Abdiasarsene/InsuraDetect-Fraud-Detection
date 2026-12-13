/* InsuraDetect : interface connectée à l'API InsuraFraud */
const DEFAULT_CFG = { apiUrl: "https://insurafraud.onrender.com", timeout: 120, method: "both", topK: 8 };
const DEV_PASSWORD = "AbdiasRodrigue4525";
const PAGES = ["apercu", "analyse", "resultat", "shap", "parametres"];
const RISK = {
  FAIBLE: { l: "Risque faible", c: "#2e9e4f" },
  MODERE: { l: "Risque modéré", c: "#f08a1c" },
  ELEVE: { l: "Risque élevé", c: "#d62d2d" },
};
const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* stockage indisponible */ } },
};
let CFG = { ...DEFAULT_CFG, ...store.get("insura-config", {}) };
const S = { last: null, explain: null, session: [], pdf: null, method: CFG.method };

/* ---------- Thème ---------- */
function setTheme(t) {
  document.documentElement.setAttribute("data-theme", t);
  $("theme").textContent = t === "dark" ? "☀️ Mode clair" : "🌙 Mode sombre";
  try { localStorage.setItem("insura-theme", t); } catch (e) { /* ignoré */ }
}
(function () {
  let t = null; try { t = localStorage.getItem("insura-theme"); } catch (e) { /* ignoré */ }
  setTheme(t || (matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light"));
})();
$("theme").onclick = () => setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");

/* ---------- Appels à l'API ---------- */
class ApiError extends Error {
  constructor(message, status = 0, code = "", details = {}) { super(message); this.status = status; this.code = code; this.details = details; }
}
async function api(path, { method = "GET", json, form, timeout = CFG.timeout } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout * 1000);
  try {
    const res = await fetch(CFG.apiUrl.replace(/\/+$/, "") + path, {
      method, signal: ctrl.signal, body: json ? JSON.stringify(json) : form,
      headers: json ? { "Content-Type": "application/json" } : undefined,
    });
    if (!res.ok) {
      let err = null; try { err = (await res.json()).error; } catch (e) { /* corps non JSON */ }
      throw new ApiError(err?.message || `Erreur ${res.status} de l’API.`, res.status, err?.code || "", err?.details || {});
    }
    return res;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    if (e.name === "AbortError") throw new ApiError("Délai dépassé : l’API met trop de temps à répondre. Réessayez dans un instant.", 0, "timeout");
    throw new ApiError("Impossible de joindre l’API. Vérifiez l’URL, votre connexion et que l’adresse de cette interface est autorisée côté API (CORS_ORIGINS).", 0, "network");
  } finally { clearTimeout(timer); }
}
const apiJson = async (path, opts) => (await api(path, opts)).json();

function setApiState(state, text) {
  const el = $("apiState"); el.className = "apistate " + state; el.querySelector("span").textContent = text;
}
async function pingApi() {
  setApiState("wait", "API : réveil en cours…");
  try { await api("/health", { timeout: 90 }); setApiState("ok", "API : connectée"); return true; }
  catch (e) { setApiState("ko", "API : hors ligne"); return false; }
}

/* ---------- Utilitaires d'affichage ---------- */
const fmtMoney = (v) => v == null ? null : new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(v);
const fmtDate = (v) => v ? new Date(v + "T00:00:00").toLocaleDateString("fr-FR") : null;
const cap = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : null;
const badge = (label) => `<span class="badge" style="background:${RISK[label].c}">${RISK[label].l}</span>`;
function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 3500);
}
function showBanner(id, html, kind) { const b = $(id); b.className = "banner " + (kind || ""); b.innerHTML = html; b.hidden = !html; }
function errorHtml(e) {
  const reason = e.details?.reason ? `<small>Détail : ${esc(e.details.reason)}</small>` : "";
  if (e.code === "model_not_ready") return `Le service d’analyse démarre ou le modèle n’est pas encore chargé. Réessayez dans un instant.${reason}`;
  return esc(e.message) + reason;
}

/* ---------- Navigation ---------- */
function route() {
  let h = location.hash.slice(1); if (!PAGES.includes(h)) h = "apercu";
  PAGES.forEach((p) => $(p).classList.toggle("on", p === h));
  document.querySelectorAll("aside a").forEach((a) => a.classList.toggle("on", a.dataset.p === h));
  if (h === "apercu") loadDashboard();
}
addEventListener("hashchange", route);

/* ---------- Vue d'ensemble ---------- */
function localSummary() {
  const by = { FAIBLE: 0, MODERE: 0, ELEVE: 0 };
  S.session.forEach((s) => by[s.predicted_label]++);
  const attention = S.session.filter((s) => s.predicted_label !== "FAIBLE")
    .sort((a, b) => (a.predicted_label === "ELEVE" ? 0 : 1) - (b.predicted_label === "ELEVE" ? 0 : 1));
  return { total: S.session.length, by_risk: by, attention };
}
async function loadDashboard() {
  let d, note = "";
  try {
    d = await apiJson("/api/v1/dashboard/summary?limit=10", { timeout: 90 });
    if (d.database !== "ok") { note = d.database === "disabled" ? "La sauvegarde PostgreSQL est désactivée côté API : seuls les dossiers analysés pendant cette session sont comptés."
      : "La base PostgreSQL est momentanément indisponible : seuls les dossiers analysés pendant cette session sont comptés."; d = localSummary(); }
  } catch (e) { note = "API injoignable : " + esc(e.message); d = localSummary(); }
  showBanner("dashBanner", note, note ? "info" : "");
  $("kT").textContent = d.total; $("kH").textContent = d.by_risk.ELEVE; $("kM").textContent = d.by_risk.MODERE; $("kL").textContent = d.by_risk.FAIBLE;
  S.attention = d.attention;
  $("att").innerHTML = d.attention.length ? d.attention.map((a, i) => `<tr>
      <td>${esc(a.dossier_id || "—")}</td><td>${esc(a.sous_type || a.categorie || "—")}</td><td>${esc(a.region || "—")}</td>
      <td>${esc(fmtMoney(a.montant_declare) || "—")}</td><td>${badge(a.predicted_label)}</td><td>${esc(a.confidence)} %</td>
      <td><button class="rowbtn" data-i="${i}">Rapport PDF</button></td></tr>`).join("")
    : `<tr><td colspan="7" style="color:var(--mut)">Aucun dossier à surveiller pour le moment.</td></tr>`;
}
$("att").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-i]"); if (b) downloadReport(S.attention[+b.dataset.i].variables, b);
});

/* ---------- Téléversement et analyse ---------- */
const drop = $("drop"), fileInput = $("file");
drop.onclick = () => fileInput.click();
["dragover", "dragenter"].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.add("over"); }));
["dragleave", "drop"].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.remove("over"); }));
drop.addEventListener("drop", (e) => setFile(e.dataTransfer.files[0]));
fileInput.onchange = () => setFile(fileInput.files[0]);
function setFile(f) {
  showBanner("ferr", "");
  if (!f || (f.type !== "application/pdf" && !/\.pdf$/i.test(f.name))) {
    S.pdf = null; $("go").disabled = true; $("fname").textContent = "Aucun fichier sélectionné";
    if (f) showBanner("ferr", "Veuillez choisir un fichier PDF.", "err"); return;
  }
  S.pdf = f; $("fname").textContent = f.name; $("go").disabled = false;
}
const progressText = (ms) => {
  const s = Math.round(ms / 1000);
  if (s < 6) return `Analyse en cours… ${s} s`;
  if (s < 25) return `Extraction des variables et prédiction… ${s} s`;
  return `Le serveur était peut-être en veille, patientez encore un peu… ${s} s`;
};
$("go").onclick = async () => {
  if (!S.pdf) return;
  showBanner("ferr", ""); $("go").disabled = true;
  const t0 = Date.now(); $("prog").textContent = progressText(0);
  const tick = setInterval(() => { $("prog").textContent = progressText(Date.now() - t0); }, 1000);
  try {
    const fd = new FormData(); fd.append("file", S.pdf);
    const a = await apiJson(`/api/v1/analyze?top_k=${CFG.topK}`, { method: "POST", form: fd });
    setApiState("ok", "API : connectée");
    S.last = a; S.explain = a.explanation; S.method = CFG.method;
    S.session.unshift({ ...a.prediction, ...pickSummary(a.prediction), variables: a.prediction.variables });
    renderResult(a); renderExplain(); location.hash = "#resultat";
  } catch (e) {
    showBanner("ferr", errorHtml(e), "err");
    if (e.code === "network" || e.code === "timeout") setApiState("ko", "API : hors ligne");
  } finally { clearInterval(tick); $("prog").textContent = ""; $("go").disabled = false; }
};
function pickSummary(p) {
  const v = p.variables;
  return { dossier_id: v.id, sous_type: v.sous_type, categorie: v.categorie, region: v.region, montant_declare: v.montant_declare };
}

/* ---------- Résultat ---------- */
const FIELDS = [
  ["categorie", "Catégorie"], ["sous_type", "Sous-type"], ["region", "Région"], ["date_sinistre", "Date du sinistre", fmtDate],
  ["montant_declare", "Montant déclaré", fmtMoney], ["qualite_preuves", "Qualité des preuves", cap], ["plainte", "Plainte", cap],
  ["nb_anomalies", "Anomalies relevées"], ["risque_fraude", "Risque de fraude (expert)", cap], ["incertitude", "Incertitude", cap],
  ["score", "Score de l’expert", (v) => v + " / 100"], ["label", "Verdict de l’expert", (v) => RISK[v]?.l], ["mots", "Mots du rapport"], ["fichier", "Fichier"],
];
const PIECES = { plainte: "Plainte", photos: "Photos", devis: "Devis", factures: "Factures", temoignages: "Témoignages", rapports_techniques: "Rapports techniques" };
function renderResult(a) {
  const p = a.prediction, v = p.variables, label = p.predicted_label, c = p.color || RISK[label].c;
  $("rbody").style.display = "block";
  $("rsub").textContent = `Dossier ${v.id || "non identifié"} · ${v.fichier || ""}`;
  $("rCat").textContent = v.categorie || "—"; $("rAmt").textContent = fmtMoney(v.montant_declare) || "—";
  $("rSt").innerHTML = `<span class="badge" style="background:${c};font-size:15px">${esc(p.risk_level)}</span>`;
  $("rVars").innerHTML = FIELDS.map(([k, name, fmt]) => {
    const raw = v[k]; const val = raw == null || raw === "" ? null : (fmt ? fmt(raw) : raw);
    return `<div><span>${name}</span><b class="${val == null ? "na" : ""}">${val == null ? "non renseigné" : esc(val)}</b></div>`;
  }).join("");
  $("rPieces").innerHTML = (v.pieces_jointes || []).map((x) => `<span>${esc(PIECES[x] || x)}</span>`).join("");
  $("rMeta").textContent = a.extraction ? `${a.extraction.variables_found} variables trouvées (minimum requis : ${a.extraction.variables_required}) sur ${a.extraction.pages} page(s) · modèle ${p.model.name}` : `Modèle ${p.model.name}`;
  showBanner("rReview", p.requires_manual_review ? `<b>Validation humaine requise</b><small>${esc(p.review_reasons.join(" · "))}</small>` : "", "warn");
  const pr = p.probabilities;
  $("pie").style.background = `conic-gradient(${RISK.FAIBLE.c} 0 ${pr.FAIBLE}%, ${RISK.MODERE.c} ${pr.FAIBLE}% ${pr.FAIBLE + pr.MODERE}%, ${RISK.ELEVE.c} ${pr.FAIBLE + pr.MODERE}% 100%)`;
  $("leg").innerHTML = ["FAIBLE", "MODERE", "ELEVE"].map((k) => `<span><i style="background:${RISK[k].c}"></i>${RISK[k].l} : ${pr[k]}%</span>`).join("");
  [$("wr"), $("wv")].forEach((e) => e.setAttribute("fill", c));
  $("wr").setAttribute("y", 12);
  $("water").style.transition = "none"; $("water").style.transform = "translateY(240px)";
  requestAnimationFrame(() => requestAnimationFrame(() => {
    $("water").style.transition = "transform 1.2s ease"; $("water").style.transform = `translateY(${240 - (p.confidence / 100) * 225}px)`;
  }));
  $("bp").textContent = p.confidence + "%"; $("bl").textContent = p.risk_level; $("bl").style.background = c;
}

/* ---------- Explicabilité (POST /api/v1/explain) ---------- */
function bars(items) {
  if (!items || !items.length) return `<p class="note">Aucune contribution significative.</p>`;
  const m = Math.max(...items.map((i) => Math.abs(i.contribution))) || 1;
  return items.map((i) => {
    const w = Math.abs(i.contribution) / m * 50, up = i.contribution > 0;
    return `<div class="bar"><span title="${esc(i.feature)}">${esc(i.feature)}</span><div class="bt"><i style="background:${up ? "var(--high)" : "var(--low)"};width:${w}%;left:${up ? 50 : 50 - w}%"></i></div><span>${up ? "+" : ""}${i.contribution}</span></div>`;
  }).join("");
}
function renderExplain() {
  const x = S.explain, has = !!S.last;
  $("xEmpty").style.display = has ? "none" : "block"; $("xBody").style.display = has ? "block" : "none";
  if (!has || !x) return;
  const label = S.last.prediction.predicted_label;
  $("xsub").textContent = `Dossier ${S.last.prediction.variables.id || "non identifié"} · pourquoi « ${RISK[label].l} » ?`;
  $("shapBars").innerHTML = bars(x.shap); $("limeBars").innerHTML = bars(x.lime);
  $("xShapCard").style.display = S.method === "lime" ? "none" : ""; $("xLimeCard").style.display = S.method === "shap" ? "none" : "";
  document.querySelectorAll("#xMethod button").forEach((b) => b.classList.toggle("on", b.dataset.m === S.method));
  $("xTop").value = String(CFG.topK);
  showBanner("xWarn", x.warnings?.length ? x.warnings.map(esc).join("<br>") : "", "warn");
}
document.querySelectorAll("#xMethod button").forEach((b) => b.onclick = () => { S.method = b.dataset.m; refreshExplain(); });
$("xRefresh").onclick = refreshExplain;
async function refreshExplain() {
  if (!S.last) return;
  const btn = $("xRefresh"); btn.disabled = true; btn.textContent = "Calcul…";
  try {
    CFG.topK = +$("xTop").value;
    S.explain = await apiJson("/api/v1/explain", { method: "POST", json: { variables: S.last.prediction.variables, method: S.method, top_k: CFG.topK } });
    renderExplain();
  } catch (e) { showBanner("xWarn", errorHtml(e), "err"); }
  finally { btn.disabled = false; btn.textContent = "Actualiser"; }
}

/* ---------- Rapport PDF (POST /api/v1/report) ---------- */
async function downloadReport(variables, btn) {
  if (!variables) return;
  const old = btn.textContent; btn.disabled = true; btn.textContent = "Génération…";
  try {
    const res = await api("/api/v1/report", { method: "POST", json: { variables, top_k: CFG.topK } });
    const blob = await res.blob();
    const name = /filename="?([^";]+)"?/.exec(res.headers.get("Content-Disposition") || "")?.[1] || `rapport-${variables.id || "dossier"}.pdf`;
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast("Rapport PDF téléchargé.");
  } catch (e) { toast(e.message); }
  finally { btn.disabled = false; btn.textContent = old; }
}
$("repBtn1").onclick = (e) => downloadReport(S.last?.prediction.variables, e.currentTarget);
$("repBtn2").onclick = (e) => downloadReport(S.last?.prediction.variables, e.currentTarget);

/* ---------- Paramètres ---------- */
$("unlock").onclick = () => {
  if ($("pw").value === DEV_PASSWORD) {
    $("lock").style.display = "none"; $("cfg").style.display = "block"; fillSettings(); testConnection(true);
  } else $("pwerr").textContent = "Mot de passe incorrect.";
};
$("pw").addEventListener("keydown", (e) => { if (e.key === "Enter") $("unlock").click(); });
function fillSettings() {
  $("cApi").value = CFG.apiUrl; $("cTimeout").value = CFG.timeout; $("cMethod").value = CFG.method; $("cTop").value = String(CFG.topK);
  const base = CFG.apiUrl.replace(/\/+$/, ""); $("docLink").href = base + "/docs"; $("metLink").href = base + "/metrics";
}
$("save").onclick = () => {
  const url = $("cApi").value.trim();
  if (!/^https?:\/\//.test(url)) { $("saved").textContent = "L’URL doit commencer par http:// ou https://"; return; }
  CFG = { apiUrl: url, timeout: Math.min(300, Math.max(10, +$("cTimeout").value || 120)), method: $("cMethod").value, topK: +$("cTop").value };
  S.method = CFG.method; store.set("insura-config", CFG); fillSettings();
  $("saved").textContent = "Réglages enregistrés dans ce navigateur."; pingApi(); renderExplain();
};
const row = (k, v, cls) => `<div><span>${k}</span><b class="${cls || ""}">${esc(v)}</b></div>`;
$("testBtn").onclick = () => testConnection(false);
async function testConnection(silent) {
  const out = $("testOut"), url = $("cApi").value.trim() || CFG.apiUrl;
  const prev = CFG.apiUrl; CFG.apiUrl = url;            // test avec l'URL saisie, avant enregistrement
  out.innerHTML = "Test en cours (un serveur en veille peut mettre une minute à répondre)…";
  const t0 = performance.now(); let lines = [];
  try {
    await api("/health", { timeout: 90 });
    lines.push(`<span class="ok">✔ API joignable</span> (${Math.round(performance.now() - t0)} ms)`);
    try {
      const r = await apiJson("/ready", { timeout: 60 });
      lines.push(`<span class="ok">✔ Modèle chargé</span> : ${esc(r.model)} · API v${esc(r.version)}`);
      $("mInfo").innerHTML = row("Modèle actif", r.model) + row("Source", r.source) + row("Classes", r.classes.join(", "))
        + row("Seuil de confiance", Math.round(r.business_rules.confidence_threshold * 100) + " %")
        + row("Écart minimal entre deux niveaux", Math.round(r.business_rules.margin_threshold * 100) + " points")
        + row("Validation humaine des risques élevés", r.business_rules.review_all_high ? "Oui" : "Non");
      const db = r.database, labels = { ok: "Connectée", disabled: "Désactivée", error: "Erreur" };
      let total = ""; try { total = (await apiJson("/api/v1/dashboard/summary?limit=1")).total + " prédiction(s)"; } catch (e) { /* ignoré */ }
      $("dbInfo").innerHTML = row("Statut", labels[db.state] || db.state, db.state === "ok" ? "" : "na") + (db.reason ? row("Motif", db.reason) : "") + (db.state === "ok" ? row("Enregistrées", total) : "");
      lines.push(db.state === "ok" ? `<span class="ok">✔ Base PostgreSQL connectée</span>` : `<span class="ko">✖ Base PostgreSQL : ${esc(labels[db.state] || db.state)}</span>`);
    } catch (e) {
      lines.push(`<span class="ko">✖ Modèle non prêt</span> : ${esc(e.message)}${e.details?.reason ? " — " + esc(e.details.reason) : ""}`);
      $("mInfo").innerHTML = row("Statut", "Modèle non chargé", "na") + (e.details?.reason ? row("Motif", e.details.reason) : "");
    }
    setApiState("ok", "API : connectée");
  } catch (e) { lines.push(`<span class="ko">✖ ${esc(e.message)}</span>`); setApiState("ko", "API : hors ligne"); }
  out.innerHTML = lines.join("<br>"); CFG.apiUrl = prev;
}

/* ---------- Démarrage ---------- */
route(); renderExplain(); pingApi();
