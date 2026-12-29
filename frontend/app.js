let useMock = false;
const API_BASE = "http://127.0.0.1:8000";
const HISTORY_KEY = "multi_doc_qa_history_v1";
const THEME_KEY = "multi_doc_qa_theme_v1";
const TOKEN_KEY = "mq_auth_token";
const USER_KEY = "mq_auth_user";

const DEFAULT_SAMPLE_DOCS = [
  { name: "RAG_Paper_Lewis2020.pdf", pages: 19, words: 7850, chunks: 36, avgSent: 22.1, fre: 38.4, fk: 12.8, source: "sample" },
  { name: "DPR_Paper_Karpukhin2020.pdf", pages: 13, words: 5420, chunks: 25, avgSent: 20.6, fre: 41.2, fk: 12.1, source: "sample" },
  { name: "Lost_in_Middle_Liu2024.pdf", pages: 18, words: 5150, chunks: 25, avgSent: 19.8, fre: 42.0, fk: 12.2, source: "sample" }
];

const SAMPLE_MATRIX = [
  {
    paper: "RAG_Paper_Lewis2020.pdf",
    methodology: "Retrieval-Augmented Generation combining dense index + seq2seq decoding",
    dataset: "NQ, TriviaQA, WebQuestions, FEVER",
    model: "DPR (BERT) + BART-large",
    results: "Reduces hallucinations; updates knowledge by swapping index",
    limitations: "Depends heavily on top-K retrieval quality"
  },
  {
    paper: "DPR_Paper_Karpukhin2020.pdf",
    methodology: "Dual-encoder dense passage retrieval with FAISS MIPS lookup",
    dataset: "NQ, TriviaQA, SQuAD, WQ",
    model: "Dual BERT-base encoders",
    results: "Outperforms BM25 on Top-20 recall on most open-domain QA sets",
    limitations: "Weaker than BM25 on exact lexical-match SQuAD queries"
  },
  {
    paper: "Lost_in_Middle_Liu2024.pdf",
    methodology: "Controlled positional evaluation across 10-30 retrieved documents",
    dataset: "Multi-doc QA benchmarks",
    model: "Long-context LLMs (GPT-3.5 / Claude)",
    results: "U-shaped recall drop when evidence sits in middle of prompt",
    limitations: "Diagnostic study; does not propose retrieval re-ranking"
  }
];

const SAMPLE_CONFLICTS = [
  {
    severity: "high",
    title: "Dense Retrieval vs. BM25 on Lexical Overlap",
    score: "82% NLI Contradiction",
    paperA: "RAG_Paper_Lewis2020.pdf (p. 5): Frames dense retrieval as generally stronger for knowledge-intensive QA.",
    paperB: "DPR_Paper_Karpukhin2020.pdf (p. 6): Notes sparse BM25 outperforms dense vectors on SQuAD due to exact token matching.",
    note: "Suggests hybrid dense + sparse ranking is safer across mixed query types."
  },
  {
    severity: "partial",
    title: "Expanding Context Window vs. Accuracy Drop",
    score: "68% Partial Conflict",
    paperA: "RAG_Paper_Lewis2020.pdf (p. 8): Conditioning on more top-K passages provides broader evidence.",
    paperB: "Lost_in_Middle_Liu2024.pdf (p. 3): Large unfiltered contexts degrade recall for evidence buried mid-prompt.",
    note: "Motivates Cross-Encoder re-ranking to send only top-ranked passages."
  }
];

const SAMPLE_GAPS = [
  { title: "Multi-hop reasoning limitations in dense passage retrieval", prio: "High Priority", cls: "prio-high" },
  { title: "Latency trade-offs when chunk size exceeds 500 tokens", prio: "Medium Priority", cls: "prio-med" },
  { title: "Hybrid BM25 + dense scoring on domain PDFs", prio: "Low Priority", cls: "prio-low" }
];

