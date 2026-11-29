import os
import threading
import time
import unittest
from contextlib import ExitStack
from unittest.mock import patch

from fastapi.testclient import TestClient

import api
import cloud_store


class _FakeCloudStore:
    """Thread-safe in-memory Supabase Postgres + Storage substitute for API tests."""

    def __init__(self):
        self.lock = threading.Lock()
        self.tables = {
            "gradecraft_knowledge_bases": [],
            "gradecraft_prepared_evaluations": [],
            "gradecraft_evaluations": [],
            "gradecraft_ai_cache": [],
        }
        self.storage = {}

    def configured(self):
        return True

    def ping(self):
        return True

    def upload(self, path, body, content_type):
        with self.lock:
            self.storage[path] = body

    def download(self, path):
        with self.lock:
            if path not in self.storage:
                raise cloud_store.CloudStoreError("missing object: " + path)
            return self.storage[path]

    def delete(self, path):
        with self.lock:
            self.storage.pop(path, None)

    def _matches(self, row, params):
        for k, v in (params or {}).items():
            if k in {"select", "order", "limit"}:
                continue
            if isinstance(v, str) and v.startswith("eq."):
                if str(row.get(k)) != v[3:]:
                    return False
            elif isinstance(v, str) and v.startswith("in.(") and v.endswith(")"):
                allowed = set(v[4:-1].split(","))
                if str(row.get(k)) not in allowed:
                    return False
        return True

    def select(self, table, params):
        with self.lock:
            rows = [dict(r) for r in self.tables[table] if self._matches(r, params)]
        order = (params or {}).get("order")
        if order:
            field, _, direction = order.partition(".")
            rows.sort(key=lambda r: str(r.get(field, "")), reverse=(direction == "desc"))
        limit = (params or {}).get("limit")
        if limit:
            rows = rows[:int(limit)]
        return rows

    def insert(self, table, value, *, upsert=False, params=None):
        with self.lock:
            key_field = "cache_key" if table == "gradecraft_ai_cache" else "id"
            rows = self.tables[table]
            if upsert and value.get(key_field) is not None:
                for i, existing in enumerate(rows):
                    if existing.get(key_field) == value.get(key_field):
                        rows[i] = dict(value)
                        return [dict(value)]
            rows.append(dict(value))
            return [dict(value)]

    def update(self, table, params, value, *, returning=True):
        with self.lock:
            updated = []
            for i, row in enumerate(self.tables[table]):
                if self._matches(row, params):
                    new_row = {**row, **value}
                    self.tables[table][i] = new_row
                    updated.append(dict(new_row))
            return updated if returning else []


