"""GradeCraft API. Supabase is the only application-data store; Gemini handles all AI."""
from __future__ import annotations

import asyncio
import base64
import gc
import hashlib
import hmac
import json
import logging
import math
import os
import re
import threading
import time
import uuid
from contextvars import ContextVar
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

import fitz
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

import cloud_store
from ai_service import scheduler_stats
from cloud_store import CloudStoreError
from evaluator import identify_question_alignment, prewarm_reference_questions
from grading import grade_pairs, report_text
from ocr import extract_pdf_text
from reports import create_report_bytes
from textbook import (
    TEXTBOOK_FORMAT_VERSION,
    extract_textbook_document,
    is_textbook_marker_text,
    load_all_textbook_chunks,
    load_kb_manifest,
    make_textbook_kb_summary,
    manifest_signature,
    retrieve_textbook_excerpts,
    save_kb_manifest,
    save_part_chunks,
)

ROOT = Path(__file__).resolve().parent
load_dotenv(ROOT / ".env", override=True)
logger = logging.getLogger("gradecraft.api")
MAX_FILE_BYTES = 30 * 1024 * 1024
MAX_PARALLEL_SCRIPTS = max(1, min(10, int(os.getenv("MAX_PARALLEL_SCRIPTS", "10"))))
MAX_BATCH_FILES = max(MAX_PARALLEL_SCRIPTS, min(10, int(os.getenv("MAX_BATCH_SIZE", "10"))))
MAX_KB_PARTS = 10
SCRIPT_POOL = ThreadPoolExecutor(max_workers=MAX_PARALLEL_SCRIPTS, thread_name_prefix="gradecraft-script")
_OWNER_CONTEXT: ContextVar[str | None] = ContextVar("gradecraft_owner_id", default=None)
_SESSION_SECRET = os.getenv("APP_SESSION_SECRET") or cloud_store.SUPABASE_KEY
_SESSION_SIGNING_KEY = hmac.new(
    _SESSION_SECRET.encode("utf-8"), b"gradecraft-anonymous-workspace-v1", hashlib.sha256,
).digest() if _SESSION_SECRET else b""
_SESSION_ISSUES: dict[str, list[float]] = {}
_SESSION_ISSUES_LOCK = threading.Lock()

app = FastAPI(title="GradeCraft API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST", "DELETE", "PATCH", "OPTIONS"],
    allow_headers=["*"],
)


@app.middleware("http")
async def require_anonymous_workspace(request: Request, call_next):
    path = request.url.path
    if not path.startswith("/api/") or path in {"/api/session", "/api/health"} or request.method == "OPTIONS":
        return await call_next(request)
    try:
        owner_id = _verified_owner_id(request)
    except ValueError as exc:
        return JSONResponse({"detail": str(exc)}, status_code=401, headers={"Cache-Control": "no-store"})
    context_token = _OWNER_CONTEXT.set(owner_id)
    try:
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response
    finally:
        _OWNER_CONTEXT.reset(context_token)


class QuestionMapping(BaseModel):
    student_id: str
    reference_id: Optional[str]


class ConfirmEvaluation(BaseModel):
    prepared_id: str
    mappings: list[QuestionMapping]


class SaveQuestionReview(BaseModel):
    mappings: list[QuestionMapping]


class BatchEvaluationItem(BaseModel):
    prepared_id: str
    mappings: list[QuestionMapping]


class ConfirmBatchEvaluation(BaseModel):
    items: list[BatchEvaluationItem] = Field(min_length=1, max_length=20)


