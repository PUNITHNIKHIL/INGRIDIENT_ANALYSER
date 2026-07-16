/* App logic: local persistence (localStorage), rendering, and events.
   No network calls anywhere in this file. */

const STORAGE_KEY = "ingredientLedgerData";
const CONDITIONS = ["Diabetic", "Pregnant", "Kidney disease", "Child (under 12)", "Heart / hypertension", "Gluten sensitivity"];

let state = {
  data: loadData(),
  activeProductId: null,
  chatMessages: [],
  scan: { name_verified: false, ingredients_verified: false },
};

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) { /* ignore */ }
  return { profile: { conditions: [], allergies: [], diet: "none" }, products: [] };
}

function saveData() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.data));
}

function addProduct(analysis) {
  analysis._id = Date.now().toString() + Math.floor(Math.random() * 1000);
  analysis._timestamp = new Date().toISOString();
  state.data.products.unshift(analysis);
  saveData();
  return analysis;
}

function deleteProduct(id) {
  state.data.products = state.data.products.filter(p => p._id !== id);
  saveData();
}

function getProductById(id) {
  return state.data.products.find(p => p._id === id) || null;
}

// ---------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------
function switchTab(tabId) {
  document.querySelectorAll(".tab-panel").forEach(el => el.classList.remove("active"));
  document.querySelectorAll(".nav-btn").forEach(el => el.classList.remove("active"));
  document.getElementById("tab-" + tabId).classList.add("active");
  document.querySelector(`.nav-btn[data-tab="${tabId}"]`).classList.add("active");
  if (tabId === "report") renderReport();
  if (tabId === "compare") renderCompareOptions();
  if (tabId === "assistant") renderAssistantOptions();
  if (tabId === "history") renderHistory();
  if (tabId === "profile") renderProfile();
}

// ---------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------
function scoreColor(score) {
  if (score == null) return "gray";
  if (score >= 70) return "good";
  if (score >= 40) return "caution";
  return "bad";
}
function concernBadge(level) {
  return { none: "🟢", low: "🟡", moderate: "🟠", high: "🔴" }[level] || "⚪";
}
function statusIcon(status) {
  return { suitable: "✅", caution: "⚠️", avoid: "⛔" }[status] || "•";
}
function esc(s) {
  const d = document.createElement("div");
  d.textContent = s == null ? "" : String(s);
  return d.innerHTML;
}

// ---------------------------------------------------------------
// Scan
// ---------------------------------------------------------------
function handleAnalyze() {
  const productName = document.getElementById("productName").value.trim();
  const ingredientsText = document.getElementById("ingredientsText").value.trim();
  const errorEl = document.getElementById("scanError");
  errorEl.textContent = "";

  if (!ingredientsText) {
    errorEl.textContent = "Paste an ingredient list first.";
    return;
  }

  const includeNutrition = document.getElementById("includeNutrition").checked;
  let nutrition = { serving_note: "As entered by user, per serving.",
    calories: null, sugar_g: null, sodium_mg: null, saturated_fat_g: null, protein_g: null, fiber_g: null };
  if (includeNutrition) {
    nutrition.calories = numOrNull("nCalories");
    nutrition.sugar_g = numOrNull("nSugar");
    nutrition.sodium_mg = numOrNull("nSodium");
    nutrition.saturated_fat_g = numOrNull("nSatFat");
    nutrition.protein_g = numOrNull("nProtein");
    nutrition.fiber_g = numOrNull("nFiber");
  }

  const analysis = analyzeIngredients(productName, ingredientsText, nutrition, state.data.profile, state.scan);
  const record = addProduct(analysis);
  state.activeProductId = record._id;

  const total = analysis.ingredients.length + analysis.unmatched.length;
  document.getElementById("scanSuccess").textContent =
    `Analysis complete — recognized ${analysis.ingredients.length} of ${total} ingredients. See the Report tab.`;

  document.getElementById("productName").value = "";
  document.getElementById("ingredientsText").value = "";
  resetScanUI();

  switchTab("report");
}

