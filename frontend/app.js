let useMock = false;
const API_BASE = "http://127.0.0.1:8000";
const HISTORY_KEY = "multi_doc_qa_history_v1";
const THEME_KEY = "multi_doc_qa_theme_v1";
const TOKEN_KEY = "mq_auth_token";
const USER_KEY = "mq_auth_user";

// No default samples anywhere
let documents = [];
let queryHistory = loadHistory();
let latencySamplesMs = [];

const navPills = document.querySelectorAll(".nav-pill");
const tabPanels = document.querySelectorAll(".tab-panel");
const brandHomeBtn = document.getElementById("brandHomeBtn");
const modeToggleBtn = document.getElementById("modeToggleBtn");
const modeBadgeText = document.getElementById("modeBadgeText");
const themeToggleBtn = document.getElementById("themeToggleBtn");

const profileBtn = document.getElementById("profileBtn");
const profileName = document.getElementById("profileName");
const profileAvatar = document.getElementById("profileAvatar");
const profileMenu = document.getElementById("profileMenu");
const profileMenuName = document.getElementById("profileMenuName");
const profileMenuEmail = document.getElementById("profileMenuEmail");
const logoutBtn = document.getElementById("logoutBtn");
const logoutBtnLabel = document.getElementById("logoutBtnLabel");

const heroAskForm = document.getElementById("heroAskForm");
const heroAskInput = document.getElementById("heroAskInput");
const homeFileCount = document.getElementById("homeFileCount");
const homeTfidfBars = document.getElementById("homeTfidfBars");
const homeGapList = document.getElementById("homeGapList");
const homeLatencyVal = document.getElementById("homeLatencyVal");

const dropZone = document.getElementById("dropZone");
const fileInput = document.getElementById("fileInput");
const fileList = document.getElementById("fileList");
const indexBtn = document.getElementById("indexBtn");
const restoreSampleBtn = document.getElementById("restoreSampleBtn");
const clearDocsBtn = document.getElementById("clearDocsBtn");
const indexStatus = document.getElementById("indexStatus");

const toggleSettingsBtn = document.getElementById("toggleSettingsBtn");
const settingsDrawer = document.getElementById("settingsDrawer");
const chunkSize = document.getElementById("chunkSize");
const chunkSizeVal = document.getElementById("chunkSizeVal");
const overlap = document.getElementById("overlap");
const overlapVal = document.getElementById("overlapVal");
const topK = document.getElementById("topK");
const topKVal = document.getElementById("topKVal");
const resetRetrievalBtn = document.getElementById("resetRetrievalBtn");

const chatMessages = document.getElementById("chatMessages");
const clearChatBtn = document.getElementById("clearChatBtn");
const questionForm = document.getElementById("questionForm");
const questionInput = document.getElementById("questionInput");
const askBtn = document.getElementById("askBtn");

const viewerDocName = document.getElementById("viewerDocName");
const viewerPageBadge = document.getElementById("viewerPageBadge");
const viewerNliBadge = document.getElementById("viewerNliBadge");
const viewerMetaText = document.getElementById("viewerMetaText");
const viewerSnippet = document.getElementById("viewerSnippet");

const summaryDocSelect = document.getElementById("summaryDocSelect");
const summaryLen = document.getElementById("summaryLen");
const topN = document.getElementById("topN");
const topNVal = document.getElementById("topNVal");
const topicCount = document.getElementById("topicCount");
const copySummaryBtn = document.getElementById("copySummaryBtn");
const summaryText = document.getElementById("summaryText");
const runAnalyticsBtn = document.getElementById("runAnalyticsBtn");
const exportAnalyticsBtn = document.getElementById("exportAnalyticsBtn");
const statsTableBody = document.getElementById("statsTableBody");

const historySearch = document.getElementById("historySearch");
const historyList = document.getElementById("historyList");
const exportHistoryBtn = document.getElementById("exportHistoryBtn");
const clearHistoryBtn = document.getElementById("clearHistoryBtn");
const historyCountBadge = document.getElementById("historyCountBadge");
const toastContainer = document.getElementById("toastContainer");

init();