def _b64encode(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def _b64decode(value: str) -> bytes:
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


def _make_session_token(owner_id: str) -> str:
    payload = _b64encode(json.dumps({"sub": owner_id, "v": 1}, separators=(",", ":")).encode("utf-8"))
    signature = _b64encode(hmac.new(_SESSION_SIGNING_KEY, payload.encode("ascii"), hashlib.sha256).digest())
    return f"{payload}.{signature}"


def _verified_owner_id(request: Request) -> str:
    if not _SESSION_SIGNING_KEY:
        raise ValueError("Public sessions are not configured.")
    authorization = request.headers.get("authorization", "")
    scheme, _, token = authorization.partition(" ")
    if scheme.casefold() != "bearer" or not token:
        raise ValueError("A GradeCraft browser session is required.")
    payload, separator, signature = token.partition(".")
    if not separator:
        raise ValueError("The GradeCraft browser session is invalid.")
    expected = _b64encode(hmac.new(_SESSION_SIGNING_KEY, payload.encode("ascii"), hashlib.sha256).digest())
    if not hmac.compare_digest(signature, expected):
        raise ValueError("The GradeCraft browser session is invalid.")
    try:
        value = json.loads(_b64decode(payload))
        if value.get("v") != 1:
            raise ValueError
        return str(uuid.UUID(value["sub"]))
    except (ValueError, TypeError, KeyError, json.JSONDecodeError) as exc:
        raise ValueError("The GradeCraft browser session is invalid.") from exc


def _active_owner_id(owner_id: str | None = None) -> str | None:
    return owner_id or _OWNER_CONTEXT.get()


def _api_state(state: dict) -> dict:
    return {key: value for key, value in state.items() if key != "owner_id"}


def _issue_session(request: Request) -> str:
    if not _SESSION_SIGNING_KEY:
        raise HTTPException(503, "Anonymous sessions are not configured on this server.")
    ip = request.client.host if request.client else "unknown"
    now = time.monotonic()
    with _SESSION_ISSUES_LOCK:
        recent = [stamp for stamp in _SESSION_ISSUES.get(ip, []) if now - stamp < 3600]
        if len(recent) >= 30:
            raise HTTPException(429, "Too many new browser sessions from this network. Try again later.")
        recent.append(now)
        _SESSION_ISSUES[ip] = recent
    return _make_session_token(str(uuid.uuid4()))


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _uuid(value: str, label: str) -> str:
    try:
        return str(uuid.UUID(value))
    except (TypeError, ValueError, AttributeError) as exc:
        raise HTTPException(400, f"Invalid {label}.") from exc


def _cloud_call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except CloudStoreError as exc:
        raise HTTPException(502, str(exc)) from exc


def _safe_filename(filename: str) -> str:
    name = re.split(r"[\\/]", filename or "")[-1].strip()
    return re.sub(r"[^A-Za-z0-9._ -]", "_", name)[:160] or "upload"


def _state_row(state: dict) -> dict:
    return {
        "id": state["prepared_id"],
        "owner_id": state.get("owner_id") or _active_owner_id(),
        "batch_id": state.get("batch_id"),
        "status": state["status"],
        "state_json": _api_state(state),
        "student_storage_path": state["student_storage_path"],
        "ocr_storage_path": state.get("ocr_storage_path"),
        "updated_at": state.get("updated_at", state.get("created_at", _now())),
    }


def _save_state(state: dict) -> None:
    _cloud_call(cloud_store.insert, "gradecraft_prepared_evaluations", _state_row(state), upsert=True)


def _get_state(prepared_id: str, owner_id: str | None = None) -> dict:
    prepared_id = _uuid(prepared_id, "prepared review ID")
    owner_id = _active_owner_id(owner_id)
    params = {"id": f"eq.{prepared_id}", "select": "state_json,owner_id", "limit": "1"}
    if owner_id:
        params["owner_id"] = f"eq.{owner_id}"
    rows = _cloud_call(cloud_store.select, "gradecraft_prepared_evaluations", {
        **params,
    })
    if not rows:
        raise HTTPException(404, "This question review is not available in Supabase.")
    state = rows[0].get("state_json")
    if not isinstance(state, dict):
        raise HTTPException(502, "Supabase returned an invalid prepared-review record.")
    state["owner_id"] = rows[0].get("owner_id")
    return state


def _list_states(*, batch_id: str | None = None, statuses: set[str] | None = None) -> list[dict]:
    params = {"select": "state_json,owner_id", "order": "created_at.asc", "limit": "100"}
    owner_id = _active_owner_id()
    if owner_id:
        params["owner_id"] = f"eq.{owner_id}"
    if batch_id:
        params["batch_id"] = f"eq.{_uuid(batch_id, 'batch ID')}"
    if statuses:
        params["status"] = "in.(" + ",".join(sorted(statuses)) + ")"
    rows = _cloud_call(cloud_store.select, "gradecraft_prepared_evaluations", params)
    states = []
    for row in rows:
        if isinstance(row.get("state_json"), dict):
            state = row["state_json"]
            state["owner_id"] = row.get("owner_id")
            states.append(state)
    return states


def _get_kb(kb_id: str, owner_id: str | None = None) -> dict:
    kb_id = _uuid(kb_id, "knowledge-base ID")
    params = {"id": f"eq.{kb_id}", "select": "id,name,content_text,page_count,original_filename,created_at", "limit": "1"}
    owner_id = _active_owner_id(owner_id)
    if owner_id:
        params["owner_id"] = f"eq.{owner_id}"
    rows = _cloud_call(cloud_store.select, "gradecraft_knowledge_bases", params)
    if not rows:
        raise HTTPException(404, "Knowledge base not found. Select or upload a marking scheme or textbook first.")
    return rows[0]


def _kb_part_summary(part: dict) -> dict:
    return {
        "id": part.get("id"),
        "title": part.get("title") or Path(part.get("filename", "Part")).stem,
        "part_number": part.get("part_number", 1),
        "filename": part.get("filename", ""),
        "pages": int(part.get("pages") or 0),
        "chunk_count": int(part.get("chunk_count") or 0),
        "extraction_mode": part.get("extraction_mode", "digital"),
        "created_at": part.get("created_at"),
    }


def _kb_payload(row: dict, owner_id: str | None = None, *, manifest: dict | None = None) -> dict:
    owner_id = _active_owner_id(owner_id)
    if manifest is None:
        manifest = load_kb_manifest(owner_id, row["id"])
    raw_parts = manifest.get("parts") or []
    parts_summary = [_kb_part_summary(p) for p in raw_parts]
    has_scheme = manifest.get("has_scheme")
    if has_scheme is None:
        has_scheme = not is_textbook_marker_text(row.get("content_text"))
    if has_scheme and parts_summary:
        source_type = "hybrid"
    elif not has_scheme:
        source_type = "textbook"
    else:
        source_type = "scheme"
    tb_pages = sum(p["pages"] for p in parts_summary)
    return {
        "id": row["id"],
        "name": row["name"],
        "pages": int(row.get("page_count") or 0),
        "scheme_pages": max(0, int(row.get("page_count") or 0) - (tb_pages if has_scheme else 0)) if has_scheme else 0,
        "textbook_pages": tb_pages,
        "parts_count": len(parts_summary),
        "source_type": source_type,
        "has_scheme": bool(has_scheme),
        "parts": parts_summary,
        "local": False,
        "synced": True,
        "storage": "Supabase",
    }


def _kb_job_key(owner_id: str | None, job_id: str) -> str:
    return f"kb-job:{owner_id or 'global'}:{job_id}"


def _save_kb_job(owner_id: str | None, job_id: str, job_data: dict) -> None:
    _cloud_call(
        cloud_store.cache_put,
        _kb_job_key(owner_id, job_id),
        "kb_job",
        TEXTBOOK_FORMAT_VERSION,
        {**job_data, "updated_at": _now()},
    )


def _get_kb_job(owner_id: str | None, job_id: str) -> dict | None:
    val = _cloud_call(cloud_store.cache_get, _kb_job_key(owner_id, job_id))
    return val if isinstance(val, dict) else None


def _get_evaluation(result_id: str, owner_id: str | None = None) -> dict:
    result_id = _uuid(result_id, "report ID")
    params = {
        "id": f"eq.{result_id}",
        "select": "id,knowledge_base_id,knowledge_base_name,student_name,student_filename,student_storage_path,question_review,report_text,summary,pdf_storage_path,batch_id,created_at",
        "limit": "1",
    }
    owner_id = _active_owner_id(owner_id)
    if owner_id:
        params["owner_id"] = f"eq.{owner_id}"
    rows = _cloud_call(cloud_store.select, "gradecraft_evaluations", params)
    if not rows:
        raise HTTPException(404, "Evaluation not found in Supabase.")
    return rows[0]


def _result_payload(record: dict) -> dict:
    return {
        "id": record["id"],
        "student": record.get("student_name") or Path(record["student_filename"]).stem,
        "student_filename": record["student_filename"],
        "knowledgeBaseId": record["knowledge_base_id"],
        "knowledgeBase": record.get("knowledge_base_name", ""),
        "question_review": record.get("question_review", []),
        "report": record.get("report_text", ""),
        "summary": record.get("summary"),
        "created_at": record.get("created_at"),
        "pdf_url": f"/api/results/{record['id']}/pdf",
    }


def _runtime_ready(*, check_schema=False) -> tuple[bool, str | None]:
    if not os.getenv("GEMINI_API_KEY"):
        return False, "GEMINI_API_KEY is not configured."
    if not cloud_store.configured():
        return False, "Supabase is required. Configure SUPABASE_URL and SUPABASE_SECRET_KEY."
    try:
        cloud_store.ping()
        if check_schema:
            schema_probes = {
                "gradecraft_knowledge_bases": "id,owner_id",
                "gradecraft_prepared_evaluations": "id,owner_id",
                "gradecraft_ai_cache": "cache_key",
                "gradecraft_evaluations": "id,owner_id",
            }
            for table, column in schema_probes.items():
                cloud_store.select(table, {"select": column, "limit": "1"})
    except CloudStoreError as exc:
        return False, str(exc)
    return True, None


@app.on_event("startup")
def require_cloud_services():
    ready, reason = _runtime_ready(check_schema=True)
    if not ready:
        # Keep the web process alive during a transient cloud outage so Render
        # can deploy the release and the health endpoint can report the exact
        # degraded dependency. API operations still require Supabase and fail
        # closed through _cloud_call until the dependency is reachable.
        logger.error("Cloud services are unavailable during startup: %s", reason)
        return
    # Requeue durable work left behind by a server restart. Supabase Storage
    # keeps the source PDF and the cloud cache lets completed Gemini calls reuse work.
    for state in _list_states(statuses={"queued", "ocr_processing", "recognizing", "grading"}):
        # Imported local-only records have no public workspace owner. Keep them
        # private and do not unexpectedly restart their old jobs on deploy.
        if not state.get("owner_id"):
            continue
        if state.get("status") == "grading" and state.get("review_mappings"):
            SCRIPT_POOL.submit(_run_grading, state["prepared_id"], state["review_mappings"], state.get("result_id"), state["owner_id"])
        else:
            state["status"] = "queued"
            state["updated_at"] = _now()
            _save_state(state)
            SCRIPT_POOL.submit(_finish_prepare, state["prepared_id"], state["owner_id"])


def _normalized_question_label(label: str) -> str:
    label = str(label).strip().casefold()
    label = re.sub(r"^(?:question|ques|q)\s*", "", label)
    return re.sub(r"[\s.():#-]+", "", label)


def _clean_questions(items) -> list[dict]:
    cleaned, seen = [], set()
    for item in items:
        if not isinstance(item, dict):
            continue
        question_id, label, answer_text = item.get("id"), item.get("label"), item.get("answer_text")
        if (not isinstance(question_id, str) or not question_id.strip() or question_id in seen
                or not isinstance(label, str) or not label.strip() or not isinstance(answer_text, str)):
            continue
        seen.add(question_id)
        cleaned_item = {
            "id": question_id.strip(), "label": label.strip(),
            "question_text": item.get("question_text") if isinstance(item.get("question_text"), str) else "",
            "answer_text": answer_text.strip(),
            "subparts": [part for part in item.get("subparts", []) if isinstance(part, str)] if isinstance(item.get("subparts", []), list) else [],
            "pages": [str(page) for page in item.get("pages", [])] if isinstance(item.get("pages", []), list) else [],
            "needs_review": bool(item.get("needs_review")),
        }
        if isinstance(item.get("source_mode"), str) and item.get("source_mode"):
            cleaned_item["source_mode"] = item["source_mode"]
        cleaned.append(cleaned_item)
    return cleaned


def _friendly_gemini_error(message: str) -> str:
    if "User location is not supported for the API use" in (message or ""):
        return (
            "Gemini rejected requests from this server's outbound IP location "
            "(User location is not supported for the API use). Move the Render "
            "service to another supported region (e.g., render.oregon.yaml), then retry. "
            "Your uploaded files remain in Supabase."
        )
    return message


def _prepare_error(state: dict, status: str, message: str) -> None:
    message = _friendly_gemini_error(message)
    state.update({"status": status, "error": message[:700], "updated_at": _now()})
    try:
        _save_state(state)
    except Exception:
        logger.exception("Could not persist failed preparation state in Supabase")


def _finish_prepare(prepared_id: str, owner_id: str | None = None) -> dict:
    state = _get_state(prepared_id, owner_id)
    owner_id = state.get("owner_id")
    if state.get("status") == "awaiting_review":
        return state
    source = b""
    textbook_chunks: list[dict] = []
    try:
        state.update({"status": "ocr_processing", "updated_at": _now()})
        _save_state(state)
        kb = _get_kb(state["knowledgeBaseId"], owner_id)
        manifest, textbook_chunks = load_all_textbook_chunks(owner_id, kb["id"])
        tb_sig = manifest_signature(manifest)
        kb_text_for_ocr = None if is_textbook_marker_text(kb["content_text"]) else kb["content_text"]

        source = _cloud_call(cloud_store.download, state["student_storage_path"])
        student_text = extract_pdf_text(source, "student answer", kb_text=kb_text_for_ocr)
        source = b""
        gc.collect()

        ocr_path = f"workspaces/{owner_id}/submissions/{prepared_id}/ocr.txt"
        _cloud_call(cloud_store.upload, ocr_path, student_text.encode("utf-8"), "text/plain; charset=utf-8")
        state.update({"status": "recognizing", "ocr_storage_path": ocr_path, "updated_at": _now()})
        _save_state(state)
        if textbook_chunks or is_textbook_marker_text(kb["content_text"]):
            alignment = identify_question_alignment(
                student_text,
                kb["content_text"],
                textbook_chunks=textbook_chunks,
                textbook_sig=tb_sig,
            )
        else:
            alignment = identify_question_alignment(student_text, kb["content_text"])
        textbook_chunks = []
        students = _clean_questions(alignment.get("student_questions", []))
        references = _clean_questions(alignment.get("reference_questions", []))
        if not students or not references:
            raise ValueError("Could not identify question groups in both documents. Review the OCR and try again.")

        student_by_id = {question["id"]: question for question in students}
        reference_by_id = {question["id"]: question for question in references}
        valid_matches, used_students, used_references = [], set(), set()
        for match in alignment.get("matches", []):
            student_id, reference_id = match.get("student_id"), match.get("reference_id")
            if (student_id not in student_by_id or reference_id not in reference_by_id
                    or student_id in used_students or reference_id in used_references):
                continue
            student_question, reference_question = student_by_id[student_id], reference_by_id[reference_id]
            exact = bool(match.get("textbook_grounded")) or (
                _normalized_question_label(student_question["label"]) == _normalized_question_label(reference_question["label"])
            )
            match = dict(match)
            match["exact_label_match"] = exact
            if not exact and match.get("confidence") == "high":
                match["confidence"] = "low"
            if student_question.get("needs_review"):
                match["confidence"] = "low"
            valid_matches.append(match)
            used_students.add(student_id)
            used_references.add(reference_id)

        kb_meta = _kb_payload(kb, owner_id, manifest=manifest)
        state.update({
            "status": "awaiting_review", "student_questions": students,
            "reference_questions": references, "matches": valid_matches,
            "unmatched_student_ids": [question["id"] for question in students if question["id"] not in used_students],
            "unmatched_reference_ids": [question["id"] for question in references if question["id"] not in used_references],
            "warnings": alignment.get("warnings", []),
            "source_type": kb_meta["source_type"],
            "parts_count": kb_meta["parts_count"],
            "updated_at": _now(),
        })
        state.pop("error", None)
        _save_state(state)
        return state
    except HTTPException as exc:
        _prepare_error(state, "ocr_failed" if state.get("status") == "ocr_processing" else "recognition_failed", str(exc.detail))
        raise
    except Exception as exc:
        status = "ocr_failed" if state.get("status") == "ocr_processing" else "recognition_failed"
        _prepare_error(state, status, str(exc))
        logger.exception("Preparation failed for %s", state.get("student_filename", prepared_id))
        raise
    finally:
        source = b""
        textbook_chunks = []
        fitz.TOOLS.store_shrink(100)
        gc.collect()


def _create_prepared(kb_id: str, filename: str, data: bytes, *, batch_id: str | None = None) -> dict:
    owner_id = _active_owner_id()
    kb = _get_kb(kb_id, owner_id)
    prepared_id = str(uuid.uuid4())
    filename = _safe_filename(filename)
    storage_path = f"workspaces/{owner_id}/submissions/{prepared_id}/{filename}"
    _cloud_call(cloud_store.upload, storage_path, data, "application/pdf")
    state = {
        "pipeline_version": 4,
        "owner_id": owner_id,
        "prepared_id": prepared_id,
        "batch_id": batch_id,
        "student": Path(filename).stem,
        "student_filename": filename,
        "student_storage_path": storage_path,
        "knowledgeBaseId": kb["id"],
        "knowledgeBase": kb["name"],
        "status": "queued",
        "created_at": _now(),
        "updated_at": _now(),
    }
    try:
        _save_state(state)
    except Exception:
        try:
            cloud_store.delete(storage_path)
        except Exception:
            logger.exception("Could not remove an orphaned submission from Supabase Storage")
        raise
    return state


@app.get("/api/health")
def health():
    gemini_ready = bool(os.getenv("GEMINI_API_KEY"))
    supabase_ready = False
    reason = None
    if not gemini_ready:
        reason = "GEMINI_API_KEY is not configured."
    if cloud_store.configured():
        try:
            cloud_store.ping()
            supabase_ready = True
        except CloudStoreError as exc:
            reason = str(exc)
    else:
        reason = reason or "Supabase is required. Configure SUPABASE_URL and SUPABASE_SECRET_KEY."
    return {
        "ready": gemini_ready and supabase_ready,
        "ocr_ready": gemini_ready,
        "gemini_ready": gemini_ready,
        "supabase_ready": supabase_ready,
        "max_parallel_scripts": MAX_PARALLEL_SCRIPTS,
        "max_batch_scripts": MAX_BATCH_FILES,
        "gemini_scheduler": scheduler_stats(),
        "error": reason,
    }


@app.post("/api/session")
def create_browser_session(request: Request, response: Response):
    """Create a private browser workspace without requiring account signup."""
    response.headers["Cache-Control"] = "no-store"
    return {"session_token": _issue_session(request)}


@app.get("/api/knowledge-bases")
def list_knowledge_bases():
    owner_id = _active_owner_id()
    rows = _cloud_call(cloud_store.select, "gradecraft_knowledge_bases", {
        "owner_id": f"eq.{owner_id}",
        "select": "id,name,content_text,page_count,original_filename,created_at",
        "order": "name.asc", "limit": "500",
    })
    return [_kb_payload(row, owner_id) for row in rows if not str(row.get("name", "")).startswith("[Archived] ")]


@app.get("/api/knowledge-bases/{kb_id}")
def get_knowledge_base_detail(kb_id: str):
    owner_id = _active_owner_id()
    kb = _get_kb(kb_id, owner_id)
    return _kb_payload(kb, owner_id)


def _parse_part_titles(raw: str) -> list[str]:
    if not raw or not raw.strip():
        return []
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, list):
            return [str(x).strip() for x in parsed]
    except ValueError:
        pass
    return [line.strip() for line in raw.splitlines() if line.strip()]