function resetScanUI() {
  state.scan = { name_verified: false, ingredients_verified: false };
  const nameField = document.getElementById("productName");
  nameField.setAttribute("readonly", "readonly");
  nameField.placeholder = "Scan the front of the pack to fill this in";
  updateVerifyBadge("name");
  updateVerifyBadge("ingredients");
}

function numOrNull(id) {
  const v = document.getElementById(id).value;
  if (v === "" || v == null) return null;
  const n = parseFloat(v);
  return isNaN(n) ? null : n;
}

// ---------------------------------------------------------------
// Camera capture + OCR (Tesseract.js)
// ---------------------------------------------------------------
const scanCam = {
  target: null,       // "name" | "ingredients" | "nutrition"
  stream: null,
  facingMode: "environment",
};

const SCAN_TITLES = {
  name: "Scan product name",
  ingredients: "Scan ingredients list",
  nutrition: "Scan nutrition facts",
};

function openScanModal(target) {
  scanCam.target = target;
  document.getElementById("scanModalTitle").textContent = SCAN_TITLES[target] || "Scan";
  document.getElementById("scanModal").style.display = "flex";
  showScanStep("camera");
  document.getElementById("scanCameraError").textContent = "";
  startCamera();
}

function closeScanModal() {
  stopCamera();
  document.getElementById("scanModal").style.display = "none";
}

function showScanStep(step) {
  ["camera", "preview", "ocr", "review"].forEach(s => {
    document.getElementById("scanStep" + cap(s)).style.display = s === step ? "block" : "none";
  });
}

async function startCamera() {
  stopCamera();
  const errorEl = document.getElementById("scanCameraError");
  errorEl.textContent = "";
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    errorEl.textContent = "Camera access isn't available in this browser — use the upload option below instead.";
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: scanCam.facingMode },
      audio: false,
    });
    scanCam.stream = stream;
    const video = document.getElementById("scanVideo");
    video.srcObject = stream;
  } catch (e) {
    errorEl.textContent = "Couldn't access the camera (permission denied or none found) — use the upload option below instead.";
  }
}

function stopCamera() {
  if (scanCam.stream) {
    scanCam.stream.getTracks().forEach(t => t.stop());
    scanCam.stream = null;
  }
}

function switchCamera() {
  scanCam.facingMode = scanCam.facingMode === "environment" ? "user" : "environment";
  startCamera();
}

function capturePhoto() {
  const video = document.getElementById("scanVideo");
  const canvas = document.getElementById("scanCanvas");
  if (!video.videoWidth) return;
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext("2d").drawImage(video, 0, 0);
  document.getElementById("scanPreviewImg").src = canvas.toDataURL("image/jpeg", 0.92);
  stopCamera();
  showScanStep("preview");
}

function handleScanFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    document.getElementById("scanPreviewImg").src = e.target.result;
    const img = new Image();
    img.onload = () => {
      const canvas = document.getElementById("scanCanvas");
      canvas.width = img.width;
      canvas.height = img.height;
      canvas.getContext("2d").drawImage(img, 0, 0);
    };
    img.src = e.target.result;
    stopCamera();
    showScanStep("preview");
  };
  reader.readAsDataURL(file);
}

function retakePhoto() {
  showScanStep("camera");
  startCamera();
}