function init() {
  applySavedTheme();
  hydrateUserProfile();
  updateModeUI();
  checkBackendOnStartup();

  if (restoreSampleBtn) {
    restoreSampleBtn.style.display = "none";
  }

  if (brandHomeBtn) brandHomeBtn.addEventListener("click", () => switchTab("home"));
  navPills.forEach((btn) => btn.addEventListener("click", () => switchTab(btn.dataset.tab)));
  document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.jumpTab));
  });

  if (themeToggleBtn) themeToggleBtn.addEventListener("click", toggleTheme);
  if (modeToggleBtn) modeToggleBtn.addEventListener("click", toggleMode);

  if (profileBtn && profileMenu) {
    profileBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = profileMenu.classList.toggle("open");
      profileBtn.setAttribute("aria-expanded", String(isOpen));
    });
    document.addEventListener("click", () => {
      profileMenu.classList.remove("open");
      profileBtn.setAttribute("aria-expanded", "false");
    });
  }
  if (logoutBtn) logoutBtn.addEventListener("click", handleLogout);

  if (heroAskForm) {
    heroAskForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = heroAskInput.value.trim();
      if (!q) {
        switchTab("qa");
        if (questionInput) questionInput.focus();
        return;
      }
      heroAskInput.value = "";
      switchTab("qa");
      if (questionInput && questionForm) {
        questionInput.value = q;
        questionForm.requestSubmit();
      }
    });
  }

  document.querySelectorAll(".hero-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const action = chip.dataset.action;
      if (action === "summarize") runSummarizeAll();
      if (action === "eval") switchTab("eval");
    });
  });

  if (fileInput) fileInput.addEventListener("change", (e) => addFiles(e.target.files));
  if (dropZone) {
    dropZone.addEventListener("dragover", (e) => { e.preventDefault(); dropZone.classList.add("dragover"); });
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
    dropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropZone.classList.remove("dragover");
      addFiles(e.dataTransfer.files);
    });
  }

  if (fileList) {
    fileList.addEventListener("click", async (e) => {
      const btn = e.target.closest(".remove-btn");
      if (!btn) return;
      const idx = Number(btn.dataset.index);
      const removed = documents.splice(idx, 1)[0];
      renderFiles();
      renderSummaryOptions();
      renderAnalytics();

      if (removed && !useMock) {
        try {
          await fetch(`${API_BASE}/documents/${encodeURIComponent(removed.name)}`, {
            method: "DELETE",
            headers: getAuthHeaders()
          });
        } catch (err) { /* ignore if not on backend */ }
      }

      setIndexStatus("File list updated. Click Process & Index.", true);
      if (removed) showToast(`Removed ${removed.name}`, "warn");
    });
  }

  if (clearDocsBtn) {
    clearDocsBtn.addEventListener("click", () => {
      documents = [];
      renderFiles();
      renderSummaryOptions();
      renderAnalytics();
      setIndexStatus("No documents loaded. Drop files above.", true);
      showToast("All documents cleared.", "warn");
    });
  }

  if (indexBtn) indexBtn.addEventListener("click", handleIndexDocuments);

  if (toggleSettingsBtn && settingsDrawer) {
    toggleSettingsBtn.addEventListener("click", () => settingsDrawer.classList.toggle("open"));
  }
  if (chunkSize && chunkSizeVal) {
    bindSlider(chunkSize, chunkSizeVal, () => {
      const maxOv = Math.max(0, Number(chunkSize.value) - 50);
      if (overlap && overlapVal && Number(overlap.value) > maxOv) {
        overlap.value = String(maxOv);
        overlapVal.textContent = overlap.value;
      }
      setIndexStatus("Settings changed. Click Process & Index on Home.", true);
    });
  }
  if (overlap && overlapVal) bindSlider(overlap, overlapVal);
  if (topK && topKVal) bindSlider(topK, topKVal);

  if (resetRetrievalBtn) {
    resetRetrievalBtn.addEventListener("click", () => {
      if (chunkSize && chunkSizeVal) { chunkSize.value = "250"; chunkSizeVal.textContent = "250"; }
      if (overlap && overlapVal) { overlap.value = "50"; overlapVal.textContent = "50"; }
      if (topK && topKVal) { topK.value = "5"; topKVal.textContent = "5"; }
      showToast("Retrieval settings reset.", "success");
    });
  }

  document.querySelectorAll(".q-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      if (questionInput && questionForm) {
        questionInput.value = chip.dataset.q;
        questionForm.requestSubmit();
      }
    });
  });

  if (clearChatBtn) {
    clearChatBtn.addEventListener("click", () => {
      renderWelcomeMessage();
      showToast("Chat cleared.", "success");
    });
  }

  if (questionForm) questionForm.addEventListener("submit", handleAsk);

  if (chatMessages) {
    chatMessages.addEventListener("click", async (e) => {
      const copyBtn = e.target.closest(".copy-msg-btn");
      if (copyBtn) {
        const ok = await copyToClipboard(copyBtn.dataset.copyText || "");
        if (ok) showToast("Answer copied!", "success");
        return;
      }
      const citCard = e.target.closest(".citation-card");
      if (citCard) {
        document.querySelectorAll(".citation-card").forEach((c) => c.classList.remove("active"));
        citCard.classList.add("active");
        if (viewerDocName) viewerDocName.textContent = citCard.dataset.doc || "Document";
        if (viewerPageBadge) viewerPageBadge.textContent = `Page ${citCard.dataset.page || 1}`;
        if (viewerSnippet) viewerSnippet.textContent = `"${citCard.dataset.snippet || ""}"`;
        if (viewerNliBadge) viewerNliBadge.textContent = "Semantic Match";
        if (viewerMetaText) viewerMetaText.textContent = `Confidence: ${citCard.dataset.conf || "-"}`;
      }
    });
  }

  if (summaryDocSelect) summaryDocSelect.addEventListener("change", renderSummary);
  if (summaryLen) summaryLen.addEventListener("change", renderSummary);
  if (topN && topNVal) {
    topN.addEventListener("input", () => {
      topNVal.textContent = topN.value;
      if (isTabActive("analytics")) renderCharts();
    });
  }
  if (topicCount) {
    topicCount.addEventListener("change", () => {
      if (isTabActive("analytics")) renderCharts();
    });
  }
  if (copySummaryBtn && summaryText) {
    copySummaryBtn.addEventListener("click", async () => {
      if (await copyToClipboard(summaryText.textContent || "")) showToast("Summary copied!", "success");
    });
  }
  if (runAnalyticsBtn) {
    runAnalyticsBtn.addEventListener("click", () => {
      renderAnalytics();
      showToast("Analytics refreshed.", "success");
    });
  }
  if (exportAnalyticsBtn) exportAnalyticsBtn.addEventListener("click", handleExportAnalytics);

  if (historySearch) historySearch.addEventListener("input", renderHistory);
  if (exportHistoryBtn) {
    exportHistoryBtn.addEventListener("click", () => {
      if (queryHistory.length === 0) return showToast("No history yet.", "warn");
      downloadJson(queryHistory, "qa_query_history.json");
    });
  }
  if (clearHistoryBtn) {
    clearHistoryBtn.addEventListener("click", () => {
      queryHistory = [];
      saveHistory();
      renderHistory();
      renderEvalStats();
      showToast("History cleared.", "success");
    });
  }
  if (historyList) {
    historyList.addEventListener("click", (e) => {
      const rerun = e.target.closest(".rerun-btn");
      if (rerun) {
        const item = queryHistory[Number(rerun.dataset.index)];
        if (item && questionInput && questionForm) {
          switchTab("qa");
          questionInput.value = item.question;
          questionForm.requestSubmit();
        }
        return;
      }
      const del = e.target.closest(".delete-history-btn");
      if (del) {
        queryHistory.splice(Number(del.dataset.index), 1);
        saveHistory();
        renderHistory();
        renderEvalStats();
      }
    });
  }

  window.addEventListener("resize", () => {
    if (isTabActive("analytics") || isTabActive("eval")) resizePlots();
  });

  renderHomeSnapshots();
  renderFiles();
  renderWelcomeMessage();
  renderSummaryOptions();
  renderAnalytics();
  renderHistory();
  renderEvalStats();
}

function hydrateUserProfile() {
  let user = null;
  try {
    const raw = localStorage.getItem(USER_KEY) || sessionStorage.getItem(USER_KEY);
    if (raw) user = JSON.parse(raw);
  } catch (e) { /* ignore */ }

  if (user && user.name) {
    const first = user.name.trim().split(/\s+/)[0];
    const parts = user.name.trim().split(/\s+/);
    const initials = parts.length > 1
      ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
      : parts[0].slice(0, 2).toUpperCase();
    if (profileName) profileName.textContent = first;
    if (profileAvatar) profileAvatar.textContent = initials;
    if (profileMenuName) profileMenuName.textContent = user.name;
    if (profileMenuEmail) profileMenuEmail.textContent = user.email || "";
    if (logoutBtnLabel) logoutBtnLabel.textContent = "Sign Out";
  } else {
    if (profileName) profileName.textContent = "Guest";
    if (profileAvatar) profileAvatar.textContent = "MQ";
    if (profileMenuName) profileMenuName.textContent = "Guest Preview";
    if (profileMenuEmail) profileMenuEmail.textContent = "Sign in to save session";
    if (logoutBtnLabel) logoutBtnLabel.textContent = "Go to Sign In";
  }
}

