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
from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from langdetect import LangDetectException, detect
import numpy as np
from pydantic import BaseModel
import pymupdf
from sentence_transformers import CrossEncoder, SentenceTransformer

from auth import _extract_bearer, _get_user_by_token, router as auth_router

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
USERS_DIR = DATA_DIR / "users"
DATA_DIR.mkdir(parents=True, exist_ok=True)
USERS_DIR.mkdir(parents=True, exist_ok=True)

EMBED_MODEL_NAME = "all-MiniLM-L6-v2"
RERANK_MODEL_NAME = "cross-encoder/ms-marco-MiniLM-L-6-v2"
ABSTENTION_THRESHOLD = 0.15

STOPWORDS = {
    "the", "and", "for", "that", "this", "with", "are", "from", "was", "were",
    "have", "has", "had", "not", "but", "can", "will", "into", "their", "they",
    "more", "than", "also", "such", "when", "which", "using", "used", "based",
    "between", "model", "models", "paper", "results", "data", "show", "shown",
}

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

# Lazy-loaded models (shared across users to save RAM)
_embed_model: SentenceTransformer | None = None
_reranker: CrossEncoder | None = None

# In-memory cache of per-user FAISS state: { user_id: (index, chunks, doc_stats) }
_user_store: dict[int, tuple[Optional[faiss.IndexFlatIP], list[dict], list[dict]]] = {}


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


def get_current_user_id(authorization: Optional[str]) -> int:
    token = _extract_bearer(authorization)
    user = _get_user_by_token(token)
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Please log in to access your documents.",
        )
    return int(user["id"])


def get_user_paths(user_id: int) -> tuple[Path, Path, Path]:
    base = USERS_DIR / str(user_id)
    upload_dir = base / "uploads"
    faiss_dir = base / "faiss_index"
    upload_dir.mkdir(parents=True, exist_ok=True)
    faiss_dir.mkdir(parents=True, exist_ok=True)
    return upload_dir, faiss_dir / "index.faiss", faiss_dir / "metadata.json"


def load_user_state(user_id: int):
    if user_id in _user_store:
        return _user_store[user_id]

    _, index_path, meta_path = get_user_paths(user_id)
    if index_path.is_file() and meta_path.is_file():
        try:
            data = json.loads(meta_path.read_text(encoding="utf-8"))
            loaded_chunks = data.get("chunks", [])
            loaded_stats = data.get("doc_stats", [])
            loaded_index = faiss.read_index(str(index_path))
            if loaded_index.ntotal == len(loaded_chunks) and len(loaded_chunks) > 0:
                _user_store[user_id] = (loaded_index, loaded_chunks, loaded_stats)
                return _user_store[user_id]
        except Exception as e:
            print(f"[User {user_id}] Could not load persisted index: {e}")

    _user_store[user_id] = (None, [], [])
    return _user_store[user_id]


def save_user_state(
    user_id: int,
    u_index: Optional[faiss.IndexFlatIP],
    u_chunks: list[dict],
    u_stats: list[dict],
):
    _user_store[user_id] = (u_index, u_chunks, u_stats)
    _, index_path, meta_path = get_user_paths(user_id)
    if u_index is not None and u_chunks:
        faiss.write_index(u_index, str(index_path))
        meta_path.write_text(
            json.dumps({"chunks": u_chunks, "doc_stats": u_stats}, ensure_ascii=False),
            encoding="utf-8",
        )
    else:
        if index_path.exists():
            index_path.unlink()
        if meta_path.exists():
            meta_path.unlink()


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
    doc_name: Optional[str] = None


class FlashcardRequest(BaseModel):
    count: int = 6
    doc_name: Optional[str] = None


class SearchRequest(BaseModel):
    query: str
    doc_name: Optional[str] = None


class ExportNotesRequest(BaseModel):
    history: Optional[list[dict]] = None
    include_quiz: bool = False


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
        "active_users_loaded": len(_user_store),
    }


