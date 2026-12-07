"""Hybrid textbook extraction, Supabase manifest/part storage helpers, and lightweight BM25 retrieval."""
from __future__ import annotations

from concurrent.futures import as_completed
import hashlib
import json
import math
import os
import re
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

import fitz

import cloud_store
from ocr import _OCR_PAGE_POOL, _ocr_single_reference_page

TEXTBOOK_FORMAT_VERSION = "textbook-v1"
_TEXTBOOK_MARKER = "GRADECRAFT_TEXTBOOK_KB_V1"

_STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "between", "by", "can", "compare",
    "define", "describe", "discuss", "distinguish", "do", "does", "explain", "for",
    "from", "give", "how", "if", "illustrate", "in", "into", "is", "it", "its",
    "list", "mention", "neat", "note", "notes", "of", "on", "or", "outline",
    "question", "short", "state", "such", "that", "the", "their", "them", "then",
    "there", "these", "they", "this", "to", "using", "what", "when", "where",
    "which", "why", "with", "write", "your",
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _tokenize(text: str) -> list[str]:
    tokens = re.findall(r"[a-z0-9]{2,}", (text or "").casefold())
    out: list[str] = []
    for tok in tokens:
        if tok in _STOPWORDS:
            continue
        if len(tok) > 5 and tok.endswith("ies"):
            tok = tok[:-3] + "y"
        elif len(tok) > 4 and tok.endswith("s") and not tok.endswith("ss"):
            tok = tok[:-1]
        out.append(tok)
    return out


def _detect_heading(text: str, current_heading: str) -> str:
    for raw in text.splitlines()[:10]:
        line = raw.strip(" #*|-•\t")
        if not line or len(line) < 4 or len(line) > 110:
            continue
        if re.match(r"^(?:page\s+\d+|figure\s+\d+|fig\.?\s*\d+|table\s+\d+)$", line, re.I):
            continue
        if (
            re.match(r"^(?:chapter|unit|module|section|part)\s+[\divx]+", line, re.I)
            or re.match(r"^\d+(?:\.\d+){0,3}\s+[A-Z][^\n]{3,80}$", line)
            or (raw.lstrip().startswith("#") and len(line) <= 95)
            or (line.isupper() and 2 <= len(line.split()) <= 10)
        ):
            return re.sub(r"\s+", " ", line)[:95]
    return current_heading