def _validate_kb_file_bytes(upload_filename: str | None, data: bytes, label: str = "file") -> tuple[str, str, str]:
    if not upload_filename or not upload_filename.lower().endswith((".pdf", ".txt")):
        raise HTTPException(400, f"Upload {label} as a PDF or plain text (.txt) file.")
    if not data:
        raise HTTPException(400, f"{upload_filename} is empty.")
    if len(data) > MAX_FILE_BYTES:
        raise HTTPException(413, f"{upload_filename} exceeds the 30 MB limit.")
    filename = _safe_filename(upload_filename)
    content_type = "application/pdf" if filename.lower().endswith(".pdf") else "text/plain; charset=utf-8"
    return filename, content_type, hashlib.sha256(data).hexdigest()


def _extract_part_and_store(
    owner_id: str | None,
    kb_id: str,
    part_id: str,
    title: str,
    part_number: int,
    filename: str,
    storage_path: str,
    file_hash: str,
    *,
    data: bytes | None = None,
    progress_cb=None,
) -> tuple[dict, list[str]]:
    raw = data if data is not None else _cloud_call(cloud_store.download, storage_path)
    try:
        chunks, stats = extract_textbook_document(
            raw, filename, part_id=part_id, part_title=title, part_number=part_number, progress_cb=progress_cb,
        )
    finally:
        raw = b""
        fitz.TOOLS.store_shrink(100)
    chunks_path = save_part_chunks(owner_id, kb_id, part_id, chunks)
    headings = list(dict.fromkeys(c.get("heading", "") for c in chunks if c.get("heading")))[:12]
    part_meta = {
        "id": part_id,
        "title": title,
        "part_number": part_number,
        "filename": filename,
        "storage_path": storage_path,
        "chunks_storage_path": chunks_path,
        "file_hash": file_hash,
        "pages": stats["pages"],
        "chunk_count": stats["chunk_count"],
        "extraction_mode": stats["extraction_mode"],
        "created_at": _now(),
    }
    return part_meta, headings