@app.get("/documents")
def list_documents(authorization: Optional[str] = Header(default=None)):
    user_id = get_current_user_id(authorization)
    upload_dir, _, _ = get_user_paths(user_id)
    _, u_chunks, u_stats = load_user_state(user_id)

    known_names = {d["name"] for d in u_stats}
    merged_docs = list(u_stats)

    if upload_dir.exists():
        for fpath in sorted(upload_dir.iterdir()):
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
        "total_chunks": len(u_chunks),
    }


@app.get("/documents/{filename}")
def download_document(
    filename: str,
    authorization: Optional[str] = Header(default=None),
):
    user_id = get_current_user_id(authorization)
    upload_dir, _, _ = get_user_paths(user_id)
    safe_name = os.path.basename(filename)
    file_path = upload_dir / safe_name

    if file_path.is_file():
        return FileResponse(
            path=str(file_path),
            filename=safe_name,
            media_type="application/octet-stream",
        )
    raise HTTPException(
        status_code=404,
        detail=f"File '{safe_name}' not found in your uploads.",
    )


@app.delete("/documents/{filename}")
def delete_document(
    filename: str,
    authorization: Optional[str] = Header(default=None),
):
    user_id = get_current_user_id(authorization)
    upload_dir, _, _ = get_user_paths(user_id)
    _, u_chunks, u_stats = load_user_state(user_id)

    safe_name = os.path.basename(filename)
    target = upload_dir / safe_name
    deleted_file = False
    if target.is_file():
        target.unlink()
        deleted_file = True

    old_len = len(u_chunks)
    new_chunks = [c for c in u_chunks if c.get("doc") != safe_name]
    new_stats = [d for d in u_stats if d.get("name") != safe_name]

    if not deleted_file and len(new_chunks) == old_len:
        raise HTTPException(status_code=404, detail=f"'{safe_name}' not found.")

    if new_chunks:
        embed_model = get_embed_model()
        embeddings = embed_model.encode(
            [c["text"] for c in new_chunks], normalize_embeddings=True
        )
        emb_matrix = np.asarray(embeddings, dtype=np.float32)
        new_index = faiss.IndexFlatIP(emb_matrix.shape[1])
        new_index.add(emb_matrix)
    else:
        new_index = None

    save_user_state(user_id, new_index, new_chunks, new_stats)

    return {
        "status": "deleted",
        "filename": safe_name,
        "remaining_docs": len(new_stats),
        "remaining_chunks": len(new_chunks),
    }


@app.post("/upload")
async def upload_documents(
    files: List[UploadFile] = File(...),
    chunk_size: int = Form(250),
    overlap: int = Form(50),
    authorization: Optional[str] = Header(default=None),
):
    user_id = get_current_user_id(authorization)
    upload_dir, _, _ = get_user_paths(user_id)
    _, existing_chunks, existing_stats = load_user_state(user_id)

    allowed_ext = {".pdf", ".docx", ".txt"}
    added_chunks: list[dict] = []
    added_stats: list[dict] = []
    replaced_names: set[str] = set()

    for upload in files:
        if not upload.filename:
            continue
        safe_name = Path(upload.filename).name
        ext = Path(safe_name).suffix.lower()
        if ext not in allowed_ext:
            continue

        save_path = upload_dir / safe_name
        content = await upload.read()
        save_path.write_bytes(content)

        pages = extract_pages(save_path)
        file_chunks = chunk_pages(safe_name, pages, chunk_size, overlap)
        word_count = sum(len(text.split()) for _, text in pages)

        if file_chunks:
            replaced_names.add(safe_name)
            added_chunks.extend(file_chunks)
            added_stats.append(
                {
                    "name": safe_name,
                    "pages": len(pages),
                    "words": word_count,
                    "chunks": len(file_chunks),
                }
            )

    if not added_chunks:
        raise HTTPException(
            status_code=400,
            detail="No readable text found in uploaded PDF, DOCX, or TXT files.",
        )

    merged_chunks = [c for c in existing_chunks if c.get("doc") not in replaced_names]
    merged_stats = [d for d in existing_stats if d.get("name") not in replaced_names]
    merged_chunks.extend(added_chunks)
    merged_stats.extend(added_stats)

    embed_model = get_embed_model()
    texts = [c["text"] for c in merged_chunks]
    embeddings = embed_model.encode(texts, normalize_embeddings=True)
    emb_matrix = np.asarray(embeddings, dtype=np.float32)

    new_index = faiss.IndexFlatIP(emb_matrix.shape[1])
    new_index.add(emb_matrix)

    save_user_state(user_id, new_index, merged_chunks, merged_stats)

    return {
        "message": f"Indexed {len(added_stats)} new file(s). Total: {len(merged_stats)} doc(s), {len(merged_chunks)} chunks.",
        "documents": merged_stats,
        "total_chunks": len(merged_chunks),
    }