class BackendBatchAndPersistenceTests(unittest.TestCase):
    def setUp(self):
        self.store = _FakeCloudStore()
        self.stack = ExitStack()
        self.stack.enter_context(patch.dict(os.environ, {
            "GEMINI_API_KEY": "test-key",
            "SUPABASE_URL": "https://example.supabase.co",
            "SUPABASE_SECRET_KEY": "test-secret",
        }))
        self.stack.enter_context(patch.object(cloud_store, "configured", self.store.configured))
        self.stack.enter_context(patch.object(cloud_store, "ping", self.store.ping))
        self.stack.enter_context(patch.object(cloud_store, "upload", self.store.upload))
        self.stack.enter_context(patch.object(cloud_store, "download", self.store.download))
        self.stack.enter_context(patch.object(cloud_store, "delete", self.store.delete))
        self.stack.enter_context(patch.object(cloud_store, "select", self.store.select))
        self.stack.enter_context(patch.object(cloud_store, "insert", self.store.insert))
        self.stack.enter_context(patch.object(cloud_store, "update", self.store.update))
        self.stack.enter_context(patch.object(api, "logger"))
        self.client = TestClient(api.app)
        session_response = self.client.post("/api/session")
        self.assertEqual(session_response.status_code, 200, session_response.text)
        self.client.headers.update({"Authorization": f"Bearer {session_response.json()['session_token']}"})
        self.addCleanup(self.stack.close)

    def _create_kb(self):
        res = self.client.post(
            "/api/knowledge-bases",
            data={"name": "Test Scheme"},
            files={"file": ("scheme.txt", b"Q1: Topic 1\nAnswer 1\nQ2: Topic 2\nAnswer 2", "text/plain")},
        )
        self.assertEqual(res.status_code, 200, res.text)
        return res.json()["id"]

    def test_anonymous_workspaces_are_isolated(self):
        kb_id = self._create_kb()
        original_session = self.client.headers["Authorization"]
        self.client.headers.pop("Authorization")
        self.assertEqual(self.client.get("/api/knowledge-bases").status_code, 401)

        second_session = self.client.post("/api/session").json()["session_token"]
        self.client.headers.update({"Authorization": f"Bearer {second_session}"})
        self.assertEqual(self.client.get("/api/knowledge-bases").json(), [])
        self.assertEqual(self.client.get("/api/prepared").json(), [])
        self.assertEqual(self.client.get("/api/results").json(), [])
        self.assertEqual(self.client.get(f"/api/results/{kb_id}/pdf").status_code, 404)
        self.client.headers.update({"Authorization": original_session})
        self.assertEqual(len(self.client.get("/api/knowledge-bases").json()), 1)

    def test_single_prepare_review_evaluate_and_pdf(self):
        kb_id = self._create_kb()
        alignment = {
            "student_questions": [{"id": "S1", "label": "Q1", "question_text": "",
                                   "answer_text": "Student answer", "subparts": [], "pages": ["1"]}],
            "reference_questions": [{"id": "R1", "label": "Q1", "question_text": "Topic 1",
                                     "answer_text": "Reference answer", "subparts": [], "pages": ["1"]}],
            "matches": [{"student_id": "S1", "reference_id": "R1", "confidence": "high", "exact_label_match": True}],
            "unmatched_student_ids": [], "unmatched_reference_ids": [], "warnings": [],
        }
        with patch.object(api, "extract_pdf_text", return_value="PAGE 1\n[QUESTION LABEL: Q1] Student answer") as mock_ocr, \
             patch.object(api, "identify_question_alignment", return_value=alignment):
            prep = self.client.post(
                "/api/prepare",
                data={"kb_id": kb_id},
                files={"file": ("student1.pdf", b"%PDF-1.4 mock", "application/pdf")},
            )
        self.assertEqual(prep.status_code, 200, prep.text)
        mock_ocr.assert_called_once()
        self.assertEqual(mock_ocr.call_args.kwargs.get("kb_text"), "Q1: Topic 1\nAnswer 1\nQ2: Topic 2\nAnswer 2")
        prepared_id = prep.json()["prepared_id"]

        saved = self.client.post(
            f"/api/prepared/{prepared_id}/review",
            json={"mappings": [{"student_id": "S1", "reference_id": "R1"}]},
        )
        self.assertEqual(saved.status_code, 200)

        fake_summary = {
            "questions": [{"label": "Q1", "maximum": 10, "awarded": 9, "reason": "Good", "counted": True}],
            "total": 9, "maximum": 50, "percentage": 18, "counted_questions": ["Q1"],
        }
        with patch.object(api, "grade_pairs", return_value=fake_summary):
            ev = self.client.post("/api/evaluate", json={
                "prepared_id": prepared_id,
                "mappings": [{"student_id": "S1", "reference_id": "R1"}],
            })
        self.assertEqual(ev.status_code, 200, ev.text)
        result = ev.json()
        self.assertEqual(result["summary"]["total"], 9)
        pdf = self.client.get(result["pdf_url"])
        self.assertEqual(pdf.status_code, 200)
        self.assertTrue(pdf.content.startswith(b"%PDF"))

    def test_parallel_batch_of_ten_scripts(self):
        kb_id = self._create_kb()
        alignment = {
            "student_questions": [{"id": "S1", "label": "Q1", "question_text": "",
                                   "answer_text": "Student answer", "subparts": [], "pages": ["1"]}],
            "reference_questions": [{"id": "R1", "label": "Q1", "question_text": "Topic 1",
                                     "answer_text": "Reference answer", "subparts": [], "pages": ["1"]}],
            "matches": [{"student_id": "S1", "reference_id": "R1", "confidence": "high", "exact_label_match": True}],
            "unmatched_student_ids": [], "unmatched_reference_ids": [], "warnings": [],
        }

        active_ocr = 0
        peak_ocr = 0
        active_grade = 0
        peak_grade = 0
        lock = threading.Lock()

        def fake_ocr(data, purpose, kb_text=None):
            nonlocal active_ocr, peak_ocr
            with lock:
                active_ocr += 1
                peak_ocr = max(peak_ocr, active_ocr)
            time.sleep(0.05)
            with lock:
                active_ocr -= 1
            return "PAGE 1\n[QUESTION LABEL: Q1] Answer"

        def fake_grade(pairs):
            nonlocal active_grade, peak_grade
            with lock:
                active_grade += 1
                peak_grade = max(peak_grade, active_grade)
            time.sleep(0.05)
            with lock:
                active_grade -= 1
            return {
                "questions": [{"label": "Q1", "maximum": 10, "awarded": 8, "reason": "Good", "counted": True}],
                "total": 8, "maximum": 50, "percentage": 16, "counted_questions": ["Q1"],
            }

        files = [("files", (f"student_{i}.pdf", f"%PDF-1.4 {i}".encode(), "application/pdf")) for i in range(10)]
        with patch.object(api, "extract_pdf_text", side_effect=fake_ocr), \
             patch.object(api, "identify_question_alignment", return_value=alignment):
            batch_start = self.client.post("/api/prepare-batch", data={"kb_id": kb_id}, files=files)
            self.assertEqual(batch_start.status_code, 200, batch_start.text)
            batch_id = batch_start.json()["batch_id"]

            for _ in range(60):
                status = self.client.get(f"/api/batches/{batch_id}").json()
                if status["status"] != "preparing":
                    break
                time.sleep(0.05)

        self.assertEqual(status["status"], "complete")
        self.assertEqual(len(status["items"]), 10)
        self.assertGreater(peak_ocr, 1, "Expected batch OCR to run scripts concurrently")

        eval_items = [
            {"prepared_id": item["prepared_id"], "mappings": [{"student_id": "S1", "reference_id": "R1"}]}
            for item in status["items"]
        ]
        with patch.object(api, "grade_pairs", side_effect=fake_grade):
            eval_start = self.client.post("/api/evaluate-batch", json={"items": eval_items})
            self.assertEqual(eval_start.status_code, 200, eval_start.text)

            for _ in range(60):
                batch_state = self.client.get(f"/api/batches/{batch_id}").json()
                if batch_state["status"] != "grading":
                    break
                time.sleep(0.05)

        self.assertEqual(batch_state["status"], "complete")
        self.assertGreater(peak_grade, 1, "Expected batch grading to run scripts concurrently")
        results = self.client.get(f"/api/batches/{batch_id}/results").json()
        self.assertEqual(len(results), 10)
        self.assertTrue(all(r["summary"]["total"] == 8 for r in results))

    def test_accuracy_endpoint_reports_label_rubric_and_audit_metrics(self):
        empty_acc = self.client.get("/api/accuracy")
        self.assertEqual(empty_acc.status_code, 200)
        self.assertIsNone(empty_acc.json()["overall_accuracy_pct"])

        kb_id = self._create_kb()
        alignment = {
            "student_questions": [
                {"id": "S1", "label": "Q1", "question_text": "", "answer_text": "Ans 1", "subparts": [], "pages": ["1"], "needs_review": False},
                {"id": "S2", "label": "Q7", "question_text": "", "answer_text": "Ans 2", "subparts": [], "pages": ["2"], "needs_review": True},
            ],
            "reference_questions": [
                {"id": "R1", "label": "Q1", "question_text": "Topic 1", "answer_text": "Ref 1", "subparts": [], "pages": ["1"]},
                {"id": "R2", "label": "Q2", "question_text": "Topic 2", "answer_text": "Ref 2", "subparts": [], "pages": ["1"]},
            ],
            "matches": [
                {"student_id": "S1", "reference_id": "R1", "confidence": "high", "exact_label_match": True},
            ],
            "unmatched_student_ids": ["S2"], "unmatched_reference_ids": ["R2"], "warnings": ["Page 2: verify label"],
        }
        with patch.object(api, "extract_pdf_text", return_value="PAGE 1\n[QUESTION LABEL: Q1] Ans 1"), \
             patch.object(api, "identify_question_alignment", return_value=alignment):
            prep = self.client.post(
                "/api/prepare",
                data={"kb_id": kb_id},
                files={"file": ("audit_student.pdf", b"%PDF-1.4 mock", "application/pdf")},
            )
        self.assertEqual(prep.status_code, 200, prep.text)
        prepared_id = prep.json()["prepared_id"]

        fake_summary = {
            "questions": [
                {
                    "label": "Q1", "maximum": 10, "awarded": 8, "reason": "Strong answer", "counted": True,
                    "criteria": [{"criterion": "Core", "maximum": 10, "awarded": 8, "evidence": "Cited exact theorem"}],
                },
                {
                    "label": "Q7", "maximum": 10, "awarded": 6, "reason": "Partial answer", "counted": True,
                    "criteria": [{"criterion": "Core", "maximum": 10, "awarded": 6, "evidence": "Skipped derivation"}],
                },
            ],
            "total": 14, "maximum": 50, "percentage": 28, "counted_questions": ["Q1", "Q7"], "model": "gemini-3.8-flash",
        }
        with patch.object(api, "grade_pairs", return_value=fake_summary):
            ev = self.client.post("/api/evaluate", json={
                "prepared_id": prepared_id,
                "mappings": [
                    {"student_id": "S1", "reference_id": "R1"},
                    {"student_id": "S2", "reference_id": "R2"},
                ],
            })
        self.assertEqual(ev.status_code, 200, ev.text)

        acc_res = self.client.get("/api/accuracy")
        self.assertEqual(acc_res.status_code, 200, acc_res.text)
        acc = acc_res.json()
        self.assertEqual(acc["label_accuracy_pct"], 50.0)
        self.assertEqual(acc["ocr_clarity_pct"], 50.0)
        self.assertEqual(acc["rubric_integrity_pct"], 100.0)
        self.assertEqual(acc["evidence_coverage_pct"], 100.0)
        self.assertEqual(acc["counts"]["agreed_mappings"], 1)
        self.assertEqual(acc["counts"]["remapped_count"], 1)
        self.assertEqual(len(acc["audits"]), 1)
        self.assertEqual(len(acc["audits"][0]["question_checks"]), 2)


if __name__ == "__main__":
    unittest.main()