def _run_kb_create_job(
    owner_id: str | None,
    job_id: str,
    kb_id: str,
    name: str,
    source_type: str,
    scheme_staged: dict | None,
    parts_staged: list[dict],
) -> dict:
    total_steps = (1 if scheme_staged else 0) + len(parts_staged)
    done_steps = 0
    try:
        _save_kb_job(owner_id, job_id, {
            "job_id": job_id, "kb_id": kb_id, "status": "processing",
            "stage": "Reading scheme..." if scheme_staged else "Extracting textbook parts...",
            "done_parts": 0, "total_parts": max(1, total_steps),
            "current_part": scheme_staged["filename"] if scheme_staged else (parts_staged[0]["title"] if parts_staged else ""),
        })

        has_scheme = scheme_staged is not None
        scheme_text = ""
        scheme_pages = 0
        primary_filename = scheme_staged["filename"] if scheme_staged else parts_staged[0]["filename"]
        primary_storage_path = scheme_staged["storage_path"] if scheme_staged else parts_staged[0]["storage_path"]
        primary_hash = scheme_staged["file_hash"] if scheme_staged else hashlib.sha256(
            "|".join(p["file_hash"] for p in parts_staged).encode("utf-8")
        ).hexdigest()

        if scheme_staged:
            s_data = _cloud_call(cloud_store.download, scheme_staged["storage_path"])
            try:
                if scheme_staged["filename"].lower().endswith(".pdf"):
                    scheme_text = extract_pdf_text(s_data, "reference solution")
                    with fitz.open(stream=s_data, filetype="pdf") as doc:
                        scheme_pages = len(doc)
                else:
                    scheme_text, scheme_pages = s_data.decode("utf-8-sig"), 0
            finally:
                s_data = b""
                fitz.TOOLS.store_shrink(100)
                gc.collect()
            if not scheme_text.strip():
                raise ValueError("No readable text was found in the marking scheme.")
            done_steps += 1
            _save_kb_job(owner_id, job_id, {
                "job_id": job_id, "kb_id": kb_id, "status": "processing",
                "stage": "Extracted marking scheme" + ("; processing textbook parts..." if parts_staged else ""),
                "done_parts": done_steps, "total_parts": max(1, total_steps),
                "current_part": parts_staged[0]["title"] if parts_staged else scheme_staged["filename"],
            })

        part_metas: list[dict] = []
        all_headings: list[str] = []
        seen_hashes: set[str] = set()
        for idx, p in enumerate(parts_staged, 1):
            if p["file_hash"] in seen_hashes:
                done_steps += 1
                continue
            seen_hashes.add(p["file_hash"])
            _save_kb_job(owner_id, job_id, {
                "job_id": job_id, "kb_id": kb_id, "status": "processing",
                "stage": f"Extracting {p['title']} ({idx}/{len(parts_staged)})...",
                "done_parts": done_steps, "total_parts": max(1, total_steps),
                "current_part": p["title"],
            })
            meta, headings = _extract_part_and_store(
                owner_id, kb_id, p["part_id"], p["title"], len(part_metas) + 1,
                p["filename"], p["storage_path"], p["file_hash"],
            )
            part_metas.append(meta)
            all_headings.extend(headings)
            done_steps += 1
            gc.collect()

        tb_pages = sum(p["pages"] for p in part_metas)
        total_pages = (scheme_pages + tb_pages) if has_scheme else tb_pages
        content_text = scheme_text if has_scheme else make_textbook_kb_summary(name, part_metas, all_headings)

        row = {
            "id": kb_id, "name": name, "original_filename": primary_filename,
            "storage_path": primary_storage_path, "content_text": content_text,
            "page_count": total_pages, "file_hash": primary_hash, "owner_id": owner_id,
        }
        _cloud_call(cloud_store.insert, "gradecraft_knowledge_bases", row)
        manifest = save_kb_manifest(owner_id, kb_id, {
            "source_type": "hybrid" if (has_scheme and part_metas) else ("scheme" if has_scheme else "textbook"),
            "has_scheme": has_scheme,
            "parts": part_metas,
        })
        if has_scheme:
            try:
                prewarm_reference_questions(scheme_text)
            except Exception:
                logger.warning("Pre-warming reference questions failed for KB %s; will retry during evaluation", kb_id)

        payload = _kb_payload(row, owner_id, manifest=manifest)
        _save_kb_job(owner_id, job_id, {
            "job_id": job_id, "kb_id": kb_id, "status": "complete",
            "stage": "Ready for grading", "done_parts": max(1, total_steps),
            "total_parts": max(1, total_steps), "kb": payload,
        })
        return payload
    except Exception as exc:
        logger.exception("KB creation job %s failed", job_id)
        for staged in ([scheme_staged] if scheme_staged else []) + list(parts_staged):
            try:
                cloud_store.delete(staged["storage_path"])
            except Exception:
                pass
        _save_kb_job(owner_id, job_id, {
            "job_id": job_id, "kb_id": kb_id, "status": "failed",
            "stage": "Failed", "done_parts": done_steps, "total_parts": max(1, total_steps),
            "error": _friendly_gemini_error(str(exc))[:600],
        })
        raise
    finally:
        fitz.TOOLS.store_shrink(100)
        gc.collect()


def _run_add_parts_job(owner_id: str | None, job_id: str, kb_id: str, parts_staged: list[dict]) -> dict:
    done = 0
    total = max(1, len(parts_staged))
    try:
        kb = _get_kb(kb_id, owner_id)
        manifest = load_kb_manifest(owner_id, kb_id)
        existing_parts = list(manifest.get("parts") or [])
        existing_hashes = {p.get("file_hash") for p in existing_parts if p.get("file_hash")}
        has_scheme = bool(manifest.get("has_scheme", not is_textbook_marker_text(kb.get("content_text"))))

        new_parts = list(existing_parts)
        extra_headings: list[str] = []
        for idx, p in enumerate(parts_staged, 1):
            if p["file_hash"] in existing_hashes:
                done += 1
                continue
            existing_hashes.add(p["file_hash"])
            _save_kb_job(owner_id, job_id, {
                "job_id": job_id, "kb_id": kb_id, "status": "processing",
                "stage": f"Extracting textbook part {idx} of {total}: {p['title']}...",
                "done_parts": done, "total_parts": total, "current_part": p["title"],
            })
            meta, headings = _extract_part_and_store(
                owner_id, kb_id, p["part_id"], p["title"], len(new_parts) + 1,
                p["filename"], p["storage_path"], p["file_hash"],
            )
            new_parts.append(meta)
            extra_headings.extend(headings)
            done += 1
            gc.collect()

        saved_manifest = save_kb_manifest(owner_id, kb_id, {
            "source_type": "hybrid" if (has_scheme and new_parts) else ("scheme" if has_scheme else "textbook"),
            "has_scheme": has_scheme,
            "parts": new_parts,
        })
        prev_tb_pages = sum(int(p.get("pages") or 0) for p in existing_parts)
        new_tb_pages = sum(int(p.get("pages") or 0) for p in new_parts)
        scheme_pages = max(0, int(kb.get("page_count") or 0) - prev_tb_pages) if has_scheme else 0
        updated_pages = scheme_pages + new_tb_pages
        update_fields = {"page_count": updated_pages}
        if not has_scheme:
            update_fields["content_text"] = make_textbook_kb_summary(kb["name"], new_parts, extra_headings)
        _cloud_call(cloud_store.update, "gradecraft_knowledge_bases", {"id": f"eq.{kb_id}", "owner_id": f"eq.{owner_id}"}, update_fields)
        kb["page_count"] = updated_pages
        if not has_scheme:
            kb["content_text"] = update_fields["content_text"]
        payload = _kb_payload(kb, owner_id, manifest=saved_manifest)
        _save_kb_job(owner_id, job_id, {
            "job_id": job_id, "kb_id": kb_id, "status": "complete",
            "stage": "Textbook parts attached", "done_parts": total, "total_parts": total, "kb": payload,
        })
        return payload
    except Exception as exc:
        logger.exception("Add textbook parts job %s failed", job_id)
        for p in parts_staged:
            try:
                cloud_store.delete(p["storage_path"])
            except Exception:
                pass
        _save_kb_job(owner_id, job_id, {
            "job_id": job_id, "kb_id": kb_id, "status": "failed",
            "stage": "Failed", "done_parts": done, "total_parts": total, "error": _friendly_gemini_error(str(exc))[:600],
        })
        raise
    finally:
        fitz.TOOLS.store_shrink(100)
        gc.collect()


