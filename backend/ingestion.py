import re
from pathlib import Path
from typing import Dict, List

import pymupdf
from docx import Document


def clean_text(text: str) -> str:
    text = text.replace("\x00", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{2,}", "\n", text)
    return text.strip()


def split_sentences(text: str) -> List[str]:
    text = clean_text(text)
    if not text:
        return []
    parts = re.split(r"(?<=[.!?])\s+|\n+", text)
    return [p.strip() for p in parts if p.strip()]


def extract_pages(file_path: Path) -> List[Dict]:
    ext = file_path.suffix.lower()
    doc_name = file_path.name
    pages: List[Dict] = []

    if ext == ".pdf":
        with pymupdf.open(file_path) as pdf:
            for idx, page in enumerate(pdf, start=1):
                txt = clean_text(page.get_text("text") or "")
                if txt:
                    pages.append({"doc": doc_name, "page": idx, "text": txt})

    elif ext == ".docx":
        document = Document(str(file_path))
        buf: List[str] = []
        word_acc = 0
        page_num = 1

        for para in document.paragraphs:
            has_break = "w:br" in para._p.xml and 'w:type="page"' in para._p.xml
            txt = clean_text(para.text)
            if txt:
                buf.append(txt)
                word_acc += len(txt.split())
            if (has_break or word_acc >= 350) and buf:
                pages.append({"doc": doc_name, "page": page_num, "text": "\n".join(buf)})
                buf, word_acc = [], 0
                page_num += 1

        table_lines = []
        for tbl in document.tables:
            for row in tbl.rows:
                line = " | ".join(clean_text(c.text) for c in row.cells if clean_text(c.text))
                if line:
                    table_lines.append(line)
        if table_lines:
            buf.extend(table_lines)

        if buf:
            pages.append({"doc": doc_name, "page": page_num, "text": "\n".join(buf)})

    elif ext == ".txt":
        raw = file_path.read_text(encoding="utf-8", errors="ignore")
        paras = [clean_text(p) for p in re.split(r"\n\s*\n", raw) if clean_text(p)]
        buf, word_acc, page_num = [], 0, 1
        for p in paras:
            buf.append(p)
            word_acc += len(p.split())
            if word_acc >= 350:
                pages.append({"doc": doc_name, "page": page_num, "text": "\n".join(buf)})
                buf, word_acc = [], 0
                page_num += 1
        if buf:
            pages.append({"doc": doc_name, "page": page_num, "text": "\n".join(buf)})

    return pages


def chunk_pages(pages: List[Dict], chunk_size: int = 250, overlap: int = 50) -> List[Dict]:
    chunk_size = max(60, int(chunk_size))
    overlap = max(0, min(int(overlap), chunk_size - 20))

    chunks: List[Dict] = []
    cid = 0

    for p in pages:
        sents = split_sentences(p["text"])
        if not sents:
            continue

        cur: List[str] = []
        cur_words = 0

        for sent in sents:
            sw = len(sent.split())
            if sw > chunk_size:
                words = sent.split()
                step = max(1, chunk_size - overlap)
                for i in range(0, len(words), step):
                    part = " ".join(words[i : i + chunk_size]).strip()
                    if part:
                        chunks.append({
                            "chunk_id": cid,
                            "doc": p["doc"],
                            "page": p["page"],
                            "text": part,
                            "words": len(part.split()),
                        })
                        cid += 1
                cur, cur_words = [], 0
                continue

            if cur and cur_words + sw > chunk_size:
                text_out = " ".join(cur).strip()
                chunks.append({
                    "chunk_id": cid,
                    "doc": p["doc"],
                    "page": p["page"],
                    "text": text_out,
                    "words": len(text_out.split()),
                })
                cid += 1

                ov_buf: List[str] = []
                ov_words = 0
                if overlap > 0:
                    for prev in reversed(cur):
                        pw = len(prev.split())
                        if ov_words + pw <= overlap:
                            ov_buf.insert(0, prev)
                            ov_words += pw
                        else:
                            break
                cur = ov_buf
                cur_words = ov_words

            cur.append(sent)
            cur_words += sw

        if cur:
            text_out = " ".join(cur).strip()
            chunks.append({
                "chunk_id": cid,
                "doc": p["doc"],
                "page": p["page"],
                "text": text_out,
                "words": len(text_out.split()),
            })
            cid += 1

    return chunks