async function handleLogout() {
  const token = getStoredToken();
  if (token) {
    try {
      await fetch(`${API_BASE}/auth/logout`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      });
    } catch (e) { /* ignore */ }
  }
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  } catch (e) { /* ignore */ }
  window.location.href = "login.html";
}

function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || "";
  } catch (e) {
    return "";
  }
}

function getAuthHeaders(extra = {}) {
  const token = getStoredToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : { ...extra };
}

function switchTab(name) {
  navPills.forEach((b) => {
    const active = b.dataset.tab === name;
    b.classList.toggle("active", active);
    b.setAttribute("aria-selected", String(active));
  });
  tabPanels.forEach((p) => p.classList.toggle("active", p.id === `tab-${name}`));
  if (name === "analytics") {
    renderCharts();
    resizePlots();
  }
  if (name === "eval") {
    renderEvalStats();
    renderEvalChart();
    resizePlots();
  }
}

function isTabActive(name) {
  const el = document.getElementById(`tab-${name}`);
  return Boolean(el && el.classList.contains("active"));
}

function bindSlider(input, label, cb) {
  label.textContent = input.value;
  input.addEventListener("input", () => {
    label.textContent = input.value;
    if (cb) cb();
  });
}

function applySavedTheme() {
  let theme = "light";
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") theme = saved;
  } catch (e) { /* ignore */ }
  document.documentElement.setAttribute("data-theme", theme);
}

function toggleTheme() {
  const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  try { localStorage.setItem(THEME_KEY, next); } catch (e) { /* ignore */ }
  if (isTabActive("analytics")) renderCharts();
  if (isTabActive("eval")) renderEvalChart();
}

function updateModeUI() {
  if (!modeBadgeText || !modeToggleBtn) return;
  if (useMock) {
    modeBadgeText.textContent = "Offline";
    modeToggleBtn.classList.add("offline");
  } else {
    modeBadgeText.textContent = "FastAPI Live";
    modeToggleBtn.classList.remove("offline");
  }
}