@app.post("/api/knowledge-bases")
async def create_knowledge_base(
    name: str = Form(...),
    source_type: str = Form("scheme"),
    async_job: str = Form("0"),
    part_titles: str = Form(""),
    file: Optional[UploadFile] = File(None),
    textbook_files: list[UploadFile] = File(default=[]),
):
    if not name.strip():
        raise HTTPException(400, "Enter a name for this scheme or textbook.")
    mode = source_type.strip().casefold()
    if mode not in {"scheme", "textbook"}:
        raise HTTPException(400, "source_type must be 'scheme' or 'textbook'.")

    owner_id = _active_owner_id()
    kb_id = str(uuid.uuid4())
    titles = _parse_part_titles(part_titles)

    # Normalise files depending on mode (scheme vs pure textbook upload).
    tb_uploads = [f for f in (textbook_files or []) if f and f.filename]
    scheme_upload = file if (mode == "scheme" and file and file.filename) else None
    if mode == "textbook" and file and file.filename:
        tb_uploads.insert(0, file)

    if mode == "scheme" and not scheme_upload:
        raise HTTPException(400, "Upload a marking scheme PDF or plain text file.")
    if mode == "textbook" and not tb_uploads:
        raise HTTPException(400, "Upload at least one textbook chapter/part PDF or text file.")
    if len(tb_uploads) > MAX_KB_PARTS:
        raise HTTPException(400, f"Upload at most {MAX_KB_PARTS} textbook parts per request.")

    # Fast single-scheme deduplication path when creating a pure scheme with no extra parts.
    scheme_staged = None
    if scheme_upload:
        s_data = await scheme_upload.read()
        s_name, s_ct, s_hash = _validate_kb_file_bytes(scheme_upload.filename, s_data, "marking scheme")
        if not tb_uploads:
            existing = _cloud_call(cloud_store.select, "gradecraft_knowledge_bases", {
                "owner_id": f"eq.{owner_id}", "file_hash": f"eq.{s_hash}",
                "select": "id,name,content_text,page_count,original_filename,created_at", "limit": "1",
            })
            if existing:
                payload = _kb_payload(existing[0], owner_id)
                payload["cached"] = True
                return payload if async_job != "1" else {"status": "complete", "kb": payload, "kb_id": payload["id"]}
        s_path = f"workspaces/{owner_id}/knowledge-bases/{kb_id}/{s_name}"
        await run_in_threadpool(_cloud_call, cloud_store.upload, s_path, s_data, s_ct)
        del s_data
        scheme_staged = {"filename": s_name, "content_type": s_ct, "storage_path": s_path, "file_hash": s_hash}

    parts_staged: list[dict] = []
    try:
        for idx, tb_file in enumerate(tb_uploads, 1):
            p_data = await tb_file.read()
            p_name, p_ct, p_hash = _validate_kb_file_bytes(tb_file.filename, p_data, "textbook part")
            part_id = str(uuid.uuid4())
            p_path = f"workspaces/{owner_id}/knowledge-bases/{kb_id}/parts/{part_id}/{p_name}"
            await run_in_threadpool(_cloud_call, cloud_store.upload, p_path, p_data, p_ct)
            del p_data
            title = titles[idx - 1] if idx - 1 < len(titles) and titles[idx - 1] else Path(p_name).stem
            parts_staged.append({
                "part_id": part_id, "title": title, "filename": p_name,
                "content_type": p_ct, "storage_path": p_path, "file_hash": p_hash,
            })
    except Exception:
        for staged in ([scheme_staged] if scheme_staged else []) + parts_staged:
            try:
                cloud_store.delete(staged["storage_path"])
            except Exception:
                pass
        raise

    if mode == "textbook" and parts_staged:
        combined_hash = hashlib.sha256("|".join(p["file_hash"] for p in parts_staged).encode("utf-8")).hexdigest()
        existing_tb = _cloud_call(cloud_store.select, "gradecraft_knowledge_bases", {
            "owner_id": f"eq.{owner_id}", "file_hash": f"eq.{combined_hash}",
            "select": "id,name,content_text,page_count,original_filename,created_at", "limit": "1",
        })
        if existing_tb:
            for p in parts_staged:
                try:
                    cloud_store.delete(p["storage_path"])
                except Exception:
                    pass
            payload = _kb_payload(existing_tb[0], owner_id)
            payload["cached"] = True
            return payload if async_job != "1" else {"status": "complete", "kb": payload, "kb_id": payload["id"]}

    job_id = str(uuid.uuid4())
    if async_job == "1":
        _save_kb_job(owner_id, job_id, {
            "job_id": job_id, "kb_id": kb_id, "status": "queued",
            "stage": "Queued for extraction...", "done_parts": 0,
            "total_parts": (1 if scheme_staged else 0) + len(parts_staged),
        })
        SCRIPT_POOL.submit(_run_kb_create_job, owner_id, job_id, kb_id, name.strip(), mode, scheme_staged, parts_staged)
        return {"job_id": job_id, "kb_id": kb_id, "status": "processing"}

    try:
        payload = await run_in_threadpool(_run_kb_create_job, owner_id, job_id, kb_id, name.strip(), mode, scheme_staged, parts_staged)
        payload["cached"] = False
        return payload
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, f"Could not read uploaded reference: {str(exc)[:500]}") from exc


@app.post("/api/knowledge-bases/{kb_id}/parts")
async def add_textbook_parts(
    kb_id: str,
    files: list[UploadFile] = File(...),
    part_titles: str = Form(""),
    async_job: str = Form("0"),
):
    owner_id = _active_owner_id()
    kb = _get_kb(kb_id, owner_id)
    if not files or not any(f and f.filename for f in files):
        raise HTTPException(400, "Select at least one textbook PDF or text file.")
    if len(files) > MAX_KB_PARTS:
        raise HTTPException(400, f"Upload at most {MAX_KB_PARTS} textbook parts at once.")

    titles = _parse_part_titles(part_titles)
    parts_staged: list[dict] = []
    try:
        for idx, tb_file in enumerate(files, 1):
            p_data = await tb_file.read()
            p_name, p_ct, p_hash = _validate_kb_file_bytes(tb_file.filename, p_data, "textbook part")
            part_id = str(uuid.uuid4())
            p_path = f"workspaces/{owner_id}/knowledge-bases/{kb['id']}/parts/{part_id}/{p_name}"
            await run_in_threadpool(_cloud_call, cloud_store.upload, p_path, p_data, p_ct)
            del p_data
            title = titles[idx - 1] if idx - 1 < len(titles) and titles[idx - 1] else Path(p_name).stem
            parts_staged.append({
                "part_id": part_id, "title": title, "filename": p_name,
                "content_type": p_ct, "storage_path": p_path, "file_hash": p_hash,
            })
    except Exception:
        for p in parts_staged:
            try:
                cloud_store.delete(p["storage_path"])
            except Exception:
                pass
        raise

    job_id = str(uuid.uuid4())
    if async_job == "1":
        _save_kb_job(owner_id, job_id, {
            "job_id": job_id, "kb_id": kb["id"], "status": "queued",
            "stage": "Queued textbook part extraction...", "done_parts": 0, "total_parts": len(parts_staged),
        })
        SCRIPT_POOL.submit(_run_add_parts_job, owner_id, job_id, kb["id"], parts_staged)
        return {"job_id": job_id, "kb_id": kb["id"], "status": "processing"}

    try:
        return await run_in_threadpool(_run_add_parts_job, owner_id, job_id, kb["id"], parts_staged)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, f"Could not extract textbook part: {str(exc)[:500]}") from exc


def _remove_kb_part_impl(owner_id: str | None, kb_id: str, part_id: str) -> dict:
    kb = _get_kb(kb_id, owner_id)
    part_id = _uuid(part_id, "textbook part ID")
    manifest = load_kb_manifest(owner_id, kb["id"])
    existing_parts = list(manifest.get("parts") or [])
    target = next((p for p in existing_parts if p.get("id") == part_id), None)
    if not target:
        raise HTTPException(404, "Textbook part not found in this knowledge base.")
    remaining = [p for p in existing_parts if p.get("id") != part_id]
    has_scheme = bool(manifest.get("has_scheme", not is_textbook_marker_text(kb.get("content_text"))))
    if not has_scheme and not remaining:
        raise HTTPException(400, "A textbook-only knowledge base must retain at least one textbook part.")
    for idx, p in enumerate(remaining, 1):
        p["part_number"] = idx
    for path in (target.get("chunks_storage_path"), target.get("storage_path")):
        if path:
            try:
                cloud_store.delete(path)
            except Exception:
                pass

    saved_manifest = save_kb_manifest(owner_id, kb["id"], {
        "source_type": "hybrid" if (has_scheme and remaining) else ("scheme" if has_scheme else "textbook"),
        "has_scheme": has_scheme,
        "parts": remaining,
    })
    prev_tb_pages = sum(int(p.get("pages") or 0) for p in existing_parts)
    new_tb_pages = sum(int(p.get("pages") or 0) for p in remaining)
    scheme_pages = max(0, int(kb.get("page_count") or 0) - prev_tb_pages) if has_scheme else 0
    updated_pages = scheme_pages + new_tb_pages
    update_fields = {"page_count": updated_pages}
    if not has_scheme:
        update_fields["content_text"] = make_textbook_kb_summary(kb["name"], remaining)
    _cloud_call(cloud_store.update, "gradecraft_knowledge_bases", {"id": f"eq.{kb['id']}", "owner_id": f"eq.{owner_id}"}, update_fields)
    kb["page_count"] = updated_pages
    if not has_scheme:
        kb["content_text"] = update_fields["content_text"]
    return _kb_payload(kb, owner_id, manifest=saved_manifest)


@app.delete("/api/knowledge-bases/{kb_id}/parts/{part_id}")
@app.post("/api/knowledge-bases/{kb_id}/parts/{part_id}/delete")
def delete_textbook_part(kb_id: str, part_id: str):
    return _remove_kb_part_impl(_active_owner_id(), kb_id, part_id)


@app.get("/api/kb-jobs/{job_id}")
def get_kb_job_status(job_id: str):
    job_id = _uuid(job_id, "knowledge-base job ID")
    job = _get_kb_job(_active_owner_id(), job_id)
    if not job:
        raise HTTPException(404, "Knowledge-base upload job not found.")
    return job


@app.get("/api/prepared")
def list_prepared_evaluations():
    states = _list_states(statuses={"awaiting_review", "grading_failed"})
    return [_api_state(state) for state in sorted(states, key=lambda state: state.get("updated_at", ""), reverse=True)]


@app.post("/api/prepared/{prepared_id}/review")
def save_question_review(prepared_id: str, request: SaveQuestionReview):
    state = _get_state(prepared_id)
    if state.get("status") == "grading":
        raise HTTPException(409, "Grading is in progress; mappings cannot be changed.")
    students = {question["id"]: question for question in state.get("student_questions", [])}
    references = {question["id"]: question for question in state.get("reference_questions", [])}
    reviewed, used_students, used_references = [], set(), set()
    for mapping in request.mappings:
        if mapping.student_id not in students:
            raise HTTPException(400, "Question review contains an unknown student question.")
        if mapping.student_id in used_students:
            raise HTTPException(400, "A student question was mapped more than once.")
        used_students.add(mapping.student_id)
        if mapping.reference_id is not None:
            if mapping.reference_id not in references:
                raise HTTPException(400, "Question review contains an unknown reference question.")
            if mapping.reference_id in used_references:
                raise HTTPException(400, "Each reference question can only be used once.")
            used_references.add(mapping.reference_id)
        reviewed.append({
            "student_question_id": mapping.student_id,
            "student_label": students[mapping.student_id]["label"],
            "reference_question_id": mapping.reference_id,
            "reference_label": references[mapping.reference_id]["label"] if mapping.reference_id else None,
        })
    state.update({"status": "awaiting_review", "reviewed_questions": reviewed, "updated_at": _now()})
    _save_state(state)
    return {"saved_to": "Supabase"}