async function usePhoto() {
  showScanStep("ocr");
  const fill = document.getElementById("scanOcrProgressFill");
  const status = document.getElementById("scanOcrStatus");
  fill.style.width = "0%";
  status.textContent = "Loading recognition engine…";

  const canvas = document.getElementById("scanCanvas");

  try {
    if (typeof Tesseract === "undefined") {
      throw new Error("OCR library failed to load (needs an internet connection the first time).");
    }
    const result = await Tesseract.recognize(canvas, "eng", {
      logger: m => {
        if (m.status && typeof m.progress === "number") {
          fill.style.width = Math.round(m.progress * 100) + "%";
          status.textContent = m.status === "recognizing text" ? "Reading text…" : cap(m.status) + "…";
        }
      },
    });
    let text = (result.data && result.data.text || "").trim();

    if (scanCam.target === "nutrition") {
      applyNutritionOcr(text);
      closeScanModal();
      return;
    }

    document.getElementById("scanReviewText").value = cleanOcrText(text, scanCam.target);
    showScanStep("review");
  } catch (e) {
    document.getElementById("scanCameraError").textContent = e.message || "OCR failed — try retaking the photo with better lighting/focus.";
    showScanStep("camera");
    startCamera();
  }
}

function cleanOcrText(text, target) {
  if (target === "name") {
    // Product name: take the longest non-trivial line as the best guess.
    const lines = text.split("\n").map(l => l.trim()).filter(l => l.length > 1);
    if (!lines.length) return "";
    return lines.sort((a, b) => b.length - a.length)[0];
  }
  // Ingredients: strip a leading "Ingredients:" label if OCR caught it, keep the rest as-is for editing.
  return text.replace(/^\s*ingredients\s*:?\s*/i, "").trim();
}

function applyNutritionOcr(text) {
  document.getElementById("includeNutrition").checked = true;
  document.getElementById("nutritionFields").style.display = "grid";
  document.getElementById("nutritionScanRow").style.display = "block";

  const grab = (regexList) => {
    for (const re of regexList) {
      const m = text.match(re);
      if (m) return parseFloat(m[1].replace(",", "."));
    }
    return null;
  };

  const calories = grab([/energy[^0-9]{0,10}(\d+(?:\.\d+)?)\s*k?cal/i, /calories[^0-9]{0,10}(\d+(?:\.\d+)?)/i, /(\d+(?:\.\d+)?)\s*kcal/i]);
  const sugar = grab([/sugars?[^0-9]{0,10}(\d+(?:\.\d+)?)\s*g/i]);
  const sodium = grab([/sodium[^0-9]{0,10}(\d+(?:\.\d+)?)\s*mg/i]);
  const satFat = grab([/sat(?:urated)?\.?\s*fat[^0-9]{0,10}(\d+(?:\.\d+)?)\s*g/i]);
  const protein = grab([/protein[^0-9]{0,10}(\d+(?:\.\d+)?)\s*g/i]);
  const fiber = grab([/fib(?:re|er)[^0-9]{0,10}(\d+(?:\.\d+)?)\s*g/i]);

  if (calories != null) document.getElementById("nCalories").value = calories;
  if (sugar != null) document.getElementById("nSugar").value = sugar;
  if (sodium != null) document.getElementById("nSodium").value = sodium;
  if (satFat != null) document.getElementById("nSatFat").value = satFat;
  if (protein != null) document.getElementById("nProtein").value = protein;
  if (fiber != null) document.getElementById("nFiber").value = fiber;

  const found = [calories, sugar, sodium, satFat, protein, fiber].filter(v => v != null).length;
  document.getElementById("scanSuccess").textContent = found
    ? `Nutrition scan found ${found} value(s) — please double-check them against the label.`
    : `Couldn't confidently read numbers from that photo — please enter nutrition facts manually.`;
}

function insertScannedText() {
  const text = document.getElementById("scanReviewText").value.trim();
  if (scanCam.target === "name") {
    const field = document.getElementById("productName");
    field.removeAttribute("readonly");
    field.value = text;
    field.setAttribute("readonly", "readonly");
    state.scan.name_verified = true;
  } else if (scanCam.target === "ingredients") {
    document.getElementById("ingredientsText").value = text;
    state.scan.ingredients_verified = true;
  }
  updateVerifyBadge(scanCam.target);
  closeScanModal();
}