def _split_chunks_for_page(
    page_num: int,
    page_text: str,
    *,
    part_id: str,
    part_title: str,
    part_number: int,
    current_heading: str,
    max_chars: int = 1150,
    overlap: int = 160,
) -> tuple[list[dict], str]:
    clean = re.sub(r"\r\n?", "\n", page_text or "").strip()
    if not clean:
        return [], current_heading
    heading = _detect_heading(clean, current_heading)
    paragraphs = [p.strip() for p in re.split(r"\n{2,}", clean) if p.strip()]
    chunks: list[dict] = []
    buf = ""

    def flush(segment: str) -> None:
        text = segment.strip()
        if not text:
            return
        chunks.append({
            "part_id": part_id,
            "part_title": part_title,
            "part_number": part_number,
            "page": page_num,
            "heading": _detect_heading(text, heading),
            "text": text,
        })

    for para in paragraphs:
        if len(para) > max_chars:
            if buf:
                flush(buf)
                buf = ""
            start = 0
            while start < len(para):
                end = min(len(para), start + max_chars)
                if end < len(para):
                    cut = para.rfind(" ", start + max_chars // 2, end)
                    if cut > start:
                        end = cut
                flush(para[start:end])
                if end >= len(para):
                    break
                start = max(start + 1, end - overlap)
            continue

        candidate = f"{buf}\n\n{para}".strip() if buf else para
        if len(candidate) <= max_chars:
            buf = candidate
        else:
            flush(buf)
            tail = buf[-overlap:].strip() if len(buf) > overlap else ""
            if tail and " " in tail:
                tail = tail.split(" ", 1)[1]
            buf = f"{tail}\n{para}".strip() if tail and len(tail) + len(para) + 1 <= max_chars else para

    if buf:
        flush(buf)

    if chunks:
        heading = chunks[-1]["heading"]
    return chunks, heading


def _digital_page_is_readable(text: str) -> bool:
    stripped = (text or "").strip()
    if len(stripped) < 120:
        return False
    words = re.findall(r"[A-Za-z0-9]{2,}", stripped)
    if len(words) < 18:
        return False
    printable = sum(1 for ch in stripped if ch.isprintable() or ch in "\n\r\t")
    if printable / max(1, len(stripped)) < 0.85:
        return False
    # Guard against repeated CID/replacement glyphs from broken PDF encodings.
    bad_glyphs = stripped.count("\ufffd") + len(re.findall(r"\(cid:\d+\)", stripped))
    return bad_glyphs <= 2


def extract_textbook_document(
    data: bytes,
    filename: str,
    *,
    part_id: str,
    part_title: str,
    part_number: int = 1,
    progress_cb: Callable[[int, int], None] | None = None,
) -> tuple[list[dict], dict]:
    """Extract chunked textbook sections from PDF (digital-first + OCR fallback) or UTF-8 TXT."""
    model = os.getenv("GEMINI_OCR_MODEL", os.getenv("GEMINI_MODEL", "gemini-3.8-flash"))
    is_pdf = filename.lower().endswith(".pdf")

    if not is_pdf:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValueError("Textbook text files must use UTF-8 encoding.") from exc
        clean = text.strip()
        if not clean:
            raise ValueError(f"No readable text was found in {filename}.")
        page_blocks = re.split(r"(?im)^\s*=*\s*PAGE\s+\d+\s*=*\s*$", clean)
        chunks: list[dict] = []
        heading = part_title
        for idx, block in enumerate(page_blocks, 1):
            page_chunks, heading = _split_chunks_for_page(
                idx, block, part_id=part_id, part_title=part_title,
                part_number=part_number, current_heading=heading,
            )
            chunks.extend(page_chunks)
        return chunks, {
            "pages": max(1, len(page_blocks)),
            "digital_pages": max(1, len(page_blocks)),
            "ocr_pages": 0,
            "chunk_count": len(chunks),
            "extraction_mode": "text",
        }

    try:
        with fitz.open(stream=data, filetype="pdf") as doc:
            total_pages = len(doc)
            if total_pages == 0:
                raise ValueError(f"{filename} has no pages.")
            digital_texts: dict[int, str] = {}
            ocr_indices: list[int] = []
            for idx in range(total_pages):
                txt = doc[idx].get_text("text") or ""
                if _digital_page_is_readable(txt):
                    digital_texts[idx] = txt
                else:
                    ocr_indices.append(idx)
                if idx % 15 == 14:
                    fitz.TOOLS.store_shrink(100)
    except ValueError:
        raise
    except Exception as exc:
        raise ValueError(f"{filename} is not a readable PDF.") from exc

    all_pages: dict[int, str] = dict(digital_texts)
    if ocr_indices:
        # Process scanned textbook pages via the bounded OCR pool with live progress updates.
        futures = {
            _OCR_PAGE_POOL.submit(_ocr_single_reference_page, data, page_idx, total_pages, model): page_idx
            for page_idx in ocr_indices
        }
        done_ocr = 0
        for future in as_completed(futures):
            page_idx = futures[future]
            page_text = future.result()
            all_pages[page_idx] = re.sub(r"(?im)^\s*PAGE\s+\d+\s*", "", page_text, count=1).strip()
            done_ocr += 1
            if progress_cb:
                progress_cb(len(digital_texts) + done_ocr, total_pages)
            if done_ocr % 5 == 0:
                fitz.TOOLS.store_shrink(100)
    elif progress_cb:
        progress_cb(total_pages, total_pages)

    fitz.TOOLS.store_shrink(100)

    chunks = []
    heading = part_title
    for idx in range(total_pages):
        page_chunks, heading = _split_chunks_for_page(
            idx + 1, all_pages.get(idx, ""),
            part_id=part_id, part_title=part_title,
            part_number=part_number, current_heading=heading,
        )
        chunks.extend(page_chunks)

    if not chunks:
        raise ValueError(f"Could not extract readable content from textbook part {filename}.")

    mode = "digital" if not ocr_indices else ("ocr" if not digital_texts else "hybrid")
    return chunks, {
        "pages": total_pages,
        "digital_pages": len(digital_texts),
        "ocr_pages": len(ocr_indices),
        "chunk_count": len(chunks),
        "extraction_mode": mode,
    }


def make_textbook_kb_summary(name: str, parts: list[dict], sample_headings: list[str] | None = None) -> str:
    """Build a compact Knowledge Base summary row text identifying a textbook-mode KB."""
    part_lines = [
        f"- Part {p.get('part_number', idx)}: {p.get('title', 'Textbook Part')} "
        f"({p.get('pages', 0)} pages, {p.get('chunk_count', 0)} chunks, {p.get('extraction_mode', 'digital')})"
        for idx, p in enumerate(parts, 1)
    ]
    heading_lines = [f"  * {h}" for h in (sample_headings or [])[:25] if h]
    sections = [
        _TEXTBOOK_MARKER,
        f"Textbook Reference Library: {name}",
        "Parts:",
        *(part_lines or ["- No textbook parts uploaded yet."]),
    ]
    if heading_lines:
        sections.extend(["Detected Topics / Headings:", *heading_lines])
    return "\n".join(sections)


def is_textbook_marker_text(text: str | None) -> bool:
    return bool(text and text.lstrip().startswith(_TEXTBOOK_MARKER))


def _manifest_cache_key(owner_id: str | None, kb_id: str) -> str:
    return f"kb-manifest:{owner_id or 'global'}:{kb_id}"


def _manifest_storage_path(owner_id: str | None, kb_id: str) -> str:
    return f"workspaces/{owner_id}/knowledge-bases/{kb_id}/manifest.txt"


def manifest_signature(manifest: dict | None) -> str:
    if not manifest or not manifest.get("parts"):
        return "notb"
    payload = json.dumps(
        [(p.get("id"), p.get("file_hash"), p.get("chunk_count")) for p in manifest.get("parts", [])],
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def load_kb_manifest(owner_id: str | None, kb_id: str) -> dict:
    """Load KB textbook manifest from cache with Supabase Storage fallback."""
    key = _manifest_cache_key(owner_id, kb_id)
    cached = cloud_store.cache_get(key)
    if isinstance(cached, dict) and isinstance(cached.get("parts"), list):
        return cached
    try:
        raw = cloud_store.download(_manifest_storage_path(owner_id, kb_id))
        parsed = json.loads(raw.decode("utf-8"))
        if isinstance(parsed, dict) and isinstance(parsed.get("parts"), list):
            try:
                cloud_store.cache_put(key, "kb_manifest", TEXTBOOK_FORMAT_VERSION, parsed)
            except Exception:
                pass
            return parsed
    except Exception:
        pass
    return {"version": 1, "source_type": "scheme", "parts": []}


def save_kb_manifest(owner_id: str | None, kb_id: str, manifest: dict) -> dict:
    """Persist KB textbook manifest to both Supabase Storage (text/plain) and gradecraft_ai_cache."""
    manifest = {
        "version": 1,
        "source_type": manifest.get("source_type", "scheme"),
        "has_scheme": bool(manifest.get("has_scheme", True)),
        "parts": list(manifest.get("parts", [])),
        "updated_at": _now(),
    }
    encoded = json.dumps(manifest, ensure_ascii=False).encode("utf-8")
    cloud_store.upload(_manifest_storage_path(owner_id, kb_id), encoded, "text/plain; charset=utf-8")
    cloud_store.cache_put(
        _manifest_cache_key(owner_id, kb_id),
        "kb_manifest",
        TEXTBOOK_FORMAT_VERSION,
        manifest,
    )
    return manifest


def load_part_chunks(part: dict) -> list[dict]:
    path = part.get("chunks_storage_path")
    if not path:
        return []
    raw = cloud_store.download(path)
    parsed = json.loads(raw.decode("utf-8"))
    return parsed if isinstance(parsed, list) else []


def load_all_textbook_chunks(owner_id: str | None, kb_id: str) -> tuple[dict, list[dict]]:
    manifest = load_kb_manifest(owner_id, kb_id)
    parts = manifest.get("parts") or []
    chunks: list[dict] = []
    for part in parts:
        try:
            chunks.extend(load_part_chunks(part))
        except Exception:
            continue
    return manifest, chunks


def save_part_chunks(owner_id: str | None, kb_id: str, part_id: str, chunks: list[dict]) -> str:
    path = f"workspaces/{owner_id}/knowledge-bases/{kb_id}/parts/{part_id}/chunks.txt"
    cloud_store.upload(
        path,
        json.dumps(chunks, ensure_ascii=False).encode("utf-8"),
        "text/plain; charset=utf-8",
    )
    return path


def retrieve_textbook_excerpts(
    query: str,
    chunks: list[dict],
    *,
    max_chunks: int = 5,
    max_chars: int = 5200,
) -> list[dict]:
    """Retrieve the highest-scoring textbook chunks using pure-Python BM25 + phrase/heading boost."""
    if not chunks or not (query or "").strip():
        return []

    q_tokens = _tokenize(query)
    if not q_tokens:
        return []

    q_counts = Counter(q_tokens)
    q_bigrams = {f"{q_tokens[i]} {q_tokens[i + 1]}" for i in range(len(q_tokens) - 1)}

    doc_tokens_list: list[list[str]] = []
    doc_freqs: Counter[str] = Counter()
    total_len = 0

    for chunk in chunks:
        heading = str(chunk.get("heading") or "")
        title = str(chunk.get("part_title") or "")
        body = str(chunk.get("text") or "")
        # Weight section headings higher by repeating heading tokens concisely.
        combined_tokens = _tokenize(f"{heading} {heading} {title} {body}")
        doc_tokens_list.append(combined_tokens)
        total_len += len(combined_tokens)
        for tok in set(combined_tokens):
            doc_freqs[tok] += 1

    n_docs = len(chunks)
    avgdl = max(1.0, total_len / max(1, n_docs))
    k1 = 1.4
    b = 0.7

    scored: list[tuple[float, int, dict]] = []
    for idx, (chunk, d_tokens) in enumerate(zip(chunks, doc_tokens_list)):
        if not d_tokens:
            continue
        tf = Counter(d_tokens)
        dl = len(d_tokens)
        score = 0.0
        for tok, q_weight in q_counts.items():
            f = tf.get(tok, 0)
            if not f:
                continue
            df = doc_freqs.get(tok, 0)
            idf = math.log(1.0 + (n_docs - df + 0.5) / (df + 0.5))
            denom = f + k1 * (1.0 - b + b * (dl / avgdl))
            bm25 = idf * ((f * (k1 + 1.0)) / max(1e-6, denom))
            score += bm25 * min(2.0, 1.0 + 0.25 * (q_weight - 1))

        if q_bigrams and score > 0:
            body_norm = " ".join(d_tokens)
            phrase_hits = sum(1 for bg in q_bigrams if bg in body_norm)
            if phrase_hits:
                score *= 1.0 + min(0.45, 0.12 * phrase_hits)

        if score > 0.15:
            scored.append((score, idx, chunk))

    if not scored:
        return []

    scored.sort(key=lambda item: (-item[0], item[1]))
    results: list[dict] = []
    used_chars = 0
    seen_keys: set[tuple] = set()

    for score, _, chunk in scored:
        key = (chunk.get("part_id"), chunk.get("page"), chunk.get("text", "")[:80])
        if key in seen_keys:
            continue
        excerpt = str(chunk.get("text") or "").strip()
        if not excerpt:
            continue
        if used_chars and used_chars + len(excerpt) > max_chars:
            remaining = max_chars - used_chars
            if remaining < 300:
                break
            excerpt = excerpt[:remaining].rsplit(" ", 1)[0] + "..."
        seen_keys.add(key)
        results.append({
            "part_id": chunk.get("part_id", ""),
            "part_title": chunk.get("part_title", "Textbook"),
            "part_number": chunk.get("part_number", 1),
            "page": chunk.get("page", 1),
            "heading": chunk.get("heading", ""),
            "score": round(score, 2),
            "excerpt": excerpt,
        })
        used_chars += len(excerpt)
        if len(results) >= max_chunks or used_chars >= max_chars:
            break

    return results


def build_textbook_reference_questions(student_questions: list[dict], textbook_chunks: list[dict]) -> list[dict]:
    """Synthesize textbook-grounded reference entries when evaluating without an answer-key scheme."""
    references: list[dict] = []
    for index, sq in enumerate(student_questions, 1):
        query = "\n".join(filter(None, [
            sq.get("label", ""),
            sq.get("question_text", ""),
            sq.get("answer_text", "")[:1600],
        ]))
        excerpts = retrieve_textbook_excerpts(query, textbook_chunks, max_chunks=4, max_chars=4400)
        if excerpts:
            citations = ", ".join(dict.fromkeys(
                f"{e['part_title']} p.{e['page']}" for e in excerpts
            ))
            headings = ", ".join(dict.fromkeys(
                e["heading"] for e in excerpts if e.get("heading")
            ))
            q_summary = f"{headings} ({citations})" if headings else f"Textbook Reference ({citations})"
            answer_body = "\n\n".join(
                f"[{e['part_title']} · Page {e['page']}" + (f" · {e['heading']}" if e.get("heading") else "") + f"]\n{e['excerpt']}"
                for e in excerpts
            )
            pages = [str(e["page"]) for e in excerpts]
        else:
            q_summary = "No close textbook section matched automatically — verify manually"
            answer_body = ""
            pages = []

        references.append({
            "id": f"R{index}",
            "label": f"{sq.get('label', f'Q{index}')} · Textbook",
            "question_text": q_summary[:180],
            "answer_text": answer_body,
            "subparts": list(sq.get("subparts") or []),
            "pages": list(dict.fromkeys(pages)),
            "needs_review": not bool(excerpts),
            "source_mode": "textbook",
            "textbook_excerpts": excerpts,
        })
    return references