const GRAPH_NODES = [
  { id: "rag", label: "RAG 2020", type: "paper", x: 150, y: 120, meta: "Lewis et al., 2020 • 19 pages • Parametric + non-parametric QA" },
  { id: "dpr", label: "DPR 2020", type: "paper", x: 150, y: 270, meta: "Karpukhin et al., 2020 • 13 pages • Dual BERT dense retriever" },
  { id: "liu", label: "Liu 2024", type: "paper", x: 380, y: 315, meta: "Liu et al., 2024 • 18 pages • Long-context positional drop" },
  { id: "bart", label: "BART Seq2Seq", type: "method", x: 345, y: 75, meta: "Generative sequence-to-sequence answer synthesis" },
  { id: "faiss", label: "FAISS Index", type: "method", x: 360, y: 195, meta: "Fast inner-product dense vector similarity search" },
  { id: "squad", label: "SQuAD", type: "dataset", x: 565, y: 250, meta: "Exact lexical-overlap QA benchmark" },
  { id: "nq", label: "Natural Qs", type: "dataset", x: 565, y: 120, meta: "Open-domain Wikipedia question answering dataset" },
  { id: "c1", label: "Cuts Hallucinations", type: "claim", x: 615, y: 55, meta: "Claim • Verified by DeBERTa NLI (94% support)" },
  { id: "c2", label: "Mid-Context Drop", type: "claim", x: 615, y: 345, meta: "Claim • Contradicts unlimited context-expansion assumption" }
];

const GRAPH_EDGES = [
  { from: "rag", to: "bart", kind: "neutral", label: "uses" },
  { from: "rag", to: "faiss", kind: "neutral", label: "queries" },
  { from: "dpr", to: "faiss", kind: "neutral", label: "builds" },
  { from: "dpr", to: "squad", kind: "neutral", label: "tested on" },
  { from: "rag", to: "nq", kind: "neutral", label: "tested on" },
  { from: "rag", to: "c1", kind: "support", label: "supports" },
  { from: "liu", to: "c2", kind: "conflict", label: "contradicts" },
  { from: "liu", to: "faiss", kind: "neutral", label: "motivates" }
];

let documents = DEFAULT_SAMPLE_DOCS.map((d) => ({ ...d }));
let queryHistory = loadHistory();
let latencySamplesMs = [];
let activeGraphFilter = "all";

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
const homeConflictInspectBtn = document.getElementById("homeConflictInspectBtn");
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

const matrixTableBody = document.getElementById("matrixTableBody");
const exportMatrixCsvBtn = document.getElementById("exportMatrixCsvBtn");
const conflictsList = document.getElementById("conflictsList");
const conflictCountBadge = document.getElementById("conflictCountBadge");
const conflictFilterSelect = document.getElementById("conflictFilterSelect");

const graphSvg = document.getElementById("graphSvg");
const graphFilterBtns = document.querySelectorAll(".g-filter");
const nodeInspectorTitle = document.getElementById("nodeInspectorTitle");
const nodeInspectorType = document.getElementById("nodeInspectorType");
const nodeInspectorMeta = document.getElementById("nodeInspectorMeta");
const nodeInspectorLinks = document.getElementById("nodeInspectorLinks");
const graphGapList = document.getElementById("graphGapList");

