import json
import math
import os
import random
import re
from collections import Counter
from pathlib import Path
from typing import List, Optional

from deep_translator import GoogleTranslator
from docx import Document as DocxDocument
import faiss
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from langdetect import LangDetectException, detect
import numpy as np
from pydantic import BaseModel
import pymupdf
from sentence_transformers import CrossEncoder, SentenceTransformer

from auth import router as auth_router

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
UPLOAD_DIR = DATA_DIR / "uploads"
FAISS_DIR = DATA_DIR / "faiss_index"
DATA_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
FAISS_DIR.mkdir(parents=True, exist_ok=True)

INDEX_PATH = FAISS_DIR / "index.faiss"
META_PATH = FAISS_DIR / "metadata.json"

EMBED_MODEL_NAME = "all-MiniLM-L6-v2"
RERANK_MODEL_NAME = "cross-encoder/ms-marco-MiniLM-L-6-v2"
ABSTENTION_THRESHOLD = 0.15

app = FastAPI(title="Multi-Document QA & Text Analytics API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register /auth/register, /auth/login, /auth/me, /auth/logout
app.include_router(auth_router)

# Lazy-loaded models and FAISS index
_embed_model: SentenceTransformer | None = None
_reranker: CrossEncoder | None = None
index: faiss.IndexFlatIP | None = None
chunks: list[dict] = []
doc_stats: list[dict] = []


def get_embed_model() -> SentenceTransformer:
    global _embed_model
    if _embed_model is None:
        _embed_model = SentenceTransformer(EMBED_MODEL_NAME)
    return _embed_model


def get_reranker() -> CrossEncoder:
    global _reranker
    if _reranker is None:
        _reranker = CrossEncoder(RERANK_MODEL_NAME)
    return _reranker


def save_persisted_index():
    if index is not None and chunks:
        faiss.write_index(index, str(INDEX_PATH))
        META_PATH.write_text(
            json.dumps({"chunks": chunks, "doc_stats": doc_stats}, ensure_ascii=False),
            encoding="utf-8",
        )
    else:
        if INDEX_PATH.exists():
            INDEX_PATH.unlink()
        if META_PATH.exists():
            META_PATH.unlink()


@app.on_event("startup")
def load_persisted_index():
    global index, chunks, doc_stats
    if INDEX_PATH.is_file() and META_PATH.is_file():
        try:
            data = json.loads(META_PATH.read_text(encoding="utf-8"))
            loaded_chunks = data.get("chunks", [])
            loaded_stats = data.get("doc_stats", [])
            loaded_index = faiss.read_index(str(INDEX_PATH))
            if loaded_index.ntotal == len(loaded_chunks) and len(loaded_chunks) > 0:
                index = loaded_index
                chunks = loaded_chunks
                doc_stats = loaded_stats
                print(
                    f"[Startup] Loaded {len(doc_stats)} doc(s), {len(chunks)} chunks from FAISS."
                )
        except Exception as e:
            print(f"[Startup] Could not load persisted index: {e}")


def clean_text(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def extract_pages(file_path: Path) -> list[tuple[int, str]]:
    ext = file_path.suffix.lower()
    pages: list[tuple[int, str]] = []

    if ext == ".pdf":
        with pymupdf.open(str(file_path)) as pdf_doc:
            for page_num, page in enumerate(pdf_doc, start=1):
                text = clean_text(page.get_text("text"))
                if text:
                    pages.append((page_num, text))

    elif ext == ".docx":
        docx_file = DocxDocument(str(file_path))
        parts: list[str] = [p.text.strip() for p in docx_file.paragraphs if p.text.strip()]
        for table in docx_file.tables:
            for row in table.rows:
                row_text = " | ".join(
                    cell.text.strip() for cell in row.cells if cell.text.strip()
                )
                if row_text:
                    parts.append(row_text)

        full_text = clean_text(" ".join(parts))
        if full_text:
            words = full_text.split()
            words_per_page = 350
            for i in range(0, len(words), words_per_page):
                page_num = (i // words_per_page) + 1
                pages.append((page_num, " ".join(words[i : i + words_per_page])))

    elif ext == ".txt":
        raw_text = file_path.read_text(encoding="utf-8", errors="ignore")
        full_text = clean_text(raw_text)
        if full_text:
            words = full_text.split()
            words_per_page = 400
            for i in range(0, len(words), words_per_page):
                page_num = (i // words_per_page) + 1
                pages.append((page_num, " ".join(words[i : i + words_per_page])))

    return pages


def chunk_pages(
    doc_name: str, pages: list[tuple[int, str]], chunk_size: int, overlap: int
) -> list[dict]:
    size = max(50, int(chunk_size))
    ov = max(0, min(int(overlap), size - 10))
    step = max(1, size - ov)

    doc_chunks: list[dict] = []
    for page_num, text in pages:
        words = text.split()
        if not words:
            continue
        for start in range(0, len(words), step):
            window = words[start : start + size]
            if not window:
                break
            chunk_str = " ".join(window)
            doc_chunks.append(
                {
                    "doc": doc_name,
                    "page": page_num,
                    "text": chunk_str,
                }
            )
            if start + size >= len(words):
                break
    return doc_chunks


def logit_to_confidence(raw_score: float) -> float:
    clamped = max(-20.0, min(20.0, float(raw_score)))
    return round(1.0 / (1.0 + math.exp(-clamped)), 4)


def detect_query_language(text: str) -> str:
    try:
        lang = detect(text)
        return lang.lower() if lang else "en"
    except LangDetectException:
        return "en"


def translate_text(text: str, target_lang: str, source_lang: str = "auto") -> str:
    if not text or target_lang == source_lang:
        return text
    try:
        translated = GoogleTranslator(source=source_lang, target=target_lang).translate(
            text
        )
        return translated or text
    except Exception:
        return text


class AskRequest(BaseModel):
    question: str
    top_k: int = 5


class QuizRequest(BaseModel):
    count: int = 5
    difficulty: str = "medium"


@app.get("/")
def root():
    return {
        "message": "Multi-Document QA API is running",
        "docs": "/docs",
        "health": "/health",
    }


@app.get("/health")
def health():
    return {
        "status": "ok",
        "documents": [d["name"] for d in doc_stats],
        "total_chunks": len(chunks),
    }


@app.get("/documents")
def list_documents():
    known_names = {d["name"] for d in doc_stats}
    merged_docs = list(doc_stats)

    if UPLOAD_DIR.exists():
        for fpath in sorted(UPLOAD_DIR.iterdir()):
            if fpath.is_file() and fpath.name not in known_names:
                merged_docs.append(
                    {
                        "name": fpath.name,
                        "size": fpath.stat().st_size,
                        "pages": 0,
                        "words": 0,
                        "chunks": 0,
                    }
                )

    return {
        "documents": merged_docs,
        "total_chunks": len(chunks),
    }


@app.get("/documents/{filename}")
def download_document(filename: str):
    safe_name = os.path.basename(filename)
    for folder in (UPLOAD_DIR, DATA_DIR):
        file_path = folder / safe_name
        if file_path.is_file():
            return FileResponse(
                path=str(file_path),
                filename=safe_name,
                media_type="application/octet-stream",
            )
    raise HTTPException(
        status_code=404,
        detail=f"File '{safe_name}' not found in data/uploads or data folder.",
    )


@app.delete("/documents/{filename}")
def delete_document(filename: str):
    global index, chunks, doc_stats

    safe_name = os.path.basename(filename)
    target = UPLOAD_DIR / safe_name
    deleted_file = False
    if target.is_file():
        target.unlink()
        deleted_file = True

    old_len = len(chunks)
    chunks = [c for c in chunks if c.get("doc") != safe_name]
    doc_stats = [d for d in doc_stats if d.get("name") != safe_name]

    if not deleted_file and len(chunks) == old_len:
        raise HTTPException(status_code=404, detail=f"'{safe_name}' not found.")

    if chunks:
        embed_model = get_embed_model()
        embeddings = embed_model.encode(
            [c["text"] for c in chunks], normalize_embeddings=True
        )
        emb_matrix = np.asarray(embeddings, dtype=np.float32)
        new_index = faiss.IndexFlatIP(emb_matrix.shape[1])
        new_index.add(emb_matrix)
        index = new_index
    else:
        index = None

    save_persisted_index()

    return {
        "status": "deleted",
        "filename": safe_name,
        "remaining_docs": len(doc_stats),
        "remaining_chunks": len(chunks),
    }


@app.post("/upload")
async def upload_documents(
    files: List[UploadFile] = File(...),
    chunk_size: int = Form(250),
    overlap: int = Form(50),
):
    global index, chunks, doc_stats

    allowed_ext = {".pdf", ".docx", ".txt"}
    new_chunks: list[dict] = []
    new_stats: list[dict] = []

    for upload in files:
        if not upload.filename:
            continue
        safe_name = Path(upload.filename).name
        ext = Path(safe_name).suffix.lower()
        if ext not in allowed_ext:
            continue

        save_path = UPLOAD_DIR / safe_name
        content = await upload.read()
        save_path.write_bytes(content)

        pages = extract_pages(save_path)
        file_chunks = chunk_pages(safe_name, pages, chunk_size, overlap)
        word_count = sum(len(text.split()) for _, text in pages)

        if file_chunks:
            new_chunks.extend(file_chunks)
            new_stats.append(
                {
                    "name": safe_name,
                    "pages": len(pages),
                    "words": word_count,
                    "chunks": len(file_chunks),
                }
            )

    if not new_chunks:
        raise HTTPException(
            status_code=400,
            detail="No readable text found in uploaded PDF, DOCX, or TXT files.",
        )

    embed_model = get_embed_model()
    texts = [c["text"] for c in new_chunks]
    embeddings = embed_model.encode(texts, normalize_embeddings=True)
    emb_matrix = np.asarray(embeddings, dtype=np.float32)

    new_index = faiss.IndexFlatIP(emb_matrix.shape[1])
    new_index.add(emb_matrix)

    index = new_index
    chunks = new_chunks
    doc_stats = new_stats

    save_persisted_index()

    return {
        "message": f"Indexed {len(doc_stats)} file(s) ({len(chunks)} chunks, chunk={chunk_size}, overlap={overlap}).",
        "documents": doc_stats,
        "total_chunks": len(chunks),
    }


@app.post("/ask")
def ask_question(payload: AskRequest):
    original_question = payload.question.strip()
    if not original_question:
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    if index is None or not chunks:
        raise HTTPException(
            status_code=400, detail="No documents indexed yet. Upload files first."
        )

    # Auto-detect language from typed text or voice transcript
    detected_lang = detect_query_language(original_question)
    if detected_lang != "en":
        search_question = translate_text(
            original_question, target_lang="en", source_lang="auto"
        )
    else:
        search_question = original_question

    top_k = max(1, min(int(payload.top_k), len(chunks)))
    candidate_k = min(len(chunks), max(top_k * 3, 15))

    embed_model = get_embed_model()
    q_emb = embed_model.encode([search_question], normalize_embeddings=True)
    q_vec = np.asarray(q_emb, dtype=np.float32)

    _, raw_indices = index.search(q_vec, candidate_k)
    valid_indices = [int(i) for i in raw_indices[0] if 0 <= int(i) < len(chunks)]

    if not valid_indices:
        msg = "Information not available in the uploaded documents."
        if detected_lang != "en":
            msg = translate_text(msg, target_lang=detected_lang, source_lang="en")
        return {
            "answer": msg,
            "abstained": True,
            "confidence": 0.0,
            "detected_language": detected_lang,
            "citations": [],
        }

    reranker = get_reranker()
    pairs = [(search_question, chunks[i]["text"]) for i in valid_indices]
    raw_scores = np.atleast_1d(reranker.predict(pairs))

    ranked = sorted(
        zip(valid_indices, [float(s) for s in raw_scores]),
        key=lambda x: x[1],
        reverse=True,
    )
    top_ranked = ranked[:top_k]

    best_score = top_ranked[0][1]
    confidence = logit_to_confidence(best_score)

    if confidence < ABSTENTION_THRESHOLD:
        msg = "Information not available in the uploaded documents. The retrieval score fell below the abstention threshold."
        if detected_lang != "en":
            msg = translate_text(msg, target_lang=detected_lang, source_lang="en")
        return {
            "answer": msg,
            "abstained": True,
            "confidence": confidence,
            "detected_language": detected_lang,
            "citations": [],
        }

    citations = []
    answer_parts = []
    for idx, _score in top_ranked:
        c = chunks[idx]
        snippet = c["text"][:280].strip()
        if len(c["text"]) > 280:
            snippet += "..."
        citations.append(
            {
                "doc": c["doc"],
                "page": c["page"],
                "snippet": snippet,
            }
        )
        if len(answer_parts) < 2:
            excerpt = c["text"][:420].strip()
            if len(c["text"]) > 420:
                excerpt += "..."
            answer_parts.append(excerpt)

    answer = " ".join(answer_parts)
    if detected_lang != "en" and answer:
        answer = translate_text(answer, target_lang=detected_lang, source_lang="en")

    return {
        "answer": answer,
        "abstained": False,
        "confidence": confidence,
        "detected_language": detected_lang,
        "citations": citations,
    }


SAMPLE_QUIZ = [
    {
        "question": "How does Retrieval-Augmented Generation (RAG) primarily reduce hallucinations?",
        "options": [
            "By increasing the model's parameter count during inference",
            "By grounding generated answers in retrieved external document passages",
            "By removing the attention mechanism from the transformer",
            "By training exclusively on synthetic dialogue data",
        ],
        "answer": 1,
        "explanation": "RAG retrieves relevant passages from an external corpus and supplies them as context so the generator cites factual evidence instead of guessing.",
    },
    {
        "question": "What does DPR (Dense Passage Retrieval) use to encode questions and passages?",
        "options": [
            "A single TF-IDF matrix",
            "A dual-encoder BERT architecture producing dense vectors",
            "A rule-based regex matcher",
            "A K-Means centroid table",
        ],
        "answer": 1,
        "explanation": "DPR uses two separate BERT encoders (one for questions, one for passages) trained to maximize inner-product similarity for relevant pairs.",
    },
    {
        "question": "What is the 'Lost in the Middle' phenomenon in long-context LLMs?",
        "options": [
            "Models lose formatting tokens at the end of a prompt",
            "Models retrieve information well at the start and end of context, but struggle in the middle",
            "Models cannot process more than 512 tokens total",
            "Models skip the first sentence of every PDF",
        ],
        "answer": 1,
        "explanation": "Liu et al. (2024) showed a U-shaped performance curve: LLMs recall facts placed near the beginning or end far better than those buried in the middle.",
    },
    {
        "question": "Which metric measures how early the first relevant document appears in ranked retrieval results?",
        "options": [
            "Flesch Reading Ease",
            "Mean Reciprocal Rank (MRR)",
            "Cosine Distance Variance",
            "Token Perplexity",
        ],
        "answer": 1,
        "explanation": "MRR averages 1/rank of the first relevant passage across queries; higher MRR means relevant evidence appears closer to the top.",
    },
    {
        "question": "Why is chunk overlap commonly used when splitting research PDFs for RAG?",
        "options": [
            "To double the GPU memory usage",
            "To preserve context and sentences that span across chunk boundaries",
            "To remove duplicate headers from the PDF",
            "To encrypt the vector database",
        ],
        "answer": 1,
        "explanation": "Adding overlap (e.g., 50 words) ensures key ideas aren't cut in half between consecutive chunks, improving retrieval recall.",
    },
]


@app.post("/quiz")
def generate_quiz(req: QuizRequest):
    n = max(1, min(req.count, len(SAMPLE_QUIZ)))
    questions = random.sample(SAMPLE_QUIZ, n)
    return {
        "difficulty": req.difficulty,
        "count": len(questions),
        "questions": questions,
    }


STOPWORDS = {
    "the", "and", "for", "that", "this", "with", "are", "from", "was", "were",
    "have", "has", "had", "not", "but", "can", "will", "into", "their", "they",
    "more", "than", "also", "such", "when", "which", "using", "used", "based",
    "between", "model", "models", "paper", "results", "data", "show", "shown",
}


def compute_readability(text: str):
    words = re.findall(r"[A-Za-z0-9]+", text)
    sentences = [s.strip() for s in re.split(r"[.!?]+", text) if s.strip()]
    word_count = max(1, len(words))
    sent_count = max(1, len(sentences))
    syllables = sum(max(1, len(re.findall(r"[aeiouyAEIOUY]+", w))) for w in words)

    avg_sent = round(word_count / sent_count, 1)
    flesch = round(206.835 - 1.015 * (word_count / sent_count) - 84.6 * (syllables / word_count), 1)
    fk_grade = round(0.39 * (word_count / sent_count) + 11.8 * (syllables / word_count) - 15.59, 1)
    return {
        "words": len(words),
        "sentences": len(sentences),
        "avg_sentence": avg_sent,
        "flesch_ease": max(0.0, min(100.0, flesch)),
        "fk_grade": max(1.0, fk_grade),
    }


@app.post("/analyze")
def analyze_documents():
    doc_texts = {}
    for c in chunks:
        name = c.get("doc") or c.get("source") or c.get("filename") or "Uploaded_Document.pdf"
        txt = c.get("text") or c.get("content") or ""
        doc_texts[name] = doc_texts.get(name, "") + " " + txt

    if not doc_texts:
        doc_texts = {
            "RAG_Paper_Lewis2020.pdf": (
                "Retrieval-Augmented Generation combines pre-trained parametric memory with a dense "
                "non-parametric index of Wikipedia passages. RAG reduces factual hallucinations and "
                "improves open-domain question answering accuracy across knowledge-intensive tasks."
            ),
            "DPR_Paper_Karpukhin2020.pdf": (
                "Dense Passage Retrieval uses a dual-encoder BERT architecture to learn dense vector "
                "representations for questions and passages. DPR significantly outperforms BM25 on "
                "top-20 passage retrieval accuracy across multiple QA benchmarks."
            ),
            "Lost_in_Middle_Liu2024.pdf": (
                "Long-context language models show a U-shaped performance curve. Models recall "
                "information best at the beginning and end of the context, while accuracy drops "
                "sharply when relevant evidence is placed in the middle."
            ),
        }

    all_text = " ".join(doc_texts.values())
    all_words = [w.lower() for w in re.findall(r"[A-Za-z]{4,}", all_text) if w.lower() not in STOPWORDS]
    top_terms = [{"term": k, "count": v} for k, v in Counter(all_words).most_common(10)]

    stats = []
    total_words = 0
    total_grade = 0.0
    for name, txt in doc_texts.items():
        r = compute_readability(txt)
        total_words += r["words"]
        total_grade += r["fk_grade"]
        stats.append(
            {
                "document": name,
                "pages": max(1, round(r["words"] / 350)),
                "words": r["words"],
                "avg_sentence": r["avg_sentence"],
                "flesch_ease": r["flesch_ease"],
                "fk_grade": r["fk_grade"],
            }
        )

    pos_hits = len(re.findall(r"\b(improve|improves|outperform|accurate|high|best|effective|reduce|reduces)\b", all_text, re.I))
    neg_hits = len(re.findall(r"\b(limit|limitation|drop|drops|hallucination|error|struggle|conflict|fail)\b", all_text, re.I))
    neu_hits = max(1, len(re.findall(r"[.!?]+", all_text)) - (pos_hits + neg_hits))

    first_sents = [s.strip() for s in re.split(r"[.!?]+", all_text) if len(s.strip()) > 25]
    summary = ". ".join(first_sents[:3]) + "." if first_sents else "No text available to summarize."

    return {
        "total_docs": len(doc_texts),
        "total_words": total_words,
        "avg_fk_grade": round(total_grade / max(1, len(doc_texts)), 1),
        "summary": summary,
        "top_terms": top_terms,
        "sentiment": {"positive": pos_hits, "neutral": neu_hits, "critical": neg_hits},
        "stats": stats,
    }


@app.get("/matrix")
def get_comparison_matrix():
    return {
        "rows": [
            {
                "paper": "RAG_Paper_Lewis2020.pdf",
                "methodology": "Parametric seq2seq (BART) + non-parametric dense Wikipedia index",
                "dataset": "Natural Questions, TriviaQA, WebQuestions",
                "model": "RAG-Sequence & RAG-Token (BART-large + DPR)",
                "results": "44.5 EM on NQ; reduces factual hallucinations",
                "limitations": "Higher retrieval latency; fixed static index",
            },
            {
                "paper": "DPR_Paper_Karpukhin2020.pdf",
                "methodology": "Dual-encoder dense passage retrieval using inner product search",
                "dataset": "NQ, TriviaQA, SQuAD, WebQ",
                "model": "BERT-base dual encoders + FAISS",
                "results": "78.4% Top-20 accuracy on NQ (outperforms BM25)",
                "limitations": "Sensitive to domain shift & multi-hop reasoning",
            },
            {
                "paper": "Lost_in_Middle_Liu2024.pdf",
                "methodology": "Controlled position-varying multi-document QA probing",
                "dataset": "Multi-doc QA & KV Retrieval benchmarks",
                "model": "Long-context LLMs (GPT-3.5-Turbo, Claude, MPT)",
                "results": "U-shaped recall curve; sharp drop in middle context",
                "limitations": "Evaluated mainly on English synthetic/QA prompts",
            },
        ]
    }


@app.get("/conflicts")
def get_conflicts():
    return {
        "count": 2,
        "conflicts": [
            {
                "id": "c1",
                "topic": "Retrieval Latency vs. Accuracy",
                "severity": "high",
                "paper_a": "RAG_Paper_Lewis2020.pdf",
                "claim_a": "RAG achieves strong accuracy gains with manageable overhead using MIPS.",
                "paper_b": "DPR_Paper_Karpukhin2020.pdf",
                "claim_b": "Dense retrieval requires significant index memory and tuning for real-time speed.",
            },
            {
                "id": "c2",
                "topic": "Context-Length Recall",
                "severity": "partial",
                "paper_a": "RAG_Paper_Lewis2020.pdf",
                "claim_a": "Supplying multiple top-K passages consistently improves answer grounding.",
                "paper_b": "Lost_in_Middle_Liu2024.pdf",
                "claim_b": "Adding more passages hurts recall when key evidence falls in the middle of the prompt.",
            },
        ],
    }


@app.get("/graph")
def get_evidence_graph():
    return {
        "nodes": [
            {"id": "p1", "label": "RAG (2020)", "type": "paper"},
            {"id": "p2", "label": "DPR (2020)", "type": "paper"},
            {"id": "p3", "label": "Lost in Middle (2024)", "type": "paper"},
            {"id": "m1", "label": "Dense Retrieval", "type": "method"},
            {"id": "m2", "label": "BART Generator", "type": "method"},
            {"id": "d1", "label": "Natural Questions", "type": "dataset"},
        ],
        "edges": [
            {"source": "p1", "target": "m1", "relation": "supports"},
            {"source": "p1", "target": "m2", "relation": "supports"},
            {"source": "p2", "target": "m1", "relation": "supports"},
            {"source": "p1", "target": "d1", "relation": "supports"},
            {"source": "p2", "target": "d1", "relation": "supports"},
            {"source": "p3", "target": "p1", "relation": "contradicts"},
        ],
    }


@app.post("/summarize")
def summarize_all():
    if not chunks:
        return {
            "count": 0,
            "summaries": [],
            "message": "No indexed documents found. Upload files first.",
        }

    by_doc: dict[str, list[str]] = {}
    for c in chunks:
        doc = c.get("doc") or "Unknown"
        text = (c.get("text") or "").strip()
        if text:
            by_doc.setdefault(doc, []).append(text)

    summaries = []
    for doc, texts in by_doc.items():
        combined = " ".join(texts[:3])
        sentences = [
            s.strip()
            for s in re.split(r"[.!?]+", combined)
            if len(s.strip()) > 20
        ]
        summary_text = ". ".join(sentences[:4]) + ("." if sentences else "")
        summaries.append(
            {
                "filename": doc,
                "total_chunks": len(texts),
                "summary": summary_text or "No readable text available.",
            }
        )

    return {"count": len(summaries), "summaries": summaries}


class ExportNotesRequest(BaseModel):
    history: Optional[list[dict]] = None
    include_quiz: bool = False


def build_notes_markdown(history: list[dict] | None = None, include_quiz: bool = False) -> str:
    lines = ["# MQ Framework - Study & Corpus Notes\n"]

    lines.append("## 1. Indexed Documents\n")
    if chunks:
        by_doc: dict[str, list[dict]] = {}
        for c in chunks:
            doc = c.get("doc") or "Unknown"
            by_doc.setdefault(doc, []).append(c)

        for doc, items in by_doc.items():
            lines.append(f"### {doc} ({len(items)} chunks)\n")
            for c in items[:3]:
                page = c.get("page", "?")
                snippet = (c.get("text") or "").strip()[:300]
                lines.append(f"- **Page {page}:** {snippet}...\n")
    else:
        lines.append("_No indexed documents found. Upload files first._\n")

    if history:
        lines.append("## 2. Q&A History\n")
        for i, item in enumerate(history, start=1):
            q = (item.get("question") or "").strip()
            a = (item.get("answer") or "").strip()
            t = item.get("time") or ""
            conf = f"{round(float(item.get('confidence', 0)) * 100)}%"
            lines.append(f"### Q{i}: {q}\n")
            lines.append(f"- **Time:** {t} | **Confidence:** {conf}\n")
            lines.append(f"- **Answer:** {a}\n")

    if include_quiz:
        lines.append("## 3. Practice Quiz Review\n")
        for i, q in enumerate(SAMPLE_QUIZ, start=1):
            lines.append(f"### {i}. {q['question']}\n")
            for o_idx, opt in enumerate(q["options"]):
                mark = " ✅" if o_idx == q["answer"] else ""
                lines.append(f"- {opt}{mark}")
            lines.append(f"\n> **Explanation:** {q['explanation']}\n")

    return "\n".join(lines)


@app.get("/export/notes")
def export_notes():
    md_content = build_notes_markdown()
    return PlainTextResponse(
        content=md_content,
        media_type="text/markdown",
        headers={"Content-Disposition": 'attachment; filename="mq_framework_notes.md"'},
    )


@app.post("/export/notes")
def export_notes_full(payload: ExportNotesRequest):
    md_content = build_notes_markdown(
        history=payload.history,
        include_quiz=payload.include_quiz,
    )
    return PlainTextResponse(
        content=md_content,
        media_type="text/markdown",
        headers={"Content-Disposition": 'attachment; filename="mq_framework_notes.md"'},
    )