function updateVerifyBadge(target) {
  if (target !== "name" && target !== "ingredients") return;
  const badge = document.getElementById(target === "name" ? "nameVerifyBadge" : "ingredientsVerifyBadge");
  const verified = state.scan[target + "_verified"];
  const hasText = document.getElementById(target === "name" ? "productName" : "ingredientsText").value.trim().length > 0;
  if (verified) {
    badge.textContent = "✅ Verified via photo scan";
    badge.className = "verify-badge verified";
    badge.style.display = "inline-flex";
  } else if (hasText) {
    badge.textContent = "⌨️ Typed manually — not verified against the label";
    badge.className = "verify-badge unverified";
    badge.style.display = "inline-flex";
  } else {
    badge.style.display = "none";
  }
}

function enableManualName() {
  const field = document.getElementById("productName");
  field.removeAttribute("readonly");
  field.placeholder = "Type the product name";
  field.focus();
  state.scan.name_verified = false;
}

// ---------------------------------------------------------------
// Report
// ---------------------------------------------------------------
function renderReport() {
  const container = document.getElementById("reportContent");
  const product = getProductById(state.activeProductId);
  if (!product) {
    container.innerHTML = `<div class="card empty-state">No report yet. Go to <strong>Scan</strong> to analyze a product.</div>`;
    return;
  }

  const n = product.nutrition || {};
  const hasNutrition = Object.values(n).some(v => typeof v === "number");

  let html = "";

  html += `<div class="card score-card">
    <div class="gauge-wrap">${renderGauge(product.health_score)}</div>
    <div class="score-info">
      <h2>${esc(product.product_name)}</h2>
      <span class="verify-badge ${product.name_verified ? "verified" : "unverified"}">
        ${product.name_verified ? "✅ Name verified via photo scan" : "⌨️ Name typed manually"}
      </span>
      <span class="verify-badge ${product.ingredients_verified ? "verified" : "unverified"}">
        ${product.ingredients_verified ? "✅ Ingredients verified via photo scan" : "⌨️ Ingredients typed manually"}
      </span>
      <p>${esc(product.health_score_explanation)}</p>
      <span class="badge ${processingTone(product.processing_level)}">${esc(product.processing_level)}</span>
      <p class="muted small">${esc(product.processing_reason)}</p>
    </div>
  </div>`;

  if (hasNutrition) {
    html += `<div class="card">
      <h3>Nutrition snapshot</h3>
      <div class="nutrition-grid">
        ${nutritionStat("Calories", n.calories, "")}
        ${nutritionStat("Sugar", n.sugar_g, "g")}
        ${nutritionStat("Sodium", n.sodium_mg, "mg")}
        ${nutritionStat("Sat. fat", n.saturated_fat_g, "g")}
        ${nutritionStat("Protein", n.protein_g, "g")}
        ${nutritionStat("Fiber", n.fiber_g, "g")}
      </div>
    </div>`;
  }

  if (product.allergens && product.allergens.length) {
    html += `<div class="card">
      <h3>Allergens detected</h3>
      <div class="chip-row">${product.allergens.map(a => `<span class="badge bad">${esc(a)}</span>`).join("")}</div>
    </div>`;
  }

  html += `<div class="card">
    <h3>Ingredient breakdown (${product.ingredients.length} recognized)</h3>
    <div class="ingredient-list">
      ${product.ingredients.map(renderIngredientRow).join("")}
    </div>
  </div>`;

  if (product.unmatched && product.unmatched.length) {
    html += `<div class="card">
      <h3>Not recognized</h3>
      <p class="muted small">These items weren't found in the local ingredient database, so they aren't reflected
      in the score or breakdown above: ${esc(product.unmatched.join(", "))}</p>
    </div>`;
  }

  html += `<div class="card">
    <h3>Personalized suitability</h3>
    ${product.personalized_suitability.map(p => `
      <div class="suitability-row">
        <span class="icon">${statusIcon(p.status)}</span>
        <div><strong>${esc(p.group)}</strong><div class="muted small">${esc(p.reason)}</div></div>
      </div>`).join("")}
  </div>`;

  if (product.healthier_alternatives && product.healthier_alternatives.length) {
    html += `<div class="card">
      <h3>Healthier alternatives</h3>
      <div class="alt-grid">
        ${product.healthier_alternatives.map(a => `
          <div class="alt-card"><strong>${esc(a.name)}</strong><div class="muted small">${esc(a.reason)}</div></div>
        `).join("")}
      </div>
    </div>`;
  }

  html += `<p class="muted small center">Based on a local reference database of common additives — not medical
    advice, and not exhaustive. Verify against the physical label and consult a professional for personal health decisions.</p>`;

  container.innerHTML = html;
}