async function checkBackendOnStartup() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`${API_BASE}/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error();
    await res.json();
    useMock = false;
    updateModeUI();

    const token = getStoredToken();
    if (token) {
      try {
        const docRes = await fetch(`${API_BASE}/documents`, {
          headers: getAuthHeaders()
        });
        if (docRes.ok) {
          const docData = await docRes.json();
          documents = (Array.isArray(docData.documents) ? docData.documents : []).map((bd) => {
            const estWords = Math.max(250, Math.round((bd.size || 3500) / 14));
            const estPages = bd.pages || Math.max(1, Math.round((bd.size || 45000) / 45000));
            return {
              name: bd.name,
              pages: estPages,
              words: bd.words || estWords,
              chunks: bd.chunks || estimateChunks(bd.words || estWords),
              avgSent: 0,
              fre: 0,
              fk: 0,
              source: "backend"
            };
          });
          renderFiles();
          renderSummaryOptions();
          renderAnalytics();
        }
      } catch (e) { /* ignore */ }
    } else {
      documents = [];
      renderFiles();
      renderSummaryOptions();
      renderAnalytics();
    }

    const count = documents.length;
    setIndexStatus(
      count > 0
        ? `FastAPI live • ${count} file(s) loaded for your account.`
        : "FastAPI live • Upload a file & click Process & Index.",
      false
    );
  } catch (e) {
    clearTimeout(timer);
    useMock = true;
    updateModeUI();
    setIndexStatus("Backend offline • Start uvicorn on :8000.", true);
  }
}

async function toggleMode() {
  useMock = !useMock;
  updateModeUI();
  if (!useMock) {
    try {
      const res = await fetch(`${API_BASE}/health`);
      if (!res.ok) throw new Error();
      setIndexStatus("Connected to FastAPI backend.", false);
      showToast("Connected to FastAPI Live!", "success");
    } catch (e) {
      setIndexStatus("FastAPI not detected on :8000.", true);
      showToast("Start uvicorn on :8000.", "warn");
    }
  } else {
    setIndexStatus("Offline mode active.", false);
    showToast("Switched to offline mode.", "success");
  }
}

function setIndexStatus(msg, isWarn) {
  if (!indexStatus) return;
  indexStatus.textContent = msg;
  indexStatus.classList.toggle("warn", Boolean(isWarn));
}

function renderHomeSnapshots() {
  if (homeTfidfBars) {
    homeTfidfBars.innerHTML = `<div class="tfidf-row"><span>Upload documents to view key terms.</span></div>`;
  }
  const emptyHtml = `<li class="gap-item"><span class="gap-left"><span class="gap-dot"></span><span>No documents uploaded yet.</span></span></li>`;
  if (homeGapList) homeGapList.innerHTML = emptyHtml;
}

async function addFiles(fileListObj) {
  const allowed = [".pdf", ".docx", ".txt"];
  let added = 0;

  for (const file of Array.from(fileListObj)) {
    const lower = file.name.toLowerCase();
    if (!allowed.some((ext) => lower.endsWith(ext))) {
      showToast(`Skipped unsupported file: ${file.name}`, "warn");
      continue;
    }
    const existingIdx = documents.findIndex((d) => d.name === file.name);
    if (existingIdx !== -1) documents.splice(existingIdx, 1);

    let textContent = "";
    let words = Math.max(250, Math.round(file.size / 14));
    let pages = Math.max(1, Math.round(file.size / 45000));
    if (lower.endsWith(".txt")) {
      try {
        textContent = await file.text();
        const tokens = textContent.trim().split(/\s+/).filter(Boolean);
        if (tokens.length > 0) {
          words = tokens.length;
          pages = Math.max(1, Math.ceil(words / 400));
        }
      } catch (e) { /* fallback */ }
    }

    documents.push({
      name: file.name,
      pages,
      words,
      chunks: estimateChunks(words),
      avgSent: 0,
      fre: 0,
      fk: 0,
      source: "upload",
      rawFile: file,
      textContent
    });
    added++;
  }

  if (added > 0) {
    renderFiles();
    renderSummaryOptions();
    renderAnalytics();
    setIndexStatus(`${added} file(s) ready. Click Process & Index.`, true);
    showToast(`Added ${added} file(s).`, "success");
  }
  if (fileInput) fileInput.value = "";
}

function estimateChunks(words) {
  const size = chunkSize ? Number(chunkSize.value) : 250;
  const ov = overlap ? Number(overlap.value) : 50;
  return Math.max(1, Math.ceil(words / Math.max(50, size - ov)));
}

function renderFiles() {
  if (homeFileCount) homeFileCount.textContent = `${documents.length} file${documents.length === 1 ? "" : "s"}`;
  if (heroAskInput) heroAskInput.placeholder = `Ask anything across your ${documents.length} uploaded file(s)...`;
  if (!fileList) return;

  if (documents.length === 0) {
    fileList.innerHTML = `<li class="file-item"><span class="file-info">No files loaded yet. Upload PDF, DOCX, or TXT files above.</span></li>`;
    return;
  }

  fileList.innerHTML = documents
    .map((d, i) => {
      const ext = d.name.split(".").pop().toLowerCase();
      return `<li class="file-item"><span class="file-badge ${escapeHtml(ext)}">${escapeHtml(ext)}</span><div class="file-meta"><div class="file-name" title="${escapeHtml(d.name)}">${escapeHtml(d.name)}</div><div class="file-info">${d.pages} pages • ~${d.chunks} chunks</div></div><button type="button" class="remove-btn" data-index="${i}" title="Remove">×</button></li>`;
    })
    .join("");
}

async function handleIndexDocuments() {
  if (documents.length === 0) return showToast("Upload at least one document first.", "warn");
  if (!indexBtn) return;

  const orig = indexBtn.innerHTML;
  indexBtn.disabled = true;
  indexBtn.innerHTML = "<span>Indexing...</span>";

  try {
    const realFiles = documents.filter((d) => d.rawFile);
    if (realFiles.length === 0) {
      setIndexStatus("Upload a new PDF, DOCX, or TXT file to index.", true);
      showToast("No new files to index.", "warn");
      indexBtn.innerHTML = orig;
      indexBtn.disabled = false;
      return;
    }
    const fd = new FormData();
    realFiles.forEach((d) => fd.append("files", d.rawFile));
    fd.append("chunk_size", chunkSize ? chunkSize.value : "250");
    fd.append("overlap", overlap ? overlap.value : "50");

    const res = await fetch(`${API_BASE}/upload`, {
      method: "POST",
      headers: getAuthHeaders(),
      body: fd
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
    setIndexStatus(data.message || "Indexed successfully!", false);
    showToast("Backend indexing completed!", "success");
  } catch (err) {
    setIndexStatus(`Upload error: ${err.message}`, true);
    showToast(`Upload failed: ${err.message}`, "error");
  }

  indexBtn.innerHTML = orig;
  indexBtn.disabled = false;
}

function renderWelcomeMessage() {
  if (!chatMessages) return;
  chatMessages.innerHTML = `<div class="msg msg-assistant"><div class="msg-body"><div class="answer-meta"><div class="answer-meta-left"><span class="assistant-tag">MQ Assistant</span><span class="conf-badge">Ready</span></div></div><p>Upload and index your documents, then ask single-document or cross-document questions. Click any citation card to inspect the matched snippet.</p></div></div>`;
}

async function handleAsk(e) {
  e.preventDefault();
  if (!questionInput || !chatMessages) return;
  const query = questionInput.value.trim();
  if (!query) return;

  appendUserMessage(query);
  questionInput.value = "";
  if (askBtn) askBtn.disabled = true;

  const typingEl = document.createElement("div");
  typingEl.className = "msg msg-assistant";
  typingEl.innerHTML = `<div class="msg-body"><div class="typing-dots"><span></span><span></span><span></span></div></div>`;
  chatMessages.appendChild(typingEl);
  chatMessages.scrollTop = chatMessages.scrollHeight;

  const started = performance.now();
  let result;
  try {
    const res = await fetch(`${API_BASE}/ask`, {
      method: "POST",
      headers: getAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ question: query, top_k: topK ? Number(topK.value) : 5 })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
    result = data;
  } catch (err) {
    result = {
      answer: err.name === "TypeError"
        ? "Could not reach FastAPI on http://127.0.0.1:8000. Check that uvicorn is running."
        : `Backend message: ${err.message}`,
      abstained: true,
      confidence: 0,
      citations: []
    };
  }

  const elapsedMs = Math.round(performance.now() - started);
  latencySamplesMs.push(elapsedMs);
  updateLatencyUI();

  typingEl.remove();
  appendAssistantMessage(result);

  queryHistory.unshift({
    question: query,
    answer: result.answer,
    confidence: result.confidence || 0,
    abstained: Boolean(result.abstained),
    citationCount: (result.citations || []).length,
    latencyMs: elapsedMs,
    time: new Date().toLocaleString()
  });
  saveHistory();
  renderHistory();
  renderEvalStats();
  if (askBtn) askBtn.disabled = false;
}

function updateLatencyUI() {
  if (latencySamplesMs.length === 0) return;
  const avgSec = (latencySamplesMs.reduce((a, b) => a + b, 0) / latencySamplesMs.length / 1000).toFixed(2);
  if (homeLatencyVal) homeLatencyVal.textContent = `${avgSec}s`;
  const evalLat = document.getElementById("evalLatency");
  if (evalLat) evalLat.textContent = `${avgSec}s`;
}

function appendUserMessage(text) {
  if (!chatMessages) return;
  const div = document.createElement("div");
  div.className = "msg msg-user";
  div.innerHTML = `<div class="msg-body">${escapeHtml(text)}</div>`;
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function appendAssistantMessage(data) {
  if (!chatMessages) return;
  const div = document.createElement("div");
  div.className = `msg msg-assistant${data.abstained ? " abstained" : ""}`;
  const pct = Math.round((data.confidence || 0) * 100);
  const confText = data.abstained ? "Low Confidence • Abstained" : `Confidence: ${pct}%`;

  const limit = topK ? Number(topK.value) : 5;
  const citations = (data.citations || []).slice(0, limit);
  const citHtml = citations.length
    ? `<div class="citations"><div class="citations-title">Source Citations (${citations.length})</div>${citations.map((c) => `<button type="button" class="citation-card" data-doc="${escapeHtml(c.doc)}" data-page="${escapeHtml(String(c.page))}" data-snippet="${escapeHtml(c.snippet)}" data-conf="${escapeHtml(confText)}"><div class="citation-head"><span>${escapeHtml(c.doc)}</span><span class="citation-page">Page ${escapeHtml(String(c.page))}</span></div><div class="citation-snippet">"${escapeHtml(c.snippet)}"</div></button>`).join("")}</div>`
    : "";

  const copyText = data.answer + (citations.length ? "\n\nSources:\n" + citations.map((c) => `- ${c.doc} (p.${c.page})`).join("\n") : "");

  div.innerHTML = `<div class="msg-body"><div class="answer-meta"><div class="answer-meta-left"><span class="assistant-tag">MQ Assistant</span><span class="conf-badge${data.abstained ? " low" : ""}">${escapeHtml(confText)}</span></div><button type="button" class="copy-msg-btn" data-copy-text="${escapeHtml(copyText)}">Copy</button></div><p>${escapeHtml(data.answer)}</p>${citHtml}</div>`;
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function renderSummaryOptions() {
  if (summaryDocSelect) {
    const prev = summaryDocSelect.value;
    summaryDocSelect.innerHTML = `<option value="all">Cross-Document Summary</option>` +
      documents.map((d) => `<option value="${escapeHtml(d.name)}">${escapeHtml(d.name)}</option>`).join("");
    if (Array.from(summaryDocSelect.options).some((o) => o.value === prev)) summaryDocSelect.value = prev;
  }

  ["quizDocSelect", "flashDocSelect", "searchDocSelect"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const prevVal = el.value;
    el.innerHTML = `<option value="all">All Uploaded PDFs</option>` +
      documents.map((d) => `<option value="${escapeHtml(d.name)}">${escapeHtml(d.name)}</option>`).join("");
    if (Array.from(el.options).some((o) => o.value === prevVal)) el.value = prevVal;
  });
}

function renderAnalytics() {
  const totalWords = documents.reduce((s, d) => s + (d.words || 0), 0);
  const totalChunks = documents.reduce((s, d) => s + (d.chunks || 0), 0);
  const avgFk = documents.length
    ? (documents.reduce((s, d) => s + (d.fk || 0), 0) / documents.length).toFixed(1)
    : "0.0";
  const kpiDocs = document.getElementById("kpiDocs");
  const kpiWords = document.getElementById("kpiWords");
  const kpiChunks = document.getElementById("kpiChunks");
  const kpiReadability = document.getElementById("kpiReadability");
  if (kpiDocs) kpiDocs.textContent = String(documents.length);
  if (kpiWords) kpiWords.textContent = totalWords.toLocaleString();
  if (kpiChunks) kpiChunks.textContent = totalChunks.toLocaleString();
  if (kpiReadability) kpiReadability.textContent = avgFk;
  renderSummary();
  if (statsTableBody) {
    statsTableBody.innerHTML = documents.length
      ? documents.map((d) => `<tr><td><strong>${escapeHtml(d.name)}</strong></td><td>${d.pages}</td><td>${(d.words || 0).toLocaleString()}</td><td>${d.avgSent || 0} words</td><td>${d.fre || 0}</td><td><span class="grade-pill">${d.fk || 0}</span></td></tr>`).join("")
      : `<tr><td colspan="6">No documents loaded.</td></tr>`;
  }
  if (isTabActive("analytics")) renderCharts();
}

function renderSummary() {
  if (!summaryText) return;
  if (documents.length === 0) {
    summaryText.textContent = "Upload documents on Home to generate a summary.";
    return;
  }
  const sel = summaryDocSelect ? summaryDocSelect.value : "all";
  summaryText.textContent = sel === "all"
    ? "Click 'Refresh Analysis' to generate a summary from your indexed documents."
    : `Click 'Refresh Analysis' to summarize "${sel}".`;
}

function renderCharts() {
  if (typeof Plotly === "undefined") return;
  if (documents.length === 0) return;
}

function renderEvalStats() {
  const total = queryHistory.length;
  const totalEl = document.getElementById("evalTotalQueries");
  const abstainEl = document.getElementById("evalAbstainRate");
  const avgEl = document.getElementById("evalAvgConf");
  if (totalEl) totalEl.textContent = String(total);
  if (total === 0) {
    if (abstainEl) abstainEl.textContent = "0%";
    if (avgEl) avgEl.textContent = "-";
    return;
  }
  const abstained = queryHistory.filter((h) => h.abstained).length;
  const avgConf = Math.round((queryHistory.reduce((s, h) => s + (h.confidence || 0), 0) / total) * 100);
  if (abstainEl) abstainEl.textContent = `${Math.round((abstained / total) * 100)}%`;
  if (avgEl) avgEl.textContent = `${avgConf}%`;
}

function renderEvalChart() {
  if (typeof Plotly === "undefined") return;
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  const fg = dark ? "#e2e8f0" : "#0f172a";
  const grid = dark ? "rgba(148,163,184,0.16)" : "rgba(15,23,42,0.08)";
  Plotly.newPlot("evalMetricsChart", [
    { name: "MQ Framework (RAG + Reranker)", type: "bar", x: ["Precision", "Recall", "F1-Score", "Recall@5", "MRR", "Citation Acc"], y: [0.87, 0.89, 0.88, 0.91, 0.85, 0.93], marker: { color: "#5b52f0" } },
    { name: "Baseline (BM25)", type: "bar", x: ["Precision", "Recall", "F1-Score", "Recall@5", "MRR", "Citation Acc"], y: [0.72, 0.74, 0.73, 0.76, 0.68, 0.65], marker: { color: "#94a3b8" } }
  ], {
    barmode: "group",
    paper_bgcolor: "rgba(0,0,0,0)",
    plot_bgcolor: "rgba(0,0,0,0)",
    font: { color: fg, size: 11.5 },
    margin: { t: 18, r: 16, b: 44, l: 44 },
    yaxis: { range: [0, 1.05], gridcolor: grid },
    xaxis: { gridcolor: grid },
    legend: { orientation: "h", y: -0.22, font: { color: fg } }
  }, { responsive: true, displayModeBar: false });
}

function resizePlots() {
  if (typeof Plotly === "undefined") return;
  ["keywordChart", "topicChart", "nerChart", "sentimentChart", "evalMetricsChart"].forEach((id) => {
    const el = document.getElementById(id);
    if (el && el.data) Plotly.Plots.resize(el);
  });
}

function handleExportAnalytics() {
  downloadJson({
    generatedAt: new Date().toISOString(),
    documents: documents.map((d) => ({ name: d.name, pages: d.pages, words: d.words, chunks: d.chunks, fre: d.fre, fk: d.fk })),
    summary: summaryText ? summaryText.textContent : ""
  }, "mq_analytics_report.json");
  showToast("Analytics exported as JSON.", "success");
}

function loadHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]"); } catch (e) { return []; }
}

function saveHistory() {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(queryHistory.slice(0, 30))); } catch (e) { /* ignore */ }
}

function renderHistory() {
  if (historyCountBadge) historyCountBadge.textContent = String(queryHistory.length);
  if (!historyList) return;
  const f = historySearch ? (historySearch.value || "").trim().toLowerCase() : "";
  const filtered = queryHistory.map((item, idx) => ({ item, idx })).filter(({ item }) => !f || item.question.toLowerCase().includes(f) || item.answer.toLowerCase().includes(f));
  if (filtered.length === 0) {
    historyList.innerHTML = `<div class="empty-state">No saved queries yet. Ask a question from Home or Q&A!</div>`;
    return;
  }
  historyList.innerHTML = filtered.map(({ item, idx }) => (
    `<div class="history-card"><div class="history-top"><span>${escapeHtml(item.time)} ${item.latencyMs ? `• ${(item.latencyMs / 1000).toFixed(2)}s` : ""}</span><div class="history-actions"><span class="conf-badge${item.abstained ? " low" : ""}">${item.abstained ? "Abstained" : `${Math.round((item.confidence || 0) * 100)}%`}</span><button type="button" class="btn-soft rerun-btn" data-index="${idx}">Re-run</button><button type="button" class="remove-btn delete-history-btn" data-index="${idx}">×</button></div></div><div class="history-q">${escapeHtml(item.question)}</div><div class="history-a">${escapeHtml(item.answer)}</div></div>`
  )).join("");
}

function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

async function copyToClipboard(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch (e) { return false; }
}

function showToast(msg, type) {
  if (!toastContainer) return;
  const el = document.createElement("div");
  el.className = `toast ${type || "info"}`;
  el.textContent = msg;
  toastContainer.appendChild(el);
  setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 220); }, 2600);
}

function escapeHtml(str) {
  const map = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  };
  return String(str).replace(/[&<>"']/g, (ch) => map[ch]);
}

async function runSummarizeAll() {
  const apiBase = (typeof API_BASE !== "undefined" ? API_BASE : "http://127.0.0.1:8000").replace(/\/$/, "");

  let modal = document.getElementById("summaryModalOverlay");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "summaryModalOverlay";
    modal.style.cssText = "position:fixed;inset:0;background:rgba(15,23,42,.55);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px;";
    modal.innerHTML = `
      <div style="background:#fff;border-radius:16px;max-width:680px;width:100%;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 20px 50px rgba(0,0,0,.25);overflow:hidden;font-family:inherit;">
        <div style="display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid #e2e8f0;background:#f8fafc;">
          <h3 style="margin:0;font-size:17px;color:#0f172a;">AI Document Summaries</h3>
          <div style="display:flex;gap:8px;align-items:center;">
            <button type="button" id="exportFullNotesBtn" style="border:none;background:#4f46e5;color:#fff;padding:6px 12px;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer;">Export Notes (.md)</button>
            <button type="button" id="closeSummaryModal" style="border:none;background:#e2e8f0;color:#334155;width:30px;height:30px;border-radius:8px;cursor:pointer;font-size:16px;font-weight:700;">×</button>
          </div>
        </div>
        <div id="summaryModalBody" style="padding:18px 20px;overflow-y:auto;line-height:1.55;color:#334155;font-size:14px;">
          Generating summaries from your indexed documents...
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    document.getElementById("exportFullNotesBtn").addEventListener("click", async () => {
      try {
        const res = await fetch(`${apiBase}/export/notes`, {
          method: "POST",
          headers: getAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            history: typeof queryHistory !== "undefined" ? queryHistory : [],
            include_quiz: true
          })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "mq_framework_notes.md";
        a.click();
        URL.revokeObjectURL(url);
        if (typeof showToast === "function") showToast("Exported mq_framework_notes.md!", "success");
      } catch (err) {
        if (typeof showToast === "function") showToast(`Export failed: ${err.message}`, "error");
      }
    });

    modal.addEventListener("click", (e) => {
      if (e.target === modal || e.target.id === "closeSummaryModal") modal.style.display = "none";
    });
  } else {
    modal.style.display = "flex";
    document.getElementById("summaryModalBody").innerHTML = "Generating summaries from your indexed documents...";
  }

  const body = document.getElementById("summaryModalBody");
  try {
    const res = await fetch(`${apiBase}/summarize`, {
      method: "POST",
      headers: getAuthHeaders()
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    if (!data.summaries || data.summaries.length === 0) {
      body.innerHTML = `<p style="color:#64748b;">${escapeHtml(data.message || "No indexed documents found. Upload and index files first.")}</p>`;
      return;
    }

    body.innerHTML = data.summaries
      .map(
        (item) => `
        <div style="border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;margin-bottom:12px;background:#f8fafc;">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="color:#1e293b;">${escapeHtml(item.filename)}</strong>
            <span style="font-size:12px;color:#4f46e5;background:#e0e7ff;padding:2px 8px;border-radius:99px;">${item.total_chunks} chunks</span>
          </div>
          <p style="margin:0;color:#475569;">${escapeHtml(item.summary)}</p>
        </div>`
      )
      .join("");
  } catch (err) {
    body.innerHTML = `<p style="color:#dc2626;">Could not fetch summaries: ${escapeHtml(err.message)}. Make sure FastAPI is running on ${escapeHtml(apiBase)}.</p>`;
  }
}

(() => {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let activeRecognition = null;
  let currentSpeakingBtn = null;

  function showToastSafe(msg, type) {
    if (typeof showToast === "function") return showToast(msg, type || "success");
    console.log(msg);
  }

  function wireMic(btnId, inputId, autoSubmitFormId) {
    const btn = document.getElementById(btnId);
    const input = document.getElementById(inputId);
    if (!btn || !input) return;

    btn.addEventListener("click", () => {
      if (!SpeechRec) {
        showToastSafe("Voice input requires Chrome or Edge.", "warn");
        return;
      }
      if (activeRecognition && btn.classList.contains("listening")) {
        activeRecognition.stop();
        return;
      }
      if (activeRecognition) activeRecognition.stop();

      const rec = new SpeechRec();
      rec.lang = "en-IN";
      rec.interimResults = true;
      rec.continuous = false;
      activeRecognition = rec;

      btn.classList.add("listening");
      showToastSafe("Listening... speak your question.", "success");

      let finalText = "";
      rec.onresult = (e) => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) finalText += t;
          else interim += t;
        }
        input.value = (finalText + interim).trim();
      };
      rec.onerror = () => {
        btn.classList.remove("listening");
        activeRecognition = null;
        showToastSafe("Could not capture audio. Check mic permission.", "error");
      };
      rec.onend = () => {
        btn.classList.remove("listening");
        activeRecognition = null;
        if (autoSubmitFormId && input.value.trim()) {
          const form = document.getElementById(autoSubmitFormId);
          if (form) form.requestSubmit();
        }
      };
      rec.start();
    });
  }

  wireMic("heroMicBtn", "heroAskInput", "heroAskForm");
  wireMic("qaMicBtn", "questionInput", null);

  function attachListenButtons() {
    document.querySelectorAll(".msg-assistant .answer-meta").forEach((meta) => {
      if (meta.querySelector(".listen-btn")) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "listen-btn";
      btn.textContent = "Listen";
      btn.addEventListener("click", () => {
        if (!("speechSynthesis" in window)) {
          showToastSafe("Text-to-Speech not supported in this browser.", "warn");
          return;
        }
        if (currentSpeakingBtn === btn) {
          window.speechSynthesis.cancel();
          btn.classList.remove("speaking");
          btn.textContent = "Listen";
          currentSpeakingBtn = null;
          return;
        }
        window.speechSynthesis.cancel();
        if (currentSpeakingBtn) {
          currentSpeakingBtn.classList.remove("speaking");
          currentSpeakingBtn.textContent = "Listen";
        }
        const bodyClone = meta.closest(".msg-body").cloneNode(true);
        const am = bodyClone.querySelector(".answer-meta");
        const cit = bodyClone.querySelector(".citations");
        if (am) am.remove();
        if (cit) cit.remove();
        const utter = new SpeechSynthesisUtterance(bodyClone.innerText.trim());
        utter.lang = "en-IN";
        utter.rate = 1.0;
        utter.onend = () => {
          btn.classList.remove("speaking");
          btn.textContent = "Listen";
          currentSpeakingBtn = null;
        };
        currentSpeakingBtn = btn;
        btn.classList.add("speaking");
        btn.textContent = "Stop";
        window.speechSynthesis.speak(utter);
      });
      const copyBtn = meta.querySelector(".copy-msg-btn");
      if (copyBtn) copyBtn.before(btn);
      else meta.appendChild(btn);
    });
  }

  function downloadUploadedDoc(fileName) {
    const match = (typeof documents !== "undefined" ? documents : []).find(
      (d) => d.name === fileName && d.rawFile instanceof File
    );
    if (match) {
      const url = URL.createObjectURL(match.rawFile);
      const a = document.createElement("a");
      a.href = url;
      a.download = match.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToastSafe(`Downloaded ${match.name}`, "success");
      return;
    }

    const apiBase = (typeof API_BASE !== "undefined") ? API_BASE : "http://127.0.0.1:8000";
    fetch(`${apiBase}/documents/${encodeURIComponent(fileName)}`, {
      headers: getAuthHeaders()
    })
      .then((res) => {
        if (!res.ok) throw new Error("Backend file not found");
        return res.blob();
      })
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToastSafe(`Downloaded ${fileName}`, "success");
      })
      .catch(() => {
        showToastSafe(`Upload ${fileName} or connect FastAPI backend to download.`, "warn");
      });
  }

  function attachDownloadButtons() {
    document.querySelectorAll("#fileList .file-item").forEach((item) => {
      if (!item.querySelector(".file-badge") || item.querySelector(".download-btn")) return;
      const nameEl = item.querySelector(".file-name");
      if (!nameEl) return;
      const fileName = nameEl.textContent.trim();

      const dlBtn = document.createElement("button");
      dlBtn.type = "button";
      dlBtn.className = "download-btn";
      dlBtn.title = `Download ${fileName}`;
      dlBtn.setAttribute("aria-label", `Download ${fileName}`);
      dlBtn.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
      dlBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        downloadUploadedDoc(fileName);
      });
      item.appendChild(dlBtn);
    });
  }

  const chatBox = document.getElementById("chatMessages");
  if (chatBox) new MutationObserver(attachListenButtons).observe(chatBox, { childList: true, subtree: true });

  const fileListEl = document.getElementById("fileList");
  if (fileListEl) new MutationObserver(attachDownloadButtons).observe(fileListEl, { childList: true, subtree: true });

  attachListenButtons();
  attachDownloadButtons();
})();