@app.post("/api/prepare")
async def prepare_paper(kb_id: str = Form(...), file: UploadFile = File(...)):
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(400, "Upload the student's answer paper as a PDF.")
    data = await file.read()
    if not data or len(data) > MAX_FILE_BYTES:
        raise HTTPException(413 if data else 400, "File exceeds 30 MB or is empty.")
    state = await run_in_threadpool(_create_prepared, kb_id, file.filename, data)
    try:
        return _api_state(await run_in_threadpool(_finish_prepare, state["prepared_id"], state.get("owner_id")))
    except Exception as exc:
        current = _get_state(state["prepared_id"], state.get("owner_id"))
        error = current.get("error", "Gemini could not prepare this paper.")
        status = 503 if "outbound IP location" in error else 422 if current.get("status") == "recognition_failed" else 502
        raise HTTPException(status, error) from exc


@app.post("/api/prepare-batch")
async def prepare_batch(kb_id: str = Form(...), files: list[UploadFile] = File(...)):
    if not 1 <= len(files) <= MAX_BATCH_FILES:
        raise HTTPException(400, f"Upload between 1 and {MAX_BATCH_FILES} student PDFs in one batch.")
    for file in files:
        if not file.filename or not file.filename.lower().endswith(".pdf"):
            raise HTTPException(400, "Every student answer paper must be a PDF.")
    batch_id = str(uuid.uuid4())
    total_bytes = 0
    for file in files:
        file_size = file.size
        if file_size is None:
            file.file.seek(0, os.SEEK_END)
            file_size = file.file.tell()
            file.file.seek(0)
        total_bytes += file_size
        if not file_size or file_size > MAX_FILE_BYTES:
            raise HTTPException(413 if file_size else 400, f"{file.filename} is empty or exceeds the 30 MB per-file limit.")
    if total_bytes > MAX_BATCH_FILES * MAX_FILE_BYTES:
        raise HTTPException(413, "Batch upload exceeds the maximum size.")

    states = []
    try:
        for file in files:
            await file.seek(0)
            data = await file.read()
            state = await run_in_threadpool(_create_prepared, kb_id, file.filename, data, batch_id=batch_id)
            states.append(state)
            del data
    except Exception:
        for state in states:
            try:
                cloud_store.delete(state["student_storage_path"])
            except Exception:
                logger.exception("Batch rollback could not remove an uploaded source file")
        raise
    gc.collect()
    for state in states:
        SCRIPT_POOL.submit(_finish_prepare, state["prepared_id"], state.get("owner_id"))
    return {"batch_id": batch_id, "status": "processing", "items": [_api_state(state) for state in states]}


def _validate_mappings(state: dict, mappings: list[QuestionMapping]) -> tuple[list[dict], list[dict]]:
    students = {question["id"]: question for question in state.get("student_questions", []) if question.get("id")}
    references = {question["id"]: question for question in state.get("reference_questions", []) if question.get("id")}
    used_students, used_references = set(), set()
    reviewed, pairs = [], []
    for mapping in mappings:
        student_id, reference_id = mapping.student_id, mapping.reference_id
        if student_id not in students:
            raise HTTPException(400, "Question review contains an unknown student question.")
        if student_id in used_students:
            raise HTTPException(400, "A student question was mapped more than once.")
        used_students.add(student_id)
        student_question = students[student_id]
        if reference_id is not None and reference_id not in references:
            raise HTTPException(400, "Question review contains an unknown reference question.")
        if reference_id is not None:
            if reference_id in used_references:
                raise HTTPException(400, "Each reference question can only be used once.")
            used_references.add(reference_id)
            reference_question = references[reference_id]
            if not student_question.get("answer_text", "").strip():
                raise HTTPException(400, f"No answer text was recognized for {student_question['label']}. Leave it ungraded or upload a clearer scan.")
            pairs.append({"student": student_question, "reference": reference_question})
        reviewed.append({
            "student_question_id": student_id,
            "student_label": student_question["label"],
            "reference_question_id": reference_id,
            "reference_label": references[reference_id]["label"] if reference_id else None,
        })
    if not pairs:
        raise HTTPException(400, "Map at least one student question to a reference before grading.")
    if used_students != set(students):
        raise HTTPException(400, "Review every attempted question; explicitly leave unmatched questions ungraded.")
    return reviewed, pairs


def _claim_grading(state: dict, reviewed: list[dict], mappings: list[dict], result_id: str) -> None:
    state.update({
        "status": "grading", "reviewed_questions": reviewed,
        "review_mappings": mappings, "result_id": result_id, "updated_at": _now(),
    })
    prepared_id = state["prepared_id"]
    rows = _cloud_call(cloud_store.update, "gradecraft_prepared_evaluations", {
        "id": f"eq.{prepared_id}", "owner_id": f"eq.{state.get('owner_id')}",
        "status": "in.(awaiting_review,grading_failed)",
    }, _state_row(state))
    if not rows:
        raise HTTPException(409, "This paper has already been submitted for grading.")


def _run_grading(prepared_id: str, mappings_data: list[dict], result_id: str | None = None,
                 owner_id: str | None = None) -> dict:
    state = _get_state(prepared_id, owner_id)
    owner_id = state.get("owner_id")
    result_id = result_id or state.get("result_id") or str(uuid.uuid4())
    if state.get("status") != "grading":
        raise ValueError("This evaluation is not queued for grading.")
    mappings = [QuestionMapping(**mapping) for mapping in mappings_data]
    reviewed, pairs = _validate_mappings(state, mappings)
    textbook_chunks: list[dict] = []
    try:
        manifest, textbook_chunks = load_all_textbook_chunks(owner_id, state["knowledgeBaseId"])
        if textbook_chunks:
            for pair in pairs:
                st_q, rf_q = pair["student"], pair["reference"]
                query = "\n".join(filter(None, [
                    rf_q.get("label", ""),
                    rf_q.get("question_text", ""),
                    rf_q.get("answer_text", "")[:1400],
                    st_q.get("answer_text", "")[:1400],
                ]))
                excerpts = retrieve_textbook_excerpts(query, textbook_chunks, max_chunks=4, max_chars=4800)
                if excerpts:
                    pair["textbook_excerpts"] = excerpts
        textbook_chunks = []

        summary = grade_pairs(pairs)
        report = report_text(summary) or "No report was returned."
        record = {
            "id": result_id,
            "owner_id": owner_id,
            "knowledge_base_id": state["knowledgeBaseId"],
            "knowledge_base_name": state["knowledgeBase"],
            "student_name": state["student"],
            "student_filename": state["student_filename"],
            "student_storage_path": state["student_storage_path"],
            "question_review": reviewed,
            "report_text": report,
            "summary": summary,
            "batch_id": state.get("batch_id"),
            "created_at": _now(),
        }
        pdf_bytes = create_report_bytes({**record, "student": state["student"], "knowledgeBase": state["knowledgeBase"], "report": report})
        report_path = f"workspaces/{owner_id}/reports/{result_id}/GradeCraft-{result_id[:8]}.pdf"
        _cloud_call(cloud_store.upload, report_path, pdf_bytes, "application/pdf")
        record["pdf_storage_path"] = report_path
        _cloud_call(cloud_store.insert, "gradecraft_evaluations", record, upsert=True)
        state.update({"status": "complete", "result_id": result_id, "updated_at": _now()})
        state.pop("error", None)
        _save_state(state)
        return _result_payload(record)
    except Exception as exc:
        state.update({"status": "grading_failed", "error": str(exc)[:700], "updated_at": _now()})
        try:
            _save_state(state)
        except Exception:
            logger.exception("Could not persist grading failure status")
        logger.exception("Gemini evaluation failed for prepared paper %s", prepared_id)
        raise
    finally:
        textbook_chunks = []
        gc.collect()


@app.post("/api/evaluate")
async def evaluate_paper(request: ConfirmEvaluation):
    state = _get_state(request.prepared_id)
    if state.get("status") not in {"awaiting_review", "grading_failed"}:
        raise HTTPException(409, "This paper is not ready for grading.")
    reviewed, _ = _validate_mappings(state, request.mappings)
    result_id = str(uuid.uuid4())
    _claim_grading(state, reviewed, [mapping.model_dump() for mapping in request.mappings], result_id)
    try:
        return await run_in_threadpool(_run_grading, state["prepared_id"], [mapping.model_dump() for mapping in request.mappings], result_id, state.get("owner_id"))
    except Exception as exc:
        current = _get_state(state["prepared_id"], state.get("owner_id"))
        raise HTTPException(502, f"Evaluation failed: {current.get('error', str(exc))[:500]}") from exc


