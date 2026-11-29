"""Import ignored local GradeCraft records and files into Supabase.

This is an explicit, repeatable migration command. It never removes local files.
Run with --dry-run first, then --apply to upload files and insert missing records.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import os
import re
import uuid
from pathlib import Path

import cloud_store

ROOT = Path(__file__).resolve().parent
ARCHIVE_DIRS = ("knowledge_bases", "student_submissions", "prepared_evaluations", "results")


def _files(directory: str) -> list[Path]:
    base = ROOT / directory
    if not base.exists():
        return []
    found, seen_dirs, seen_files = [], set(), set()
    for current, dirs, names in os.walk(base, followlinks=True):
        real_dir = os.path.normcase(os.path.realpath(current))
        if real_dir in seen_dirs:
            dirs[:] = []
            continue
        seen_dirs.add(real_dir)
        for name in names:
            path = Path(current) / name
            real_file = os.path.normcase(os.path.realpath(path))
            if real_file not in seen_files:
                seen_files.add(real_file)
                found.append(path)
    return found


def _json_records(directory: str) -> list[tuple[Path, dict]]:
    records = []
    for path in _files(directory):
        if path.suffix.casefold() != ".json":
            continue
        try:
            value = json.loads(path.read_text(encoding="utf-8-sig"))
        except (OSError, UnicodeError, json.JSONDecodeError):
            continue
        if isinstance(value, dict):
            records.append((path, value))
    return records


def _stable_uuid(value: str, namespace: str) -> str:
    try:
        return str(uuid.UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        return str(uuid.uuid5(uuid.NAMESPACE_URL, f"gradecraft:{namespace}:{value}"))


def _key(value) -> str:
    return str(value or "").strip().casefold()


def _safe_name(value: str) -> str:
    name = str(value or "upload").replace("\\", "/").split("/")[-1].strip()
    return re.sub(r"[^A-Za-z0-9._ -]", "_", name)[:150] or "upload"


def _path_index(directories=ARCHIVE_DIRS) -> dict[str, list[Path]]:
    index: dict[str, list[Path]] = {}
    for directory in directories:
        for path in _files(directory):
            index.setdefault(path.name.casefold(), []).append(path)
    return index


def _resolve_local_path(value, index: dict[str, list[Path]]) -> Path | None:
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    candidates = [Path(raw)]
    if not Path(raw).is_absolute():
        candidates.append(ROOT / raw)
    for candidate in candidates:
        try:
            if candidate.is_file():
                return candidate
        except OSError:
            pass
    basename = raw.replace("\\", "/").rsplit("/", 1)[-1].casefold()
    matches = index.get(basename, [])
    return matches[0] if len(matches) == 1 else None


def _read_text(path: Path | None) -> str:
    if not path:
        return ""
    try:
        return path.read_text(encoding="utf-8-sig")
    except (OSError, UnicodeError):
        return ""


def _mime(path: Path) -> str:
    if path.suffix.casefold() == ".txt":
        return "text/plain; charset=utf-8"
    return mimetypes.guess_type(path.name)[0] or "application/octet-stream"


def _file_hash(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _timestamp(value) -> str | None:
    if value is None:
        return None
    return str(value)


class LegacyImporter:
    def __init__(self, apply: bool):
        self.apply = apply
        self.path_index = _path_index()
        self.local_kb_records = _json_records("knowledge_bases")
        self.prepared_records = _json_records("prepared_evaluations")
        self.result_records = _json_records("results")
        self.remote_kbs = cloud_store.select("gradecraft_knowledge_bases", {
            "select": "id,name,storage_path,file_hash", "limit": "1000",
        })
        self.remote_results = cloud_store.select("gradecraft_evaluations", {
            "select": "id", "limit": "1000",
        })
        self.remote_prepared = cloud_store.select("gradecraft_prepared_evaluations", {
            "select": "id", "limit": "1000",
        })
        self.remote_kb_by_id = {str(row["id"]).casefold(): row for row in self.remote_kbs}
        self.remote_kb_by_hash = {
            row["file_hash"]: row for row in self.remote_kbs if row.get("file_hash")
        }
        self.result_ids = {str(row["id"]).casefold() for row in self.remote_results}
        self.prepared_ids = {str(row["id"]).casefold() for row in self.remote_prepared}
        self.legacy_kb_by_id: dict[str, str] = {}
        self.uploaded_objects: dict[str, str] = {}
        self.counts = {
            "knowledge_bases_added": 0, "knowledge_bases_reused": 0,
            "prepared_added": 0, "prepared_skipped": 0,
            "evaluations_added": 0, "evaluations_skipped": 0,
            "objects_uploaded": 0, "objects_reused": 0,
            "records_unresolved": 0,
        }
        self.references_by_kb: dict[str, list[dict]] = {}
        for _, state in self.prepared_records:
            legacy_id = self._legacy_id(state.get("knowledgeBaseId"))
            if legacy_id:
                self.references_by_kb.setdefault(legacy_id, []).extend(
                    q for q in state.get("reference_questions", []) if isinstance(q, dict)
                )
        self.legacy_meta_by_id = {}
        for path, metadata in self.local_kb_records:
            legacy_id = self._legacy_id(path.stem)
            if legacy_id:
                self.legacy_meta_by_id[legacy_id] = (path, metadata)

    @staticmethod
    def _legacy_id(value) -> str:
        if not value:
            return ""
        try:
            return str(uuid.UUID(str(value))).casefold()
        except (ValueError, TypeError, AttributeError):
            return str(value).strip().casefold()

    def _upload(self, path: Path | None) -> str | None:
        if not path or not self.apply:
            return None
        digest = _file_hash(path)
        if digest in self.uploaded_objects:
            self.counts["objects_reused"] += 1
            return self.uploaded_objects[digest]
        storage_path = f"legacy/objects/{digest}{path.suffix.casefold()}"
        cloud_store.upload_file(storage_path, path, _mime(path))
        self.uploaded_objects[digest] = storage_path
        self.counts["objects_uploaded"] += 1
        return storage_path

    def _insert_kb(self, *, legacy_id: str, name: str, content: str,
                   page_count: int, source: Path | None, archived: bool) -> str:
        key = self._legacy_id(legacy_id)
        stable_id = _stable_uuid(key or name, "legacy-kb")
        existing = self.remote_kb_by_id.get(stable_id.casefold())
        if existing:
            self.counts["knowledge_bases_reused"] += 1
            if key:
                self.legacy_kb_by_id[key] = existing["id"]
            return existing["id"]

        file_hash = _file_hash(source) if source else None
        if file_hash and file_hash in self.remote_kb_by_hash:
            existing = self.remote_kb_by_hash[file_hash]
            self.counts["knowledge_bases_reused"] += 1
            if key:
                self.legacy_kb_by_id[key] = existing["id"]
            return existing["id"]

        source_path = self._upload(source)
        visible_name = ("[Archived] " if archived else "") + (name.strip() or f"scheme {stable_id[:8]}")
        row = {
            "id": stable_id, "name": visible_name,
            "original_filename": source.name if source else None,
            "storage_path": source_path, "content_text": content or "Legacy reference text was not available.",
            "page_count": max(0, int(page_count or 0)), "file_hash": file_hash,
        }
        if self.apply:
            cloud_store.insert("gradecraft_knowledge_bases", row, upsert=True)
            self.remote_kb_by_id[stable_id.casefold()] = row
            if file_hash:
                self.remote_kb_by_hash[file_hash] = row
            self.counts["knowledge_bases_added"] += 1
        if key:
            self.legacy_kb_by_id[key] = stable_id
        return stable_id

    def _ensure_kb(self, legacy_id, name) -> str:
        key = self._legacy_id(legacy_id)
        if key in self.legacy_kb_by_id:
            return self.legacy_kb_by_id[key]
        remote_id = _stable_uuid(key or name, "legacy-kb")
        if remote_id.casefold() in self.remote_kb_by_id:
            row = self.remote_kb_by_id[remote_id.casefold()]
            self.legacy_kb_by_id[key] = row["id"] if key else row["id"]
            self.counts["knowledge_bases_reused"] += 1
            return row["id"]

        metadata = self.legacy_meta_by_id.get(key)
        if metadata:
            meta_path, meta = metadata
            content_path = meta_path.with_suffix(".txt")
            source_path = meta_path.with_suffix(".pdf")
            content = _read_text(content_path if content_path.is_file() else None)
            source = source_path if source_path.is_file() else None
            if not content and not source:
                content = self._reference_text(self.references_by_kb.get(key, []))
            if content or source:
                return self._insert_kb(
                    legacy_id=key, name=str(meta.get("name") or name or "Legacy scheme"),
                    content=content, page_count=int(meta.get("pages") or 0),
                    source=source, archived=False,
                )

        references = self.references_by_kb.get(key, [])
        content = self._reference_text(references)
        ref_pages = {str(p) for q in references for p in q.get("pages", [])}
        return self._insert_kb(
            legacy_id=key, name=str(name or "Legacy marking scheme"), content=content,
            page_count=len(ref_pages), source=None, archived=True,
        )

    @staticmethod
    def _reference_text(questions: list[dict]) -> str:
        blocks, seen = [], set()
        for question in questions:
            label = str(question.get("label") or "").strip()
            text = str(question.get("question_text") or "").strip()
            answer = str(question.get("answer_text") or "").strip()
            block = "\n".join(part for part in (label, text, answer) if part)
            digest = hashlib.sha256(block.encode("utf-8")).hexdigest()
            if block and digest not in seen:
                seen.add(digest)
                blocks.append(block)
        return "\n\n".join(blocks)

    def import_local_knowledge_bases(self) -> None:
        for path, metadata in self.local_kb_records:
            legacy_id = self._legacy_id(path.stem)
            if legacy_id in self.legacy_kb_by_id:
                continue
            content_path = path.with_suffix(".txt")
            source_path = path.with_suffix(".pdf")
            content = _read_text(content_path if content_path.is_file() else None)
            source = source_path if source_path.is_file() else None
            if not content and not source:
                continue
            self._insert_kb(
                legacy_id=legacy_id, name=str(metadata.get("name") or "Legacy scheme"),
                content=content, page_count=int(metadata.get("pages") or 0),
                source=source, archived=False,
            )

    def import_prepared(self) -> None:
        for path, original in self.prepared_records:
            prepared_id = self._stable_record_id(original.get("prepared_id"))
            if not prepared_id:
                self.counts["records_unresolved"] += 1
                continue
            if prepared_id.casefold() in self.prepared_ids:
                self.counts["prepared_skipped"] += 1
                continue
            source = _resolve_local_path(original.get("student_pdf_path"), self.path_index)
            if not source:
                self.counts["records_unresolved"] += 1
                continue
            kb_id = self._ensure_kb(original.get("knowledgeBaseId"), original.get("knowledgeBase"))
            student_path = self._upload(source)
            ocr_source = _resolve_local_path(original.get("ocr_text_path"), self.path_index)
            ocr_path = self._upload(ocr_source)
            state = dict(original)
            state.pop("student_pdf_path", None)
            state.pop("ocr_text_path", None)
            state["prepared_id"] = prepared_id
            state["knowledgeBaseId"] = kb_id
            state["student_storage_path"] = student_path
            state["ocr_storage_path"] = ocr_path
            state["student_filename"] = str(state.get("student_filename") or source.name)
            state["student"] = str(state.get("student") or Path(state["student_filename"]).stem)
            status = str(state.get("status") or "recognition_failed")
            if status == "grading":
                status = "grading_failed"
                state["error"] = "A local grading job was interrupted before it was stored in Supabase. Review and retry it."
            elif status in {"uploaded", "ocr_complete", "queued", "ocr_processing", "recognizing"}:
                has_questions = bool(state.get("student_questions") and state.get("reference_questions"))
                status = "awaiting_review" if has_questions else "recognition_failed"
                if not has_questions:
                    state["error"] = "The legacy record did not contain a complete question review. Upload the paper again to continue."
            state["status"] = status
            batch_id = state.get("batch_id")
            try:
                batch_id = str(uuid.UUID(str(batch_id))) if batch_id else None
            except (ValueError, TypeError, AttributeError):
                batch_id = None
            state["batch_id"] = batch_id
            row = {
                "id": prepared_id, "batch_id": batch_id, "status": status,
                "state_json": state, "student_storage_path": student_path,
                "ocr_storage_path": ocr_path,
            }
            if state.get("created_at"):
                row["created_at"] = _timestamp(state["created_at"])
            if state.get("updated_at"):
                row["updated_at"] = _timestamp(state["updated_at"])
            if self.apply:
                cloud_store.insert("gradecraft_prepared_evaluations", row, upsert=True)
                self.prepared_ids.add(prepared_id.casefold())
            self.counts["prepared_added"] += 1

    def import_results(self) -> None:
        for path, original in self.result_records:
            result_id = self._stable_record_id(original.get("id"))
            if not result_id:
                self.counts["records_unresolved"] += 1
                continue
            if result_id.casefold() in self.result_ids:
                self.counts["evaluations_skipped"] += 1
                continue
            kb_id = self._ensure_kb(original.get("knowledgeBaseId"), original.get("knowledgeBase"))
            student = _resolve_local_path(original.get("student_pdf_path"), self.path_index)
            report_pdf = _resolve_local_path(original.get("report_path"), self.path_index)
            ocr_source = _resolve_local_path(original.get("ocr_text_path"), self.path_index)
            student_path = self._upload(student)
            report_path = self._upload(report_pdf)
            ocr_path = self._upload(ocr_source)
            summary = original.get("summary") if isinstance(original.get("summary"), dict) else {}
            if ocr_path:
                summary = {**summary, "legacy_ocr_storage_path": ocr_path}
            row = {
                "id": result_id, "knowledge_base_id": kb_id,
                "knowledge_base_name": str(original.get("knowledgeBase") or "Legacy marking scheme"),
                "student_name": str(original.get("student") or "Unknown student"),
                "student_filename": str(original.get("student_filename") or (student.name if student else "legacy-submission.pdf")),
                "student_storage_path": student_path,
                "question_review": original.get("question_review") if isinstance(original.get("question_review"), list) else [],
                "report_text": str(original.get("report") or "Legacy evaluation report."),
                "summary": summary,
                "pdf_storage_path": report_path,
                "batch_id": None,
            }
            if original.get("created_at"):
                row["created_at"] = _timestamp(original["created_at"])
            if not student_path:
                self.counts["records_unresolved"] += 1
                continue
            if self.apply:
                cloud_store.insert("gradecraft_evaluations", row, upsert=True)
                self.result_ids.add(result_id.casefold())
            self.counts["evaluations_added"] += 1

    @staticmethod
    def _stable_record_id(value) -> str | None:
        try:
            return str(uuid.UUID(str(value)))
        except (ValueError, TypeError, AttributeError):
            return None

    def summary(self) -> dict:
        payload_bytes = sum(path.stat().st_size for directory in ARCHIVE_DIRS for path in _files(directory))
        return {
            "mode": "apply" if self.apply else "dry-run",
            "legacy_files_scanned": sum(len(_files(directory)) for directory in ARCHIVE_DIRS),
            "legacy_knowledge_base_records": len(self.local_kb_records),
            "legacy_prepared_records": len(self.prepared_records),
            "legacy_evaluation_records": len(self.result_records),
            "legacy_file_bytes": payload_bytes,
            "existing_supabase_knowledge_bases": len(self.remote_kbs),
            "existing_supabase_evaluations": len(self.remote_results),
            "prepared_candidates_to_add": sum(
                1 for _, row in self.prepared_records
                if self._stable_record_id(row.get("prepared_id"))
                and self._stable_record_id(row.get("prepared_id")).casefold() not in self.prepared_ids
            ),
            "evaluation_candidates_to_add": sum(
                1 for _, row in self.result_records
                if self._stable_record_id(row.get("id"))
                and self._stable_record_id(row.get("id")).casefold() not in self.result_ids
            ),
            **self.counts,
        }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true", help="Inspect local and cloud record counts without uploading.")
    mode.add_argument("--apply", action="store_true", help="Upload local records/files into Supabase. Local copies remain untouched.")
    args = parser.parse_args()
    if not cloud_store.configured():
        raise SystemExit("Supabase is required. Configure SUPABASE_URL and SUPABASE_SECRET_KEY in .env.")
    importer = LegacyImporter(apply=args.apply)
    if args.apply:
        importer.import_local_knowledge_bases()
        importer.import_prepared()
        importer.import_results()
    print(json.dumps(importer.summary(), indent=2))


if __name__ == "__main__":
    main()
