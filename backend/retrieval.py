import json
import math
import re
from pathlib import Path
from typing import Dict, List, Optional

import faiss
import numpy as np
from sentence_transformers import CrossEncoder, SentenceTransformer


def sigmoid(x: float) -> float:
    x = max(-20.0, min(20.0, float(x)))
    return 1.0 / (1.0 + math.exp(-x))


def _count_syllables(word: str) -> int:
    w = re.sub(r"[^a-z]", "", word.lower())
    if not w:
        return 1
    if len(w) <= 3:
        return 1
    w = re.sub(r"(?:[^laeiouy]es|ed|[^laeiouy]e)$", "", w)
    w = re.sub(r"^y", "", w)
    vowels = re.findall(r"[aeiouy]{1,2}", w)
    return max(1, len(vowels))


def compute_readability(text: str) -> Dict[str, float]:
    words_list = re.findall(r"[A-Za-z0-9']+", text)
    word_count = len(words_list)
    if word_count == 0:
        return {"avgSent": 0.0, "fre": 0.0, "fk": 0.0}

    sentences = [s.strip() for s in re.split(r"[.!?]+|\n+", text) if s.strip()]
    sent_count = max(1, len(sentences))
    syllables = sum(_count_syllables(w) for w in words_list)

    avg_sent = word_count / sent_count
    avg_syl = syllables / word_count
    fre = 206.835 - 1.015 * avg_sent - 84.6 * avg_syl
    fk = 0.39 * avg_sent + 11.8 * avg_syl - 15.59

    return {
        "avgSent": round(avg_sent, 1),
        "fre": round(max(0.0, min(100.0, fre)), 1),
        "fk": round(max(1.0, min(20.0, fk)), 1),
    }


class FaissRetriever:
    def __init__(self, index_dir: Path):
        self.index_dir = index_dir
        self.index_dir.mkdir(parents=True, exist_ok=True)
        self.faiss_path = self.index_dir / "index.faiss"
        self.meta_path = self.index_dir / "chunks.json"

        self._embedder: Optional[SentenceTransformer] = None
        self._reranker: Optional[CrossEncoder] = None

        self.chunks: List[Dict] = []
        self.index: Optional[faiss.IndexFlatIP] = None
        self.load()

    @property
    def embedder(self) -> SentenceTransformer:
        if self._embedder is None:
            try:
                self._embedder = SentenceTransformer("all-MiniLM-L6-v2", local_files_only=True)
            except Exception:
                self._embedder = SentenceTransformer("all-MiniLM-L6-v2")
        return self._embedder

    @property
    def reranker(self) -> CrossEncoder:
        if self._reranker is None:
            try:
                self._reranker = CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2", local_files_only=True)
            except Exception:
                self._reranker = CrossEncoder("cross-encoder/ms-marco-MiniLM-L-6-v2")
        return self._reranker

    def build_index(self, chunks: List[Dict]) -> int:
        self.chunks = chunks
        if not chunks:
            self.index = None
            if self.faiss_path.exists():
                self.faiss_path.unlink()
            if self.meta_path.exists():
                self.meta_path.unlink()
            return 0

        for idx, c in enumerate(self.chunks):
            c["chunk_id"] = idx

        texts = [c["text"] for c in self.chunks]
        embs = self.embedder.encode(texts, normalize_embeddings=True, convert_to_numpy=True)
        embs = np.asarray(embs, dtype="float32")

        idx = faiss.IndexFlatIP(embs.shape[1])
        idx.add(embs)
        self.index = idx

        faiss.write_index(self.index, str(self.faiss_path))
        self.meta_path.write_text(json.dumps(self.chunks, ensure_ascii=False), encoding="utf-8")
        return len(self.chunks)

    def clear_index(self) -> None:
        self.build_index([])

    def remove_document(self, doc_name: str) -> int:
        remaining = [c for c in self.chunks if c.get("doc") != doc_name]
        return self.build_index(remaining)

    def load(self) -> None:
        if self.faiss_path.exists() and self.meta_path.exists():
            try:
                self.chunks = json.loads(self.meta_path.read_text(encoding="utf-8"))
                self.index = faiss.read_index(str(self.faiss_path))
            except Exception:
                self.chunks, self.index = [], None

    def get_doc_stats(self) -> List[Dict]:
        stats: Dict[str, Dict] = {}
        for c in self.chunks:
            name = c["doc"]
            if name not in stats:
                stats[name] = {
                    "name": name,
                    "pages_set": set(),
                    "words": 0,
                    "chunks": 0,
                    "texts": [],
                }
            stats[name]["pages_set"].add(c["page"])
            stats[name]["words"] += c.get("words", len(c["text"].split()))
            stats[name]["chunks"] += 1
            stats[name]["texts"].append(c["text"])

        result: List[Dict] = []
        for s in stats.values():
            readability = compute_readability("\n".join(s["texts"]))
            result.append({
                "name": s["name"],
                "pages": max(s["pages_set"]) if s["pages_set"] else 1,
                "words": s["words"],
                "chunks": s["chunks"],
                "avgSent": readability["avgSent"],
                "fre": readability["fre"],
                "fk": readability["fk"],
                "source": "backend",
            })
        return result

    def search(self, query: str, top_k: int = 5) -> List[Dict]:
        if not self.chunks or self.index is None:
            return []

        q_emb = self.embedder.encode([query], normalize_embeddings=True, convert_to_numpy=True)
        q_emb = np.asarray(q_emb, dtype="float32")

        pool_n = min(len(self.chunks), max(top_k * 4, 15))
        scores, idxs = self.index.search(q_emb, pool_n)

        candidates = [int(i) for i in idxs[0] if i >= 0]
        if not candidates:
            return []

        pairs = [(query, self.chunks[i]["text"]) for i in candidates]
        ce_scores = self.reranker.predict(pairs)

        results = []
        for idx, ce_raw, cos_raw in zip(candidates, ce_scores, scores[0][: len(candidates)]):
            c = self.chunks[idx]
            results.append({
                "doc": c["doc"],
                "page": c["page"],
                "text": c["text"],
                "cosine": round(float(cos_raw), 4),
                "rerank_score": round(float(ce_raw), 4),
                "confidence": round(sigmoid(float(ce_raw)), 4),
            })

        results.sort(key=lambda r: r["rerank_score"], reverse=True)
        return results[:top_k]