function nutritionStat(label, val, unit) {
  return `<div class="nstat"><div class="nval">${val != null ? esc(val) + unit : "—"}</div><div class="nlabel">${label}</div></div>`;
}

function processingTone(level) {
  if (level === "minimally processed") return "good";
  if (level === "processed") return "caution";
  return "bad";
}

function concernTone(level) {
  if (level === "high") return "bad";
  if (level === "moderate" || level === "low") return "caution";
  return "good";
}

function renderIngredientRow(ing) {
  const flag = ing.is_allergen ? ` ⚠️` : "";
  const tags = [];
  if (!ing.vegan) tags.push('<span class="badge caution">not vegan</span>');
  if (!ing.vegetarian) tags.push('<span class="badge bad">not vegetarian</span>');
  return `
    <details class="ing-row">
      <summary>
        <span class="ing-name">${concernBadge(ing.concern_level)} ${esc(ing.name)}${flag}</span>
        <span class="ing-purpose">${esc(ing.purpose)}</span>
        <span class="badge">${esc(ing.category.replace(/_/g, " "))}</span>
        <span class="badge ${concernTone(ing.concern_level)}">${esc(ing.concern_level)}</span>
      </summary>
      <div class="ing-detail">
        <div><strong>Why it may need caution:</strong> ${esc(ing.concern_reason)}</div>
        <div><strong>Regulatory status:</strong> ${esc(ing.regulatory_notes)}</div>
        ${tags.length ? `<div class="chip-row">${tags.join("")}</div>` : ""}
      </div>
    </details>`;
}

function renderGauge(score) {
  if (score == null) return "";
  const color = score >= 70 ? "#25543F" : score >= 40 ? "#B5772B" : "#A5382F";
  const r = 46, c = 2 * Math.PI * r;
  const offset = c - (score / 100) * c;
  return `
    <svg width="120" height="120" viewBox="0 0 120 120">
      <circle cx="60" cy="60" r="${r}" fill="none" stroke="#DEDAD0" stroke-width="10"/>
      <circle cx="60" cy="60" r="${r}" fill="none" stroke="${color}" stroke-width="10"
        stroke-dasharray="${c}" stroke-dashoffset="${offset}" stroke-linecap="round"
        transform="rotate(-90 60 60)"/>
      <text x="60" y="58" text-anchor="middle" font-family="Georgia, serif" font-weight="700" font-size="28" fill="#1B1F1C">${score}</text>
      <text x="60" y="76" text-anchor="middle" font-family="monospace" font-size="10" fill="#5B6158">/ 100</text>
    </svg>`;
}

// ---------------------------------------------------------------
// Compare
// ---------------------------------------------------------------
function renderCompareOptions() {
  const selA = document.getElementById("compareA");
  const selB = document.getElementById("compareB");
  const options = `<option value="">Select…</option>` +
    state.data.products.map(p => `<option value="${p._id}">${esc(p.product_name)}</option>`).join("");
  selA.innerHTML = options;
  selB.innerHTML = options;
  document.getElementById("compareResult").innerHTML = "";
}