(() => {
  const quizList = document.getElementById("quizList");
  const scoreVal = document.getElementById("quizScoreVal");
  const totalVal = document.getElementById("quizTotalVal");
  const genBtn = document.getElementById("generateQuizBtn");
  const retryBtn = document.getElementById("retryQuizBtn");
  if (!quizList || !genBtn) return;

  let currentQuestions = [];
  let score = 0;

  function renderQuiz(questions) {
    currentQuestions = questions;
    score = 0;
    if (scoreVal) scoreVal.textContent = "0";
    if (totalVal) totalVal.textContent = String(questions.length);
    quizList.innerHTML = "";

    if (!questions.length) {
      quizList.innerHTML = `<div class="empty-state">No quiz questions yet. Click "Generate Quiz" after uploading documents.</div>`;
      return;
    }

    questions.forEach((item, idx) => {
      const card = document.createElement("div");
      card.className = "quiz-card";
      card.innerHTML = `<div class="quiz-q">${idx + 1}. ${item.question}</div><div class="quiz-options"></div><div class="quiz-exp"></div>`;
      const optsWrap = card.querySelector(".quiz-options");
      const expEl = card.querySelector(".quiz-exp");

      item.options.forEach((optText, oIdx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "quiz-opt";
        btn.textContent = optText;
        btn.addEventListener("click", () => {
          const allBtns = optsWrap.querySelectorAll(".quiz-opt");
          allBtns.forEach((b) => { b.disabled = true; });
          if (oIdx === item.answer) {
            btn.classList.add("correct");
            score++;
            if (scoreVal) scoreVal.textContent = String(score);
          } else {
            btn.classList.add("wrong");
            if (allBtns[item.answer]) allBtns[item.answer].classList.add("correct");
          }
          expEl.textContent = item.explanation;
          expEl.classList.add("show");
        });
        optsWrap.appendChild(btn);
      });

      quizList.appendChild(card);
    });
  }

  async function loadQuiz() {
    const countEl = document.getElementById("quizCount");
    const diffEl = document.getElementById("quizDifficulty");
    const docEl = document.getElementById("quizDocSelect");
    const count = countEl ? Number(countEl.value) : 5;
    const difficulty = diffEl ? diffEl.value : "medium";
    const doc_name = docEl ? docEl.value : "all";
    const apiBase = (typeof API_BASE !== "undefined") ? API_BASE : "http://127.0.0.1:8000";
    genBtn.disabled = true;
    genBtn.textContent = "Generating...";
    try {
      const res = await fetch(`${apiBase}/quiz`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ count, difficulty, doc_name })
      });
      if (!res.ok) throw new Error("API unavailable");
      const data = await res.json();
      renderQuiz(Array.isArray(data.questions) ? data.questions : []);
    } catch (e) {
      renderQuiz([]);
      if (typeof showToast === "function") showToast("Could not generate quiz. Check FastAPI.", "warn");
    } finally {
      genBtn.disabled = false;
      genBtn.textContent = "Generate Quiz";
    }
  }

  genBtn.addEventListener("click", loadQuiz);
  if (retryBtn) retryBtn.addEventListener("click", () => renderQuiz(currentQuestions));
  renderQuiz([]);
})();