@app.post("/ask")
def ask_question(
    payload: AskRequest,
    authorization: Optional[str] = Header(default=None),
):
    user_id = get_current_user_id(authorization)
    u_index, u_chunks, _ = load_user_state(user_id)

    original_question = payload.question.strip()
    if not original_question:
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    if u_index is None or not u_chunks:
        raise HTTPException(
            status_code=400, detail="No documents indexed yet. Upload files first."
        )

    detected_lang = detect_query_language(original_question)
    if detected_lang != "en":
        search_question = translate_text(
            original_question, target_lang="en", source_lang="auto"
        )
    else:
        search_question = original_question

    top_k = max(1, min(int(payload.top_k), len(u_chunks)))
    candidate_k = min(len(u_chunks), max(top_k * 3, 15))

    embed_model = get_embed_model()
    q_emb = embed_model.encode([search_question], normalize_embeddings=True)
    q_vec = np.asarray(q_emb, dtype=np.float32)

    _, raw_indices = u_index.search(q_vec, candidate_k)
    valid_indices = [int(i) for i in raw_indices[0] if 0 <= int(i) < len(u_chunks)]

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
    pairs = [(search_question, u_chunks[i]["text"]) for i in valid_indices]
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
        c = u_chunks[idx]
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


@app.post("/quiz")
def generate_quiz(
    req: QuizRequest,
    authorization: Optional[str] = Header(default=None),
):
    user_id = get_current_user_id(authorization)
    _, u_chunks, _ = load_user_state(user_id)

    if not u_chunks:
        raise HTTPException(
            status_code=400,
            detail="No documents uploaded yet. Please upload and index a PDF first.",
        )

    target_chunks = u_chunks
    if req.doc_name and req.doc_name != "all":
        target_chunks = [c for c in u_chunks if c.get("doc") == req.doc_name]
        if not target_chunks:
            raise HTTPException(
                status_code=400,
                detail=f"No indexed text found for '{req.doc_name}'.",
            )

    candidate_sentences = []
    for c in target_chunks:
        doc_name = c.get("doc", "Document")
        page = c.get("page", 1)
        text = c.get("text", "")
        for sent in re.split(r"(?<=[.!?])\s+", text):
            sent = sent.strip()
            words = re.findall(r"[A-Za-z]{4,}", sent)
            if 10 <= len(sent.split()) <= 35 and len(words) >= 4:
                candidate_sentences.append((sent, doc_name, page))

    keyword_pool = list({
        w for sent, _, _ in candidate_sentences
        for w in re.findall(r"[A-Za-z]{5,}", sent)
        if w.lower() not in STOPWORDS
    })

    if not candidate_sentences or len(keyword_pool) < 4:
        raise HTTPException(
            status_code=400,
            detail="Not enough readable text in the selected PDF to generate a quiz.",
        )

    random.shuffle(candidate_sentences)
    target_count = max(1, min(int(req.count), len(candidate_sentences), 15))
    questions = []
    used_answers = set()

    for sent, doc_name, page in candidate_sentences:
        if len(questions) >= target_count:
            break

        kws = [
            w for w in re.findall(r"\b[A-Za-z]{5,}\b", sent)
            if w.lower() not in STOPWORDS and w.lower() not in used_answers
        ]
        if not kws:
            continue

        answer_word = max(kws, key=len) if req.difficulty == "hard" else random.choice(kws)
        blanked_sent = re.sub(rf"\b{re.escape(answer_word)}\b", "______", sent, count=1)

        distractors_pool = [w for w in keyword_pool if w.lower() != answer_word.lower()]
        if len(distractors_pool) < 3:
            continue
        distractors = random.sample(distractors_pool, 3)

        options = distractors + [answer_word]
        random.shuffle(options)
        answer_idx = options.index(answer_word)

        used_answers.add(answer_word.lower())
        questions.append({
            "question": f'According to {doc_name} (p. {page}), fill in the blank:\n"{blanked_sent}"',
            "options": options,
            "answer": answer_idx,
            "explanation": f"From {doc_name} (Page {page}): {sent}",
        })

    if not questions:
        raise HTTPException(
            status_code=400,
            detail="Could not generate quiz questions from the selected document.",
        )

    return {
        "difficulty": req.difficulty,
        "count": len(questions),
        "questions": questions,
    }