function renderComparison() {
  const idA = document.getElementById("compareA").value;
  const idB = document.getElementById("compareB").value;
  const result = document.getElementById("compareResult");
  if (!idA || !idB) {
    result.innerHTML = `<p class="muted small">Select two previously scanned products to compare.</p>`;
    return;
  }
  const a = getProductById(idA), b = getProductById(idB);
  const additiveCount = p => p.ingredients.filter(i => ["preservative", "additive", "artificial_color", "flavor_enhancer"].includes(i.category)).length;
  const rows = [
    ["Health score", p => p.health_score],
    ["Calories", p => (p.nutrition || {}).calories],
    ["Sugar (g)", p => (p.nutrition || {}).sugar_g],
    ["Sodium (mg)", p => (p.nutrition || {}).sodium_mg],
    ["Saturated fat (g)", p => (p.nutrition || {}).saturated_fat_g],
    ["Additives/preservatives", additiveCount],
    ["Allergens", p => (p.allergens || []).length],
    ["Processing level", p => p.processing_level],
  ];
  let html = `<table class="compare-table"><thead><tr><th>Metric</th><th>${esc(a.product_name)}</th><th>${esc(b.product_name)}</th></tr></thead><tbody>`;
  for (const [label, get] of rows) {
    html += `<tr><td>${label}</td><td>${esc(get(a))}</td><td>${esc(get(b))}</td></tr>`;
  }
  html += `</tbody></table>`;
  result.innerHTML = html;
}

// ---------------------------------------------------------------
// Assistant (keyword-based, fully offline)
// ---------------------------------------------------------------
function renderAssistantOptions() {
  const sel = document.getElementById("assistantProduct");
  sel.innerHTML = `<option value="">General question (no product)</option>` +
    state.data.products.map(p => `<option value="${p._id}">${esc(p.product_name)}</option>`).join("");
  renderChatMessages();
}

function renderChatMessages() {
  const box = document.getElementById("chatMessages");
  if (!state.chatMessages.length) {
    box.innerHTML = `<p class="muted small">Try: "what does sodium benzoate do?", "is this safe for diabetics?", "suggest a healthier alternative".</p>`;
    return;
  }
  box.innerHTML = state.chatMessages.map(m =>
    `<div class="chat-bubble ${m.role}">${esc(m.content).replace(/\n/g, "<br>")}</div>`
  ).join("");
  box.scrollTop = box.scrollHeight;
}

function handleChatSend() {
  const input = document.getElementById("chatInput");
  const text = input.value.trim();
  if (!text) return;
  const productId = document.getElementById("assistantProduct").value;
  const product = productId ? getProductById(productId) : null;

  state.chatMessages.push({ role: "user", content: text });
  const reply = answerQuestion(text, product);
  state.chatMessages.push({ role: "assistant", content: reply });
  input.value = "";
  renderChatMessages();
}