const summaryDocSelect = document.getElementById("summaryDocSelect");
const summaryLen = document.getElementById("summaryLen");
const topN = document.getElementById("topN");
const topNVal = document.getElementById("topNVal");
const topicCount = document.getElementById("topicCount");
const copySummaryBtn = document.getElementById("copySummaryBtn");
const summaryText = document.getElementById("summaryText");
const runAnalyticsBtn = document.getElementById("runAnalyticsBtn");
const exportAnalyticsBtn = document.getElementById("exportAnalyticsBtn");
const topicChartTitle = document.getElementById("topicChartTitle");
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
      if (action === "conflicts") switchTab("conflicts");
      if (action === "gaps") switchTab("graph");
      if (action === "eval") switchTab("eval");
    });
  });

  if (homeConflictInspectBtn) homeConflictInspectBtn.addEventListener("click", () => switchTab("conflicts"));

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

      if (removed && !useMock && removed.source !== "sample") {
        try {
          await fetch(`${API_BASE}/documents/${encodeURIComponent(removed.name)}`, { method: "DELETE" });
        } catch (err) { /* ignore if not on backend */ }
      }

      setIndexStatus("File list updated. Click Process & Index.", true);
      if (removed) showToast(`Removed ${removed.name}`, "warn");
    });
  }

  if (restoreSampleBtn) {
    restoreSampleBtn.addEventListener("click", () => {
      documents = DEFAULT_SAMPLE_DOCS.map((d) => ({ ...d }));
      renderFiles();
      renderSummaryOptions();
      renderAnalytics();
      setIndexStatus("Sample workspace restored (3 files).", false);
      showToast("Sample documents restored.", "success");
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
        if (viewerNliBadge) viewerNliBadge.textContent = useMock ? "Preview Grounding" : "Semantic Match";
        if (viewerMetaText) viewerMetaText.textContent = `Confidence: ${citCard.dataset.conf || "-"}`;
      }
    });
  }

  if (exportMatrixCsvBtn) exportMatrixCsvBtn.addEventListener("click", exportMatrixCsv);
  if (conflictFilterSelect) conflictFilterSelect.addEventListener("change", renderConflicts);
  graphFilterBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      graphFilterBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      activeGraphFilter = btn.dataset.type;
      renderGraph();
    });
  });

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
  renderMatrix();
  renderConflicts();
  renderGraph();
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
    modeBadgeText.textContent = "Demo Mode";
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
    const data = await res.json();
    useMock = false;
    updateModeUI();

    try {
      const docRes = await fetch(`${API_BASE}/documents`);
      if (docRes.ok) {
        const docData = await docRes.json();
        if (Array.isArray(docData.documents) && docData.documents.length > 0) {
          docData.documents.forEach((bd) => {
            if (!documents.some((d) => d.name === bd.name)) {
              const estWords = Math.max(250, Math.round((bd.size || 3500) / 14));
              const estPages = bd.pages || Math.max(1, Math.round((bd.size || 45000) / 45000));
              documents.push({
                name: bd.name,
                pages: estPages,
                words: bd.words || estWords,
                chunks: bd.chunks || estimateChunks(bd.words || estWords),
                avgSent: 19.5,
                fre: 44.0,
                fk: 11.4,
                source: "backend"
              });
            }
          });
          renderFiles();
          renderSummaryOptions();
          renderAnalytics();
        }
      }
    } catch (e) { /* ignore */ }

    const count = Array.isArray(data.documents) ? data.documents.length : 0;
    setIndexStatus(
      count > 0
        ? `FastAPI live • ${count} file(s) already indexed.`
        : "FastAPI live • Upload a file & click Process & Index.",
      false
    );
  } catch (e) {
    clearTimeout(timer);
    useMock = true;
    updateModeUI();
    setIndexStatus("Backend offline • Running in Demo Mode.", true);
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
      showToast("Start uvicorn on :8000 or click again for Demo.", "warn");
    }
  } else {
    setIndexStatus("Demo Mode active.", false);
    showToast("Switched to Demo Mode.", "success");
  }
}

function setIndexStatus(msg, isWarn) {
  if (!indexStatus) return;
  indexStatus.textContent = msg;
  indexStatus.classList.toggle("warn", Boolean(isWarn));
}