@app.post("/flashcards")
def generate_flashcards(
    req: FlashcardRequest,
    authorization: Optional[str] = Header(default=None),
):
    user_id = get_current_user_id(authorization)
    _, u_chunks, _ = load_user_state(user_id)

    if not u_chunks:
        raise HTTPException(
            status_code=400,
            detail="No documents uploaded yet. Upload a PDF first.",
        )

    target_chunks = u_chunks
    if req.doc_name and req.doc_name != "all":
        target_chunks = [c for c in u_chunks if c.get("doc") == req.doc_name]
        if not target_chunks:
            raise HTTPException(
                status_code=400,
                detail=f"No indexed text found for '{req.doc_name}'.",
            )

    cards = []
    seen_terms = set()
    shuffled_chunks = list(target_chunks)
    random.shuffle(shuffled_chunks)
    target_count = max(1, min(int(req.count), 12))

    for c in shuffled_chunks:
        doc_name = c.get("doc", "Document")
        page = c.get("page", 1)
        for sent in re.split(r"(?<=[.!?])\s+", c.get("text", "")):
            sent = sent.strip()
            if not (10 <= len(sent.split()) <= 35):
                continue
            words = [
                w for w in re.findall(r"\b[A-Za-z]{6,}\b", sent)
                if w.lower() not in STOPWORDS
            ]
            if not words:
                continue
            term = max(words, key=len)
            if term.lower() in seen_terms:
                continue
            seen_terms.add(term.lower())
            cards.append({
                "front": term,
                "back": sent,
                "doc": doc_name,
                "page": page,
            })
            if len(cards) >= target_count:
                break
        if len(cards) >= target_count:
            break

    return {"count": len(cards), "cards": cards}