function answerQuestion(question, product) {
  const q = question.toLowerCase();

  for (const key in INGREDIENT_DB) {
    const entry = INGREDIENT_DB[key];
    for (const alias of entry.aliases) {
      if (q.includes(alias)) {
        return `${cap(alias)} is used as: ${entry.purpose}.\n\nConcern level: ${entry.concern_level} — ${entry.concern_reason}\n\nRegulatory note: ${entry.regulatory}`;
      }
    }
  }

  if (product) {
    if (/diabetic|diabetes|blood sugar/.test(q)) {
      const m = product.personalized_suitability.find(p => p.group === "Diabetic");
      if (m) return `For diabetics: ${m.status} — ${m.reason}`;
    }
    if (/child|kid/.test(q)) {
      const m = product.personalized_suitability.find(p => p.group.includes("Child"));
      if (m) return `For children: ${m.status} — ${m.reason}`;
    }
    if (/pregnan/.test(q)) {
      const m = product.personalized_suitability.find(p => p.group === "Pregnant");
      if (m) return `For pregnancy: ${m.status} — ${m.reason}`;
    }
    if (/vegan|vegetarian/.test(q)) {
      const m = product.personalized_suitability.find(p => p.group.toLowerCase().includes("diet"));
      if (m) return `${m.group}: ${m.status} — ${m.reason}`;
    }
    if (/healthier|alternative|swap|instead/.test(q)) {
      const alts = product.healthier_alternatives;
      if (alts && alts.length) return "Healthier alternatives:\n\n" + alts.map(a => `- ${a.name} — ${a.reason}`).join("\n");
      return "No specific alternative suggestions were triggered for this product's ingredient profile.";
    }
    if (/harmful|worst|concern|worry/.test(q)) {
      const weight = { high: 3, moderate: 2, low: 1, none: 0 };
      const worst = [...product.ingredients].sort((a, b) => weight[b.concern_level] - weight[a.concern_level]);
      if (worst.length && worst[0].concern_level !== "none") {
        return `The ingredient contributing most to concern is ${worst[0].name} (${worst[0].concern_level}): ${worst[0].concern_reason}`;
      }
      return "No high-concern ingredients were identified in this product.";
    }
    if (/score|why/.test(q)) {
      return `Health score: ${product.health_score}/100 — ${product.health_score_explanation}`;
    }
  }

  return `I can answer questions about a specific ingredient (try naming one, e.g. "what does sodium benzoate do?"), or about the selected product's suitability for diabetics, children, pregnancy, vegans/vegetarians, its health score, or healthier alternatives.`;
}

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

// ---------------------------------------------------------------
// History
// ---------------------------------------------------------------
function renderHistory() {
  const products = state.data.products;
  const scored = products.filter(p => typeof p.health_score === "number").map(p => p.health_score);
  const avg = scored.length ? Math.round(scored.reduce((a, b) => a + b, 0) / scored.length) : null;

  document.getElementById("historyStats").innerHTML = `
    <div class="nstat"><div class="nval">${products.length}</div><div class="nlabel">products scanned</div></div>
    <div class="nstat"><div class="nval ${scoreColor(avg)}-text">${avg != null ? avg : "—"}</div><div class="nlabel">average health score</div></div>
  `;

  const list = document.getElementById("historyList");
  if (!products.length) {
    list.innerHTML = `<p class="muted small">No products yet.</p>`;
    return;
  }
  list.innerHTML = products.map(p => `
    <div class="history-row">
      <div class="history-info">
        <strong>${esc(p.product_name)}</strong>
        <div class="muted small">${esc(new Date(p._timestamp).toLocaleString())}</div>
      </div>
      <span class="badge ${scoreColor(p.health_score)}">${p.health_score != null ? p.health_score : "—"}/100</span>
      <button class="btn-secondary small" onclick="viewFromHistory('${p._id}')">View</button>
      <button class="btn-icon" onclick="deleteFromHistory('${p._id}')" title="Delete">🗑️</button>
    </div>
  `).join("");
}

function viewFromHistory(id) {
  state.activeProductId = id;
  switchTab("report");
}
function deleteFromHistory(id) {
  deleteProduct(id);
  if (state.activeProductId === id) state.activeProductId = null;
  renderHistory();
}

// ---------------------------------------------------------------
// Profile
// ---------------------------------------------------------------
function renderProfile() {
  const wrap = document.getElementById("conditionChips");
  wrap.innerHTML = CONDITIONS.map(c => `
    <button type="button" class="chip-toggle ${state.data.profile.conditions.includes(c) ? "on" : ""}" data-cond="${esc(c)}">${esc(c)}</button>
  `).join("");
  wrap.querySelectorAll(".chip-toggle").forEach(btn => {
    btn.addEventListener("click", () => {
      const c = btn.dataset.cond;
      const idx = state.data.profile.conditions.indexOf(c);
      if (idx >= 0) state.data.profile.conditions.splice(idx, 1);
      else state.data.profile.conditions.push(c);
      saveData();
      renderProfile();
    });
  });

  document.querySelectorAll(".diet-btn").forEach(btn => {
    btn.classList.toggle("on", btn.dataset.diet === state.data.profile.diet);
  });

  renderAllergyChips();
}