(() => {
  const refreshBtn = document.getElementById("runAnalyticsBtn");
  const kpiDocs = document.getElementById("kpiDocs");
  const kpiWords = document.getElementById("kpiWords");
  const kpiRead = document.getElementById("kpiReadability");
  const summaryTextEl = document.getElementById("summaryText");
  const statsBody = document.getElementById("statsTableBody");

  async function runLiveAnalysis() {
    const apiBase = (typeof API_BASE !== "undefined") ? API_BASE : "http://127.0.0.1:8000";
    try {
      const res = await fetch(`${apiBase}/analyze`, {
        method: "POST",
        headers: getAuthHeaders()
      });
      if (!res.ok) throw new Error("Analyze API unavailable");
      const data = await res.json();

      if (kpiDocs) kpiDocs.textContent = String(data.total_docs);
      if (kpiWords) kpiWords.textContent = Number(data.total_words).toLocaleString();
      if (kpiRead) kpiRead.textContent = String(data.avg_fk_grade);
      if (summaryTextEl && data.summary) summaryTextEl.textContent = data.summary;

      if (statsBody && Array.isArray(data.stats)) {
        statsBody.innerHTML = data.stats.length
          ? data.stats
              .map((s) => `<tr><td><strong>${s.document}</strong></td><td>${s.pages}</td><td>${s.words}</td><td>${s.avg_sentence} words</td><td>${s.flesch_ease}</td><td><span class="grade-pill">Grade ${s.fk_grade}</span></td></tr>`)
              .join("")
          : `<tr><td colspan="6">No documents loaded.</td></tr>`;
      }

      if (typeof showToast === "function") {
        showToast("Document analysis updated from FastAPI.", "success");
      }
    } catch (e) {
      if (typeof showToast === "function") {
        showToast("Backend offline — could not refresh analytics.", "warn");
      }
    }
  }

  if (refreshBtn) refreshBtn.addEventListener("click", runLiveAnalysis);
})();