function renderHomeSnapshots() {
  if (homeTfidfBars) {
    const bars = [
      ["dense retrieval", 92],
      ["hallucination", 78],
      ["passage reranking", 68],
      ["NLI verification", 54]
    ];
    homeTfidfBars.innerHTML = bars
      .map(([label, pct]) => (
        `<div class="tfidf-row"><span>${escapeHtml(label)}</span><div class="tfidf-track"><div class="tfidf-fill" style="width:${pct}%"></div></div></div>`
      ))
      .join("");
  }

  const gapHtml = SAMPLE_GAPS
    .map((g) => (
      `<li class="gap-item"><span class="gap-left"><span class="gap-dot"></span><span>${escapeHtml(g.title)}</span></span><span class="prio-pill ${g.cls}">${escapeHtml(g.prio)}</span></li>`
    ))
    .join("");
  if (homeGapList) homeGapList.innerHTML = gapHtml;
  if (graphGapList) graphGapList.innerHTML = gapHtml;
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
      avgSent: 19.5,
      fre: 44.0,
      fk: 11.4,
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
  if (heroAskInput) heroAskInput.placeholder = `Ask anything across your ${documents.length} uploaded research file(s)...`;
  if (!fileList) return;

  if (documents.length === 0) {
    fileList.innerHTML = `<li class="file-item"><span class="file-info">No files loaded yet.</span></li>`;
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

  if (useMock) {
    await sleep(500);
    documents = documents.map((d) => ({ ...d, chunks: estimateChunks(d.words) }));
    renderFiles();
    renderAnalytics();
    setIndexStatus(`Indexed ${documents.length} file(s) in Demo Mode.`, false);
    showToast("Demo indexing completed!", "success");
  } else {
    try {
      const realFiles = documents.filter((d) => d.rawFile);
      if (realFiles.length === 0) {
        setIndexStatus("Samples are Demo-only. Upload a real PDF, DOCX, or TXT file first.", true);
        showToast("Upload a real file to index on FastAPI.", "warn");
        indexBtn.innerHTML = orig;
        indexBtn.disabled = false;
        return;
      }
      const fd = new FormData();
      realFiles.forEach((d) => fd.append("files", d.rawFile));
      fd.append("chunk_size", chunkSize ? chunkSize.value : "250");
      fd.append("overlap", overlap ? overlap.value : "50");

      const res = await fetch(`${API_BASE}/upload`, { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      setIndexStatus(data.message || "Indexed successfully!", false);
      showToast("Backend indexing completed!", "success");
    } catch (err) {
      setIndexStatus(`Upload error: ${err.message}`, true);
      showToast(`Upload failed: ${err.message}`, "error");
    }
  }

  indexBtn.innerHTML = orig;
  indexBtn.disabled = false;
}

function renderWelcomeMessage() {
  if (!chatMessages) return;
  chatMessages.innerHTML = `<div class="msg msg-assistant"><div class="msg-body"><div class="answer-meta"><div class="answer-meta-left"><span class="assistant-tag">MQ Assistant</span><span class="conf-badge">Ready</span></div></div><p>Ask single-document, cross-document, or comparison questions across your indexed files. Click any returned citation card to inspect the matched snippet in the Evidence Preview panel.</p></div></div>`;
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
  if (useMock) {
    await sleep(420);
    result = buildMockAnswer(query);
  } else {
    try {
      const res = await fetch(`${API_BASE}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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

function buildMockAnswer(query) {
  const q = query.toLowerCase();
  if (["weather", "forecast", "cricket", "recipe", "bitcoin"].some((t) => q.includes(t))) {
    return {
      answer: "Information not available in the uploaded documents. The retrieval score fell below the abstention threshold.",
      abstained: true,
      confidence: 0.12,
      citations: []
    };
  }
  if (q.includes("compare") || q.includes("dpr")) {
    return {
      answer: "RAG combines a dense BERT retriever with a seq2seq BART generator to synthesize grounded answers, whereas DPR handles strictly the dual-encoder retrieval stage using FAISS inner-product search.",
      abstained: false,
      confidence: 0.89,
      citations: [
        { doc: "RAG_Paper_Lewis2020.pdf", page: 2, snippet: "RAG models combine parametric memory (seq2seq generator) with non-parametric memory (dense vector index)." },
        { doc: "DPR_Paper_Karpukhin2020.pdf", page: 4, snippet: "Dense Passage Retrieval encodes questions and passages separately with BERT encoders for MIPS lookup." }
      ]
    };
  }
  if (q.includes("middle") || q.includes("long context")) {
    return {
      answer: "Long-context LLMs display a U-shaped accuracy curve: relevant facts at the start or end of the prompt are recalled well, while evidence buried in the middle is often missed.",
      abstained: false,
      confidence: 0.92,
      citations: [
        { doc: "Lost_in_Middle_Liu2024.pdf", page: 3, snippet: "Performance is often highest when relevant information occurs at the beginning or end of the input context." }
      ]
    };
  }
  return {
    answer: "RAG grounds responses in top-K retrieved passages rather than static memorized weights, cutting hallucinations and allowing knowledge refreshes by re-indexing documents without retraining.",
    abstained: false,
    confidence: 0.91,
    citations: [
      { doc: documents[0] ? documents[0].name : "RAG_Paper_Lewis2020.pdf", page: 5, snippet: "RAG generates responses that are more factual, specific, and diverse than parametric-only baselines." }
    ]
  };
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

function renderMatrix() {
  if (!matrixTableBody) return;
  matrixTableBody.innerHTML = SAMPLE_MATRIX.map((r) => (
    `<tr><td><strong>${escapeHtml(r.paper)}</strong></td><td>${escapeHtml(r.methodology)}</td><td>${escapeHtml(r.dataset)}</td><td>${escapeHtml(r.model)}</td><td>${escapeHtml(r.results)}</td><td>${escapeHtml(r.limitations)}</td></tr>`
  )).join("");
}

function exportMatrixCsv() {
  const headers = ["Paper", "Methodology", "Dataset", "Model", "Key Results", "Limitations"];
  const rows = SAMPLE_MATRIX.map((r) => [r.paper, r.methodology, r.dataset, r.model, r.results, r.limitations]
    .map((v) => `"${String(v).replaceAll('"', '""')}"`).join(","));
  const blob = new Blob([[headers.join(","), ...rows].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "comparison_matrix.csv";
  a.click();
  URL.revokeObjectURL(a.href);
  showToast("Comparison matrix exported as CSV.", "success");
}

function renderConflicts() {
  if (!conflictFilterSelect || !conflictsList || !conflictCountBadge) return;
  const filter = conflictFilterSelect.value;
  const items = SAMPLE_CONFLICTS.filter((c) => filter === "all" || c.severity === filter);
  conflictCountBadge.textContent = `${items.length} conflict${items.length === 1 ? "" : "s"}`;
  conflictsList.innerHTML = items.map((c) => (
    `<div class="conflict-card ${c.severity}"><span class="prio-pill ${c.severity === "high" ? "prio-high" : "prio-med"}">${escapeHtml(c.score)}</span><h4>${escapeHtml(c.title)}</h4><p class="conflict-claim"><strong>Paper A:</strong> ${escapeHtml(c.paperA)}</p><p class="conflict-claim"><strong>Paper B:</strong> ${escapeHtml(c.paperB)}</p><p class="conflict-claim"><em>${escapeHtml(c.note)}</em></p></div>`
  )).join("");
}

function renderGraph() {
  if (!graphSvg) return;
  const visibleNodes = GRAPH_NODES.filter((n) => activeGraphFilter === "all" || n.type === activeGraphFilter);
  const visibleIds = new Set(visibleNodes.map((n) => n.id));
  const colors = { paper: "#5b5bf0", method: "#0d9488", dataset: "#d97706", claim: "#10b981" };

  let svgParts = "";
  for (const e of GRAPH_EDGES) {
    if (!visibleIds.has(e.from) || !visibleIds.has(e.to)) continue;
    const a = GRAPH_NODES.find((n) => n.id === e.from);
    const b = GRAPH_NODES.find((n) => n.id === e.to);
    const stroke = e.kind === "support" ? "#10b981" : e.kind === "conflict" ? "#ef4444" : "#94a3b8";
    const dash = e.kind === "conflict" ? `stroke-dasharray="5 4"` : "";
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2 - 6;
    svgParts += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${stroke}" stroke-width="2" ${dash} opacity="0.85"/>`;
    svgParts += `<text x="${mx}" y="${my}" text-anchor="middle" font-size="10" fill="${stroke}" font-weight="600">${escapeHtml(e.label)}</text>`;
  }

  for (const n of visibleNodes) {
    const fill = n.id === "c2" ? "#ef4444" : colors[n.type];
    svgParts += `<g class="graph-node" data-id="${n.id}" style="cursor:pointer;"><circle cx="${n.x}" cy="${n.y}" r="26" fill="${fill}" opacity="0.16"/><circle cx="${n.x}" cy="${n.y}" r="18" fill="${fill}" stroke="#ffffff" stroke-width="2.5"/><text x="${n.x}" y="${n.y + 34}" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor">${escapeHtml(n.label)}</text></g>`;
  }

  graphSvg.innerHTML = svgParts;
  graphSvg.querySelectorAll(".graph-node").forEach((g) => {
    g.addEventListener("click", () => {
      const node = GRAPH_NODES.find((n) => n.id === g.dataset.id);
      if (!node) return;
      if (nodeInspectorTitle) nodeInspectorTitle.textContent = node.label;
      if (nodeInspectorType) nodeInspectorType.textContent = node.type.toUpperCase();
      if (nodeInspectorMeta) nodeInspectorMeta.textContent = node.meta;
      const connected = GRAPH_EDGES.filter((e) => e.from === node.id || e.to === node.id);
      if (nodeInspectorLinks) {
        nodeInspectorLinks.innerHTML = connected.map((e) => {
          const otherId = e.from === node.id ? e.to : e.from;
          const other = GRAPH_NODES.find((x) => x.id === otherId);
          return `<li><strong>${escapeHtml(e.label)}</strong> → ${escapeHtml(other ? other.label : otherId)}</li>`;
        }).join("");
      }
    });
  });
}

function renderSummaryOptions() {
  if (!summaryDocSelect) return;
  const prev = summaryDocSelect.value;
  summaryDocSelect.innerHTML = `<option value="all">Cross-Document Summary</option>` +
    documents.map((d) => `<option value="${escapeHtml(d.name)}">${escapeHtml(d.name)}</option>`).join("");
  if (Array.from(summaryDocSelect.options).some((o) => o.value === prev)) summaryDocSelect.value = prev;
}

function renderAnalytics() {
  const totalWords = documents.reduce((s, d) => s + d.words, 0);
  const totalChunks = documents.reduce((s, d) => s + d.chunks, 0);
  const avgFk = documents.length ? (documents.reduce((s, d) => s + d.fk, 0) / documents.length).toFixed(1) : "0.0";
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
      ? documents.map((d) => `<tr><td><strong>${escapeHtml(d.name)}</strong></td><td>${d.pages}</td><td>${d.words.toLocaleString()}</td><td>${d.avgSent} words</td><td>${d.fre}</td><td><span class="grade-pill">${d.fk}</span></td></tr>`).join("")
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
  const len = summaryLen ? summaryLen.value : "medium";
  const sel = summaryDocSelect ? summaryDocSelect.value : "all";
  const map = {
    short: "The corpus focuses on dense retrieval (DPR), grounded generation (RAG), and long-context positional recall drops.",
    medium: "Lewis et al. (2020) pair dense retrieval with seq2seq generation to cut hallucinations, Karpukhin et al. (2020) introduce dual-encoder BERT retrieval over FAISS, and Liu et al. (2024) show LLMs lose track of mid-context evidence.",
    detailed: "This multi-paper corpus bridges three stages of grounded QA: (1) learned dense passage indexing in FAISS, (2) RAG conditioning to improve factuality without retraining model weights, and (3) positional attention analysis motivating selective Cross-Encoder re-ranking."
  };
  summaryText.textContent = sel === "all"
    ? map[len]
    : `Preview ${len} summary for "${sel}".`;
}

function renderCharts() {
  if (typeof Plotly === "undefined") return;
  const n = topN ? Number(topN.value) : 8;
  const dark = document.documentElement.getAttribute("data-theme") === "dark";
  const fg = dark ? "#e2e8f0" : "#0f172a";
  const grid = dark ? "rgba(148,163,184,0.16)" : "rgba(15,23,42,0.08)";
  const base = { paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: fg, size: 11 }, margin: { t: 12, r: 16, b: 48, l: 48 }, xaxis: { gridcolor: grid }, yaxis: { gridcolor: grid } };

  const kw = [
    ["dense passage retrieval", 0.78], ["retrieval augmented gen", 0.74], ["long context window", 0.69],
    ["semantic vector search", 0.66], ["non-parametric memory", 0.62], ["dual encoder bert", 0.59],
    ["factual hallucinations", 0.56], ["faiss mips index", 0.53], ["top-k reranking", 0.5],
    ["positional recall drop", 0.48], ["smart chunk overlap", 0.45], ["citation verification", 0.43]
  ].slice(0, n).reverse();

  Plotly.newPlot("keywordChart", [{ type: "bar", orientation: "h", x: kw.map((d) => d[1]), y: kw.map((d) => d[0]), marker: { color: "#5b52f0" } }], { ...base, margin: { t: 10, r: 16, b: 36, l: 158 } }, { responsive: true, displayModeBar: false });

  const mode = topicCount ? topicCount.value : "auto";
  if (topicChartTitle) topicChartTitle.textContent = mode === "auto" ? "Topic Clusters (BERTopic)" : `Topic Clusters (K-Means, k=${mode})`;
  const sets = {
    auto: [["Dense Retrieval", 34], ["RAG Generation", 28], ["Long-Context", 24], ["Evaluation", 14]],
    "3": [["Retrieval & FAISS", 41], ["Grounded QA", 33], ["Long-Context", 26]],
    "4": [["Dense Vectors", 31], ["RAG Decoding", 27], ["Context Drop", 25], ["Benchmarks", 17]],
    "5": [["FAISS", 24], ["RAG", 23], ["Context Drop", 22], ["Datasets", 18], ["Hybrid BM25", 13]]
  };
  const topics = sets[mode] || sets.auto;
  Plotly.newPlot("topicChart", [{ type: "bar", x: topics.map((t) => t[0]), y: topics.map((t) => t[1]), marker: { color: ["#5b52f0", "#0d9488", "#3b66f5", "#f59e0b", "#f43f5e"] } }], base, { responsive: true, displayModeBar: false });

  const ner = [["RAG", 64], ["BERT", 48], ["DPR", 44], ["Wikipedia", 36], ["FAISS", 31], ["BART", 29], ["BM25", 27], ["SQuAD", 25]].slice(0, n);
  Plotly.newPlot("nerChart", [{ type: "bar", x: ner.map((d) => d[0]), y: ner.map((d) => d[1]), marker: { color: "#0d9488" } }], base, { responsive: true, displayModeBar: false });

  Plotly.newPlot("sentimentChart", [{ type: "pie", hole: 0.54, labels: ["Technical (Neutral)", "Positive Findings", "Limitations"], values: [68, 21, 11], marker: { colors: ["#5b52f0", "#10b981", "#f43f5e"] }, textfont: { color: "#fff" } }], { ...base, margin: { t: 10, r: 10, b: 10, l: 10 }, showlegend: true, legend: { orientation: "h", y: -0.05, font: { color: fg } } }, { responsive: true, displayModeBar: false });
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
  return String(str)
    .replaceAll("&", "\x26amp;")
    .replaceAll("<", "\x26lt;")
    .replaceAll(">", "\x26gt;")
    .replaceAll('"', "\x26quot;")
    .replaceAll("'", "\x26#39;");
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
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
          headers: { "Content-Type": "application/json" },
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
    const res = await fetch(`${apiBase}/summarize`, { method: "POST" });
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
    fetch(`${apiBase}/documents/${encodeURIComponent(fileName)}`)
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
  const FALLBACK_QUIZ = [
    {
      question: "How does Retrieval-Augmented Generation (RAG) primarily reduce hallucinations?",
      options: [
        "By increasing the model's parameter count during inference",
        "By grounding generated answers in retrieved external document passages",
        "By removing the attention mechanism from the transformer",
        "By training exclusively on synthetic dialogue data"
      ],
      answer: 1,
      explanation: "RAG retrieves relevant passages from an external corpus and supplies them as context so answers stay grounded in evidence."
    },
    {
      question: "What does DPR (Dense Passage Retrieval) use to encode questions and passages?",
      options: [
        "A single TF-IDF matrix",
        "A dual-encoder BERT architecture producing dense vectors",
        "A rule-based regex matcher",
        "A K-Means centroid table"
      ],
      answer: 1,
      explanation: "DPR uses two separate BERT encoders trained to maximize similarity between relevant question-passage pairs."
    },
    {
      question: "What is the 'Lost in the Middle' phenomenon in long-context LLMs?",
      options: [
        "Models lose formatting tokens at the end of a prompt",
        "Models recall information well at the start and end, but struggle in the middle",
        "Models cannot process more than 512 tokens total",
        "Models skip the first sentence of every PDF"
      ],
      answer: 1,
      explanation: "Liu et al. (2024) showed a U-shaped curve where LLMs perform worst on evidence placed in the middle of long contexts."
    },
    {
      question: "Which metric measures how early the first relevant document appears in ranked retrieval results?",
      options: [
        "Flesch Reading Ease",
        "Mean Reciprocal Rank (MRR)",
        "Cosine Distance Variance",
        "Token Perplexity"
      ],
      answer: 1,
      explanation: "MRR averages 1/rank of the first relevant result across queries."
    },
    {
      question: "Why is chunk overlap commonly used when splitting research PDFs for RAG?",
      options: [
        "To double the GPU memory usage",
        "To preserve context and sentences that span across chunk boundaries",
        "To remove duplicate headers from the PDF",
        "To encrypt the vector database"
      ],
      answer: 1,
      explanation: "Overlap ensures key ideas are not cut in half between consecutive chunks."
    }
  ];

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
    const count = countEl ? Number(countEl.value) : 5;
    const difficulty = diffEl ? diffEl.value : "medium";
    const apiBase = (typeof API_BASE !== "undefined") ? API_BASE : "http://127.0.0.1:8000";
    genBtn.disabled = true;
    genBtn.textContent = "Generating...";
    try {
      const res = await fetch(`${apiBase}/quiz`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count, difficulty })
      });
      if (!res.ok) throw new Error("API unavailable");
      const data = await res.json();
      renderQuiz(data.questions || FALLBACK_QUIZ.slice(0, count));
    } catch (e) {
      renderQuiz(FALLBACK_QUIZ.slice(0, count));
    } finally {
      genBtn.disabled = false;
      genBtn.textContent = "Generate Quiz";
    }
  }

  genBtn.addEventListener("click", loadQuiz);
  if (retryBtn) retryBtn.addEventListener("click", () => renderQuiz(currentQuestions.length ? currentQuestions : FALLBACK_QUIZ));
  renderQuiz(FALLBACK_QUIZ);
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
      const res = await fetch(`${apiBase}/analyze`, { method: "POST" });
      if (!res.ok) throw new Error("Analyze API unavailable");
      const data = await res.json();

      if (kpiDocs) kpiDocs.textContent = String(data.total_docs);
      if (kpiWords) kpiWords.textContent = Number(data.total_words).toLocaleString();
      if (kpiRead) kpiRead.textContent = String(data.avg_fk_grade);
      if (summaryTextEl && data.summary) summaryTextEl.textContent = data.summary;

      if (statsBody && Array.isArray(data.stats)) {
        statsBody.innerHTML = data.stats
          .map((s) => `<tr><td><strong>${s.document}</strong></td><td>${s.pages}</td><td>${s.words}</td><td>${s.avg_sentence} words</td><td>${s.flesch_ease}</td><td><span class="grade-pill">Grade ${s.fk_grade}</span></td></tr>`)
          .join("");
      }

      if (typeof showToast === "function") {
        showToast("Document analysis updated from FastAPI.", "success");
      }
    } catch (e) {
      if (typeof showToast === "function") {
        showToast("Backend offline — showing sample analytics.", "warn");
      }
    }
  }

  if (refreshBtn) refreshBtn.addEventListener("click", runLiveAnalysis);
})();