function renderAllergyChips() {
  const wrap = document.getElementById("allergyChips");
  wrap.innerHTML = state.data.profile.allergies.map(a => `
    <span class="allergy-chip">${esc(a)} <span class="x" onclick="removeAllergy('${esc(a)}')">✕</span></span>
  `).join("");
}

function setDiet(diet) {
  state.data.profile.diet = diet;
  saveData();
  renderProfile();
}

function addAllergy() {
  const input = document.getElementById("allergyInput");
  const val = input.value.trim();
  if (!val) return;
  state.data.profile.allergies.push(val);
  saveData();
  input.value = "";
  renderAllergyChips();
}

function removeAllergy(a) {
  state.data.profile.allergies = state.data.profile.allergies.filter(x => x !== a);
  saveData();
  renderAllergyChips();
}

// ---------------------------------------------------------------
// Init
// ---------------------------------------------------------------
document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".nav-btn").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.getElementById("analyzeBtn").addEventListener("click", handleAnalyze);
  document.getElementById("includeNutrition").addEventListener("change", e => {
    document.getElementById("nutritionFields").style.display = e.target.checked ? "grid" : "none";
    document.getElementById("nutritionScanRow").style.display = e.target.checked ? "block" : "none";
  });

  // Scan trigger buttons (name / ingredients / nutrition)
  document.querySelectorAll(".scan-trigger").forEach(btn => {
    btn.addEventListener("click", () => openScanModal(btn.dataset.target));
  });
  document.getElementById("nameManualToggle").addEventListener("click", e => {
    e.preventDefault();
    enableManualName();
  });
  document.getElementById("ingredientsText").addEventListener("input", () => {
    state.scan.ingredients_verified = false;
    updateVerifyBadge("ingredients");
  });
  document.getElementById("productName").addEventListener("input", () => {
    updateVerifyBadge("name");
  });

  // Scan modal controls
  document.getElementById("scanModalClose").addEventListener("click", closeScanModal);
  document.getElementById("scanCaptureBtn").addEventListener("click", capturePhoto);
  document.getElementById("scanSwitchCamBtn").addEventListener("click", switchCamera);
  document.getElementById("scanUsePhotoBtn").addEventListener("click", usePhoto);
  document.getElementById("scanRetakeBtn").addEventListener("click", retakePhoto);
  document.getElementById("scanRetakeFromReviewBtn").addEventListener("click", retakePhoto);
  document.getElementById("scanInsertBtn").addEventListener("click", insertScannedText);
  document.getElementById("scanFileInput").addEventListener("change", e => handleScanFile(e.target.files[0]));
  document.getElementById("scanModal").addEventListener("click", e => {
    if (e.target.id === "scanModal") closeScanModal();
  });
  document.getElementById("compareA").addEventListener("change", renderComparison);
  document.getElementById("compareB").addEventListener("change", renderComparison);
  document.getElementById("chatSend").addEventListener("click", handleChatSend);
  document.getElementById("chatInput").addEventListener("keydown", e => { if (e.key === "Enter") handleChatSend(); });
  document.getElementById("allergyAdd").addEventListener("click", addAllergy);
  document.getElementById("allergyInput").addEventListener("keydown", e => { if (e.key === "Enter") addAllergy(); });
  document.querySelectorAll(".diet-btn").forEach(btn => btn.addEventListener("click", () => setDiet(btn.dataset.diet)));
  document.getElementById("dbCount").textContent = Object.keys(INGREDIENT_DB).length;

  switchTab("scan");
});