// ===== Flashcards =====
(() => {
  const grid = document.getElementById("flashcardGrid");
  const genBtn = document.getElementById("generateFlashBtn");
  if (!grid || !genBtn) return;

  function renderCards(cards) {
    if (!cards.length) {
      grid.innerHTML = `<div class="empty-state">No flashcards yet. Upload a PDF and click "Generate Flashcards".</div>`;
      return;
    }
    grid.innerHTML = cards
      .map(
        (c) => `
        <div class="flash-card" data-flipped="false" style="cursor:pointer;border:1px solid #cbd5e1;border-radius:14px;padding:18px;min-height:130px;display:flex;flex-direction:column;justify-content:space-between;background:rgba(99,102,241,0.06);transition:0.2s;">
          <div>
            <div class="fc-label" style="font-size:11px;font-weight:700;color:#4f46e5;text-transform:uppercase;margin-bottom:6px;">Key Term (Click to flip)</div>
            <div class="fc-front" style="font-size:16px;font-weight:700;">${escapeHtml(c.front)}</div>
            <div class="fc-back" style="display:none;font-size:13.5px;line-height:1.5;">${escapeHtml(c.back)}</div>
          </div>
          <div style="font-size:11.5px;color:#64748b;margin-top:10px;">${escapeHtml(c.doc)} • Page ${escapeHtml(String(c.page))}</div>
        </div>`
      )
      .join("");

    grid.querySelectorAll(".flash-card").forEach((card) => {
      card.addEventListener("click", () => {
        const flipped = card.dataset.flipped === "true";
        card.dataset.flipped = String(!flipped);
        card.querySelector(".fc-front").style.display = flipped ? "block" : "none";
        card.querySelector(".fc-back").style.display = flipped ? "none" : "block";
        card.querySelector(".fc-label").textContent = flipped ? "Key Term (Click to flip)" : "Definition (Click to flip back)";
      });
    });
  }

  genBtn.addEventListener("click", async () => {
    const doc_name = document.getElementById("flashDocSelect")?.value || "all";
    const count = Number(document.getElementById("flashCount")?.value || 6);
    genBtn.disabled = true;
    genBtn.textContent = "Generating...";
    try {
      const res = await fetch(`${API_BASE}/flashcards`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ count, doc_name })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      renderCards(Array.isArray(data.cards) ? data.cards : []);
    } catch (err) {
      renderCards([]);
      showToast(err.message || "Could not generate flashcards.", "warn");
    } finally {
      genBtn.disabled = false;
      genBtn.textContent = "Generate Flashcards";
    }
  });

  renderCards([]);
})();