@app.post("/api/evaluate-batch")
async def evaluate_batch(request: ConfirmBatchEvaluation):
    if len(request.items) > MAX_BATCH_FILES:
        raise HTTPException(400, f"This server can evaluate at most {MAX_BATCH_FILES} scripts in one batch.")
    ids = [item.prepared_id for item in request.items]
    if len(set(ids)) != len(ids):
        raise HTTPException(400, "A student paper appears more than once in this batch.")
    states, claims = [], []
    batch_id = None
    for item in request.items:
        state = _get_state(item.prepared_id)
        if state.get("status") not in {"awaiting_review", "grading_failed"}:
            raise HTTPException(409, f"{state.get('student', 'A paper')} is not ready for grading.")
        if batch_id is None:
            batch_id = state.get("batch_id")
        elif state.get("batch_id") != batch_id:
            raise HTTPException(400, "All papers in a batch must come from the same upload batch.")
        reviewed, _ = _validate_mappings(state, item.mappings)
        mapping_data = [mapping.model_dump() for mapping in item.mappings]
        result_id = str(uuid.uuid4())
        claims.append((state, reviewed, mapping_data, result_id))
        states.append(state)

    claimed = []
    try:
        for state, reviewed, mapping_data, result_id in claims:
            _claim_grading(state, reviewed, mapping_data, result_id)
            claimed.append(state)
    except Exception:
        for state in claimed:
            state["status"] = "awaiting_review"
            state.pop("review_mappings", None)
            state["updated_at"] = _now()
            _save_state(state)
        raise
    for state, _, mapping_data, result_id in claims:
        SCRIPT_POOL.submit(_run_grading, state["prepared_id"], mapping_data, result_id, state.get("owner_id"))
    return {"batch_id": batch_id, "status": "grading", "items": [state["prepared_id"] for state in states]}


@app.get("/api/batches/active")
def active_batches():
    states = _list_states(statuses={"queued", "ocr_processing", "recognizing", "grading"})
    grouped: dict[str, dict] = {}
    for state in states:
        bid = state.get("batch_id")
        if not bid:
            continue
        entry = grouped.setdefault(bid, {"batch_id": bid, "phase": "preparing", "items": [], "updated_at": ""})
        if state.get("status") == "grading":
            entry["phase"] = "grading"
        entry["updated_at"] = max(entry["updated_at"], str(state.get("updated_at") or ""))
        entry["items"].append({
            "prepared_id": state["prepared_id"],
            "student": state.get("student"),
            "status": state.get("status"),
        })
    return sorted(grouped.values(), key=lambda x: x["updated_at"], reverse=True)


@app.get("/api/batches/{batch_id}")
def batch_status(batch_id: str):
    batch_id = _uuid(batch_id, "batch ID")
    states = _list_states(batch_id=batch_id)
    if not states:
        raise HTTPException(404, "Batch not found in Supabase.")
    evals_by_id = {}
    if any(state.get("result_id") and state.get("status") == "complete" for state in states):
        eval_rows = _cloud_call(cloud_store.select, "gradecraft_evaluations", {
            "owner_id": f"eq.{_active_owner_id()}",
            "batch_id": f"eq.{batch_id}",
            "select": "id,knowledge_base_id,knowledge_base_name,student_name,student_filename,student_storage_path,question_review,report_text,summary,pdf_storage_path,batch_id,created_at",
            "limit": "50",
        })
        evals_by_id = {row["id"]: row for row in eval_rows if row.get("id")}
    items = []
    for state in states:
        item = {
            "prepared_id": state["prepared_id"], "student": state.get("student"),
            "status": state.get("status"), "error": state.get("error"),
        }
        if state.get("status") in {"awaiting_review", "grading_failed", "complete"}:
            item["prepared"] = _api_state(state)
        if state.get("result_id") and state.get("status") == "complete":
            record = evals_by_id.get(state["result_id"])
            if record is not None:
                item["result"] = _result_payload(record)
            else:
                try:
                    item["result"] = _result_payload(_get_evaluation(state["result_id"]))
                except HTTPException:
                    item["status"] = "saving_result"
        items.append(item)
    preparation_pending = {"queued", "ocr_processing", "recognizing"}
    grading_pending = {"grading"}
    item_statuses = {item["status"] for item in items}
    if item_statuses & preparation_pending:
        batch_state = "preparing"
    elif item_statuses & grading_pending:
        batch_state = "grading"
    else:
        batch_state = "complete"
    return {
        "batch_id": batch_id,
        "status": batch_state,
        "items": items,
    }


@app.get("/api/results/{result_id}/pdf")
def download_pdf(result_id: str):
    record = _get_evaluation(result_id)
    path = record.get("pdf_storage_path")
    if not path:
        raise HTTPException(404, "This result has no PDF report in Supabase Storage.")
    pdf = _cloud_call(cloud_store.download, path)
    filename = f"GradeCraft-{record['id'][:8]}.pdf"
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/results")
def result_history():
    rows = _cloud_call(cloud_store.select, "gradecraft_evaluations", {
        "owner_id": f"eq.{_active_owner_id()}",
        "select": "id,knowledge_base_id,knowledge_base_name,student_name,student_filename,question_review,report_text,summary,pdf_storage_path,batch_id,created_at",
        "order": "created_at.desc", "limit": "100",
    })
    return [_result_payload(row) for row in rows if row.get("summary")]


@app.get("/api/batches/{batch_id}/results")
def batch_results(batch_id: str):
    batch_id = _uuid(batch_id, "batch ID")
    rows = _cloud_call(cloud_store.select, "gradecraft_evaluations", {
        "owner_id": f"eq.{_active_owner_id()}",
        "batch_id": f"eq.{batch_id}",
        "select": "id,knowledge_base_id,knowledge_base_name,student_name,student_filename,question_review,report_text,summary,pdf_storage_path,batch_id,created_at",
        "order": "created_at.asc", "limit": "10",
    })
    return [_result_payload(row) for row in rows]