@app.post("/search")
def search_documents(
    req: SearchRequest,
    authorization: Optional[str] = Header(default=None),
):
    user_id = get_current_user_id(authorization)
    _, u_chunks, _ = load_user_state(user_id)

    q = req.query.strip()
    if not q:
        raise HTTPException(status_code=400, detail="Search keyword cannot be empty.")
    if not u_chunks:
        return {"query": q, "count": 0, "results": []}

    target_chunks = u_chunks
    if req.doc_name and req.doc_name != "all":
        target_chunks = [c for c in u_chunks if c.get("doc") == req.doc_name]

    pattern = re.compile(re.escape(q), re.IGNORECASE)
    results = []
    for c in target_chunks:
        text = c.get("text", "")
        match = pattern.search(text)
        if not match:
            continue
        start = max(0, match.start() - 90)
        end = min(len(text), match.end() + 140)
        snippet = text[start:end].strip()
        if start > 0:
            snippet = "..." + snippet
        if end < len(text):
            snippet = snippet + "..."
        results.append({
            "doc": c.get("doc", "Document"),
            "page": c.get("page", 1),
            "snippet": snippet,
        })
        if len(results) >= 20:
            break

    return {"query": q, "count": len(results), "results": results}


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
def analyze_documents(authorization: Optional[str] = Header(default=None)):
    user_id = get_current_user_id(authorization)
    _, u_chunks, _ = load_user_state(user_id)

    doc_texts = {}
    for c in u_chunks:
        name = c.get("doc") or c.get("source") or c.get("filename") or "Uploaded_Document.pdf"
        txt = c.get("text") or c.get("content") or ""
        doc_texts[name] = doc_texts.get(name, "") + " " + txt

    if not doc_texts:
        return {
            "total_docs": 0,
            "total_words": 0,
            "avg_fk_grade": 0.0,
            "summary": "No documents uploaded yet. Upload PDF, DOCX, or TXT files to analyze.",
            "top_terms": [],
            "sentiment": {"positive": 0, "neutral": 0, "critical": 0},
            "stats": [],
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


@app.post("/summarize")
def summarize_all(authorization: Optional[str] = Header(default=None)):
    user_id = get_current_user_id(authorization)
    _, u_chunks, _ = load_user_state(user_id)

    if not u_chunks:
        return {
            "count": 0,
            "summaries": [],
            "message": "No indexed documents found. Upload files first.",
        }

    by_doc: dict[str, list[str]] = {}
    for c in u_chunks:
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


def build_notes_markdown(
    u_chunks: list[dict],
    history: list[dict] | None = None,
    include_quiz: bool = False,
) -> str:
    lines = ["# MQ Framework - Study & Corpus Notes\n"]

    lines.append("## 1. Indexed Documents\n")
    if u_chunks:
        by_doc: dict[str, list[dict]] = {}
        for c in u_chunks:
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
        if not u_chunks:
            lines.append("_No indexed documents found. Upload PDFs to generate quiz notes._\n")
        else:
            candidate_sentences = []
            for c in u_chunks:
                doc_name = c.get("doc", "Document")
                page = c.get("page", 1)
                text = c.get("text", "")
                for sent in re.split(r"(?<=[.!?])\s+", text):
                    sent = sent.strip()
                    words = re.findall(r"[A-Za-z]{4,}", sent)
                    if 10 <= len(sent.split()) <= 35 and len(words) >= 4:
                        candidate_sentences.append((sent, doc_name, page))

            if not candidate_sentences:
                lines.append("_Not enough readable text in uploaded documents for quiz notes._\n")
            else:
                random.shuffle(candidate_sentences)
                for i, (sent, doc_name, page) in enumerate(candidate_sentences[:5], start=1):
                    kws = [
                        w for w in re.findall(r"\b[A-Za-z]{5,}\b", sent)
                        if w.lower() not in STOPWORDS
                    ]
                    if not kws:
                        continue
                    ans = max(kws, key=len)
                    blanked = re.sub(rf"\b{re.escape(ans)}\b", "______", sent, count=1)
                    lines.append(f"### {i}. According to {doc_name} (p. {page}), fill in the blank:\n")
                    lines.append(f'> "{blanked}"\n')
                    lines.append(f"- **Answer:** {ans}\n")

    return "\n".join(lines)


@app.get("/export/notes")
def export_notes(authorization: Optional[str] = Header(default=None)):
    user_id = get_current_user_id(authorization)
    _, u_chunks, _ = load_user_state(user_id)
    md_content = build_notes_markdown(u_chunks)
    return PlainTextResponse(
        content=md_content,
        media_type="text/markdown",
        headers={"Content-Disposition": 'attachment; filename="mq_framework_notes.md"'},
    )


@app.post("/export/notes")
def export_notes_full(
    payload: ExportNotesRequest,
    authorization: Optional[str] = Header(default=None),
):
    user_id = get_current_user_id(authorization)
    _, u_chunks, _ = load_user_state(user_id)
    md_content = build_notes_markdown(
        u_chunks,
        history=payload.history,
        include_quiz=payload.include_quiz,
    )
    return PlainTextResponse(
        content=md_content,
        media_type="text/markdown",
        headers={"Content-Disposition": 'attachment; filename="mq_framework_notes.md"'},
    )