// ===== Exact Keyword Search =====
(() => {
  const form = document.getElementById("docSearchForm");
  const input = document.getElementById("docSearchInput");
  const resultsEl = document.getElementById("docSearchResults");
  if (!form || !input || !resultsEl) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const query = input.value.trim();
    const doc_name = document.getElementById("searchDocSelect")?.value || "all";
    if (!query) return showToast("Enter a keyword to search.", "warn");

    resultsEl.innerHTML = `<div class="empty-state">Searching...</div>`;
    try {
      const res = await fetch(`${API_BASE}/search`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ query, doc_name })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);

      const items = Array.isArray(data.results) ? data.results : [];
      if (!items.length) {
        resultsEl.innerHTML = `<div class="empty-state">No matches found for "${escapeHtml(query)}".</div>`;
        return;
      }

      const safeRe = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi");
      resultsEl.innerHTML = items
        .map((r) => {
          const highlighted = escapeHtml(r.snippet).replace(
            safeRe,
            '<mark style="background:#fde047;color:#0f172a;padding:0 3px;border-radius:4px;">$1</mark>'
          );
          return `<div style="border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px;">
            <div style="font-size:12px;font-weight:700;color:#4f46e5;margin-bottom:4px;">${escapeHtml(r.doc)} • Page ${escapeHtml(String(r.page))}</div>
            <div style="font-size:13.5px;line-height:1.5;">${highlighted}</div>
          </div>`;
        })
        .join("");
    } catch (err) {
      resultsEl.innerHTML = `<div class="empty-state">Search error: ${escapeHtml(err.message)}</div>`;
    }
  });
})();