@app.get("/api/accuracy")
def evaluation_accuracy():
    """Compute grounded OCR label-detection, examiner-agreement, and rubric-integrity accuracy metrics."""
    owner_id = _active_owner_id()
    states = _list_states()
    eval_rows = _cloud_call(cloud_store.select, "gradecraft_evaluations", {
        "owner_id": f"eq.{owner_id}",
        "select": "id,knowledge_base_id,knowledge_base_name,student_name,student_filename,question_review,summary,batch_id,created_at",
        "order": "created_at.desc", "limit": "200",
    })
    evaluations = [row for row in eval_rows if isinstance(row.get("summary"), dict)]

    states_by_result_id = {
        state.get("result_id"): state
        for state in states
        if state.get("result_id")
    }

    total_detected = 0
    high_conf_labels = 0
    zero_warning_papers = 0
    prepared_with_questions = 0
    successful_runs = 0
    failed_runs = 0

    agreed_mappings = 0
    comparable_mappings = 0
    remapped_count = 0

    for state in states:
        status = str(state.get("status") or "")
        if status in {"awaiting_review", "complete"}:
            successful_runs += 1
        elif status in {"ocr_failed", "recognition_failed", "grading_failed"}:
            failed_runs += 1

        s_qs = [q for q in state.get("student_questions", []) if isinstance(q, dict)]
        if s_qs:
            prepared_with_questions += 1
            total_detected += len(s_qs)
            high_conf_labels += sum(1 for q in s_qs if not q.get("needs_review"))
            if not state.get("warnings"):
                zero_warning_papers += 1

        reviewed = [r for r in state.get("reviewed_questions", []) if isinstance(r, dict)]
        matches_by_sid = {
            m.get("student_id"): m
            for m in state.get("matches", [])
            if isinstance(m, dict) and m.get("student_id")
        }
        for rev in reviewed:
            sid = rev.get("student_question_id")
            final_ref = rev.get("reference_question_id")
            ai_match = matches_by_sid.get(sid)
            if final_ref is None and not ai_match:
                continue
            comparable_mappings += 1
            if (
                ai_match
                and ai_match.get("exact_label_match")
                and ai_match.get("confidence") == "high"
                and ai_match.get("reference_id") == final_ref
            ):
                agreed_mappings += 1
            else:
                remapped_count += 1

    total_questions_graded = 0
    valid_rubric_questions = 0
    total_criteria = 0
    criteria_with_evidence = 0
    scores: list[float] = []
    percentages: list[float] = []
    score_bands = {"distinction": 0, "first_class": 0, "pass": 0, "support": 0}
    scheme_acc: dict[str, dict] = {}
    audits: list[dict] = []

    for record in evaluations:
        summary = record.get("summary") or {}
        q_rows = [q for q in summary.get("questions", []) if isinstance(q, dict)]
        state = states_by_result_id.get(record["id"])
        scheme_name = record.get("knowledge_base_name") or "Standard Scheme"
        total_val = float(summary.get("total") or 0.0)
        pct_val = float(summary.get("percentage") or 0.0)
        scores.append(total_val)
        percentages.append(pct_val)

        if pct_val >= 75:
            score_bands["distinction"] += 1
        elif pct_val >= 60:
            score_bands["first_class"] += 1
        elif pct_val >= 40:
            score_bands["pass"] += 1
        else:
            score_bands["support"] += 1

        script_valid_q = 0
        q_by_label = {str(q.get("label") or ""): q for q in q_rows}
        for q in q_rows:
            total_questions_graded += 1
            maximum = float(q.get("maximum") or 0.0)
            awarded = float(q.get("awarded") or 0.0)
            criteria = [c for c in q.get("criteria", []) if isinstance(c, dict)]
            total_criteria += len(criteria)
            ev_ok = sum(1 for c in criteria if str(c.get("evidence") or "").strip())
            criteria_with_evidence += ev_ok
            crit_sum_ok = (not criteria) or math.isclose(
                sum(float(c.get("maximum") or 0.0) for c in criteria),
                maximum,
                abs_tol=0.05,
            )
            q_ok = (
                0.0 <= awarded <= maximum <= 10.0
                and maximum > 0.0
                and crit_sum_ok
                and bool(str(q.get("reason") or "").strip())
            )
            if q_ok:
                valid_rubric_questions += 1
                script_valid_q += 1

        # Per-script AI label agreement vs examiner review
        script_exact = 0
        script_remapped = 0
        script_needs_review = 0
        question_checks = []
        if state:
            s_qs_by_id = {q.get("id"): q for q in state.get("student_questions", []) if isinstance(q, dict)}
            r_qs_by_id = {q.get("id"): q for q in state.get("reference_questions", []) if isinstance(q, dict)}
            matches_by_sid = {
                m.get("student_id"): m for m in state.get("matches", []) if isinstance(m, dict) and m.get("student_id")
            }
            script_needs_review = sum(1 for q in s_qs_by_id.values() if q.get("needs_review"))
            for rev in record.get("question_review") or state.get("reviewed_questions") or []:
                if not isinstance(rev, dict):
                    continue
                sid = rev.get("student_question_id")
                final_ref = rev.get("reference_question_id")
                ai_match = matches_by_sid.get(sid)
                s_obj = s_qs_by_id.get(sid, {})
                q_grade = q_by_label.get(rev.get("student_label", ""), {})
                exact_ok = bool(
                    ai_match
                    and ai_match.get("exact_label_match")
                    and ai_match.get("confidence") == "high"
                    and ai_match.get("reference_id") == final_ref
                )
                if final_ref is not None or ai_match:
                    if exact_ok:
                        script_exact += 1
                    else:
                        script_remapped += 1
                ai_ref_label = r_qs_by_id.get(ai_match.get("reference_id"), {}).get("label") if ai_match else None
                crits = [c for c in q_grade.get("criteria", []) if isinstance(c, dict)]
                question_checks.append({
                    "student_label": rev.get("student_label") or s_obj.get("label") or "?",
                    "ai_suggested_label": ai_ref_label,
                    "final_reference_label": rev.get("reference_label"),
                    "exact_match": exact_ok,
                    "needs_review": bool(s_obj.get("needs_review")),
                    "awarded": q_grade.get("awarded"),
                    "maximum": q_grade.get("maximum"),
                    "criteria_count": len(crits),
                    "evidence_count": sum(1 for c in crits if str(c.get("evidence") or "").strip()),
                })
        else:
            for rev in record.get("question_review") or []:
                if not isinstance(rev, dict):
                    continue
                q_grade = q_by_label.get(rev.get("student_label", ""), {})
                crits = [c for c in q_grade.get("criteria", []) if isinstance(c, dict)]
                same = _normalized_question_label(rev.get("student_label", "")) == _normalized_question_label(rev.get("reference_label", ""))
                if rev.get("reference_question_id") is not None:
                    if same:
                        script_exact += 1
                    else:
                        script_remapped += 1
                question_checks.append({
                    "student_label": rev.get("student_label") or "?",
                    "ai_suggested_label": rev.get("reference_label") if same else None,
                    "final_reference_label": rev.get("reference_label"),
                    "exact_match": same,
                    "needs_review": False,
                    "awarded": q_grade.get("awarded"),
                    "maximum": q_grade.get("maximum"),
                    "criteria_count": len(crits),
                    "evidence_count": sum(1 for c in crits if str(c.get("evidence") or "").strip()),
                })

        script_comp = script_exact + script_remapped
        script_label_acc = round(100.0 * script_exact / script_comp, 1) if script_comp else None
        script_rubric_acc = round(100.0 * script_valid_q / len(q_rows), 1) if q_rows else None

        scheme_entry = scheme_acc.setdefault(scheme_name, {
            "scheme": scheme_name, "scripts": 0, "scores": [], "pcts": [],
            "exact": 0, "comp": 0, "valid_q": 0, "total_q": 0,
        })
        scheme_entry["scripts"] += 1
        scheme_entry["scores"].append(total_val)
        scheme_entry["pcts"].append(pct_val)
        scheme_entry["exact"] += script_exact
        scheme_entry["comp"] += script_comp
        scheme_entry["valid_q"] += script_valid_q
        scheme_entry["total_q"] += len(q_rows)

        audits.append({
            "id": record["id"],
            "student": record.get("student_name") or Path(record.get("student_filename", "Script")).stem,
            "knowledgeBase": scheme_name,
            "created_at": record.get("created_at"),
            "total": round(total_val, 2),
            "percentage": round(pct_val, 2),
            "model": summary.get("model") or os.getenv("GEMINI_GRADING_MODEL", "gemini-3.8-flash"),
            "questions_detected": len(state.get("student_questions", [])) if state else len(record.get("question_review") or q_rows),
            "questions_graded": len(q_rows),
            "exact_auto_matched": script_exact,
            "human_remapped": script_remapped,
            "needs_review_count": script_needs_review,
            "label_accuracy_pct": script_label_acc,
            "rubric_integrity_pct": script_rubric_acc,
            "warnings": state.get("warnings", []) if state else [],
            "question_checks": question_checks,
        })

    label_accuracy_pct = round(100.0 * agreed_mappings / comparable_mappings, 1) if comparable_mappings else None
    ocr_clarity_pct = round(100.0 * high_conf_labels / total_detected, 1) if total_detected else None
    rubric_integrity_pct = round(100.0 * valid_rubric_questions / total_questions_graded, 1) if total_questions_graded else None
    evidence_coverage_pct = round(100.0 * criteria_with_evidence / total_criteria, 1) if total_criteria else None
    pipeline_success_pct = round(100.0 * successful_runs / (successful_runs + failed_runs), 1) if (successful_runs + failed_runs) else None

    weighted_parts = [
        (0.35, label_accuracy_pct),
        (0.25, ocr_clarity_pct),
        (0.25, rubric_integrity_pct),
        (0.15, evidence_coverage_pct),
    ]
    active_parts = [(w, v) for w, v in weighted_parts if v is not None]
    overall_accuracy_pct = (
        round(sum(w * v for w, v in active_parts) / sum(w for w, _ in active_parts), 1)
        if active_parts else None
    )

    by_scheme = []
    for entry in sorted(scheme_acc.values(), key=lambda x: x["scripts"], reverse=True):
        by_scheme.append({
            "scheme": entry["scheme"],
            "scripts": entry["scripts"],
            "avg_score": round(sum(entry["scores"]) / len(entry["scores"]), 1),
            "avg_pct": round(sum(entry["pcts"]) / len(entry["pcts"]), 1),
            "label_accuracy_pct": round(100.0 * entry["exact"] / entry["comp"], 1) if entry["comp"] else None,
            "rubric_integrity_pct": round(100.0 * entry["valid_q"] / entry["total_q"], 1) if entry["total_q"] else None,
        })

    return {
        "overall_accuracy_pct": overall_accuracy_pct,
        "label_accuracy_pct": label_accuracy_pct,
        "ocr_clarity_pct": ocr_clarity_pct,
        "rubric_integrity_pct": rubric_integrity_pct,
        "evidence_coverage_pct": evidence_coverage_pct,
        "pipeline_success_pct": pipeline_success_pct,
        "counts": {
            "total_scripts_graded": len(evaluations),
            "total_prepared_papers": len(states),
            "prepared_with_questions": prepared_with_questions,
            "zero_warning_papers": zero_warning_papers,
            "total_detected_questions": total_detected,
            "high_confidence_labels": high_conf_labels,
            "comparable_mappings": comparable_mappings,
            "agreed_mappings": agreed_mappings,
            "remapped_count": remapped_count,
            "total_questions_graded": total_questions_graded,
            "valid_rubric_questions": valid_rubric_questions,
            "total_criteria": total_criteria,
            "criteria_with_evidence": criteria_with_evidence,
            "successful_runs": successful_runs,
            "failed_runs": failed_runs,
        },
        "averages": {
            "average_score": round(sum(scores) / len(scores), 1) if scores else 0.0,
            "average_percentage": round(sum(percentages) / len(percentages), 1) if percentages else 0.0,
            "highest_score": round(max(scores), 1) if scores else 0.0,
        },
        "score_bands": score_bands,
        "by_scheme": by_scheme,
        "audits": audits[:50],
        "scheduler": scheduler_stats(),
    }


from fastapi.staticfiles import StaticFiles

if (ROOT / "dist").is_dir():
    app.mount("/", StaticFiles(directory=ROOT / "dist", html=True), name="frontend")
