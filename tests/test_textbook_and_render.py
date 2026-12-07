import os
import time
import unittest
from contextlib import ExitStack
from types import SimpleNamespace
from unittest.mock import patch

import fitz
from fastapi.testclient import TestClient

import api
import cloud_store
import reports
import textbook
from tests.test_backend_persistence import _FakeCloudStore


def _make_digital_pdf(pages: list[str]) -> bytes:
    with fitz.open() as doc:
        for page_text in pages:
            page = doc.new_page(width=595, height=842)
            y = 60
            for line in page_text.splitlines():
                page.insert_text((50, y), line, fontsize=11)
                y += 16
        return doc.tobytes()


class TextbookAndRenderTests(unittest.TestCase):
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

    def test_digital_textbook_extraction_skips_gemini_and_retrieves_excerpts(self):
        part1 = _make_digital_pdf([
            "CHAPTER 1\n1.1 Byte Pair Encoding\n"
            + ("Byte Pair Encoding merges the most frequent adjacent character pairs iteratively into a subword vocabulary. " * 6),
            "1.2 Soundex Phonetic Hashing\n"
            + ("Minimum edit distance uses dynamic programming to align two strings with insertion deletion and substitution costs. " * 6),
        ])
        with patch.object(textbook, "_ocr_single_reference_page", side_effect=AssertionError("Should not OCR clean digital PDF")):
            chunks, stats = textbook.extract_textbook_document(
                part1, "nlp_ch1.pdf", part_id="p1", part_title="Chapter 1 - Tokenization", part_number=1
            )
        self.assertEqual(stats["pages"], 2)
        self.assertEqual(stats["digital_pages"], 2)
        self.assertEqual(stats["ocr_pages"], 0)
        self.assertEqual(stats["extraction_mode"], "digital")
        self.assertGreaterEqual(len(chunks), 2)

        excerpts = textbook.retrieve_textbook_excerpts(
            "Explain Byte Pair Encoding subword tokenization and frequent adjacent character pairs",
            chunks,
            max_chunks=2,
        )
        self.assertTrue(excerpts)
        self.assertEqual(excerpts[0]["part_title"], "Chapter 1 - Tokenization")
        self.assertEqual(excerpts[0]["page"], 1)

    def test_textbook_only_kb_parts_and_textbook_grounded_grading(self):
        tb_part1 = (
            "Chapter 1: Information Retrieval\n"
            + ("TF-IDF weights terms by term frequency multiplied by inverse document frequency across the corpus. " * 4)
        ).encode("utf-8")
        tb_part2 = _make_digital_pdf([
            "Chapter 2: Transformer Attention\n"
            + ("Scaled dot-product attention computes softmax of QK^T divided by square root of d_k multiplied by V. " * 5)
        ])

        create_res = self.client.post(
            "/api/knowledge-bases",
            data={"name": "NLP Textbook Library", "source_type": "textbook", "async_job": "1"},
            files=[("textbook_files", ("ch1_ir.txt", tb_part1, "text/plain"))],
        )
        self.assertEqual(create_res.status_code, 200, create_res.text)
        job_id = create_res.json()["job_id"]
        kb_id = create_res.json()["kb_id"]

        for _ in range(40):
            job = self.client.get(f"/api/kb-jobs/{job_id}").json()
            if job["status"] == "complete":
                break
            time.sleep(0.05)
        self.assertEqual(job["status"], "complete")
        self.assertEqual(job["kb"]["source_type"], "textbook")
        self.assertEqual(job["kb"]["parts_count"], 1)

        # Attach Part 2 asynchronously (digital PDF textbook chapter)
        add_res = self.client.post(
            f"/api/knowledge-bases/{kb_id}/parts",
            data={"async_job": "1", "part_titles": '["Chapter 2 - Attention"]'},
            files=[("files", ("ch2_attn.pdf", tb_part2, "application/pdf"))],
        )
        self.assertEqual(add_res.status_code, 200, add_res.text)
        add_job_id = add_res.json()["job_id"]
        for _ in range(40):
            add_job = self.client.get(f"/api/kb-jobs/{add_job_id}").json()
            if add_job["status"] == "complete":
                break
            time.sleep(0.05)
        self.assertEqual(add_job["status"], "complete")
        self.assertEqual(add_job["kb"]["parts_count"], 2)

        # Prepare student script against Textbook Library (NO scheme file uploaded!)
        student_ocr = (
            "PAGE 1\n"
            "[QUESTION LABEL: Q1] Scaled dot-product attention computes softmax(QK^T / sqrt(d_k)) V.\n"
            "[OUTERMOST LEFT-MARGIN QUESTION LABELS: Q1]"
        )
        with patch.object(api, "extract_pdf_text", return_value=student_ocr):
            prep_res = self.client.post(
                "/api/prepare-batch",
                data={"kb_id": kb_id},
                files=[("files", ("student_tb.pdf", b"%PDF-1.4 mock", "application/pdf"))],
            )
        self.assertEqual(prep_res.status_code, 200, prep_res.text)
        batch_id = prep_res.json()["batch_id"]

        for _ in range(40):
            bstate = self.client.get(f"/api/batches/{batch_id}").json()
            if bstate["status"] != "preparing":
                break
            time.sleep(0.05)
        self.assertEqual(bstate["status"], "complete")
        prep = bstate["items"][0]["prepared"]
        self.assertEqual(prep["source_type"], "textbook")
        self.assertEqual(prep["reference_questions"][0]["source_mode"], "textbook")
        self.assertIn("Transformer Attention", prep["reference_questions"][0]["answer_text"])

        captured_pairs = []

        def fake_grade_pairs(pairs):
            captured_pairs.extend(pairs)
            return {
                "questions": [{
                    "label": "Q1", "maximum": 10, "awarded": 9,
                    "reason": "Formula matches Chapter 2 - Attention p.1.",
                    "counted": True,
                    "criteria": [{"criterion": "Attention Formula", "maximum": 10, "awarded": 9, "evidence": "Cited QK^T/sqrt(d_k) [Chapter 2 - Attention · Page 1]"}],
                }],
                "total": 9, "maximum": 50, "percentage": 18, "counted_questions": ["Q1"], "model": "gemini-3.8-flash",
            }

        with patch.object(api, "grade_pairs", side_effect=fake_grade_pairs):
            ev = self.client.post("/api/evaluate-batch", json={
                "items": [{
                    "prepared_id": prep["prepared_id"],
                    "mappings": [{"student_id": prep["student_questions"][0]["id"], "reference_id": prep["reference_questions"][0]["id"]}],
                }],
            })
        self.assertEqual(ev.status_code, 200, ev.text)
        for _ in range(40):
            bstate = self.client.get(f"/api/batches/{batch_id}").json()
            if bstate["status"] != "grading":
                break
            time.sleep(0.05)
        self.assertEqual(bstate["status"], "complete")
        self.assertEqual(len(captured_pairs), 1)
        self.assertTrue(captured_pairs[0].get("textbook_excerpts"))
        self.assertEqual(captured_pairs[0]["textbook_excerpts"][0]["part_title"], "Chapter 2 - Attention")

        # Delete Part 2 and verify KB still keeps Part 1 cleanly
        part2_id = add_job["kb"]["parts"][1]["id"]
        del_res = self.client.delete(f"/api/knowledge-bases/{kb_id}/parts/{part2_id}")
        self.assertEqual(del_res.status_code, 200, del_res.text)
        self.assertEqual(del_res.json()["parts_count"], 1)


class RenderResilienceTests(unittest.TestCase):
    def test_cloud_store_retries_transient_503_on_idempotent_get(self):
        attempts = 0

        class FakeSession:
            def request(self, method, url, **kwargs):
                nonlocal attempts
                attempts += 1
                if attempts == 1:
                    return SimpleNamespace(status_code=503, text="Service Unavailable", content=b"Service Unavailable")
                return SimpleNamespace(status_code=200, text='[{"id":"ok"}]', content=b'[{"id":"ok"}]', json=lambda: [{"id": "ok"}])

        with patch.object(cloud_store, "require_configured"), \
             patch.object(cloud_store, "SUPABASE_URL", "https://example.supabase.co"), \
             patch.object(cloud_store, "SUPABASE_KEY", "test-secret"), \
             patch.object(cloud_store, "_session", return_value=FakeSession()), \
             patch("cloud_store.time.sleep"):
            rows = cloud_store.select("gradecraft_knowledge_bases", {"limit": "1"})
        self.assertEqual(rows, [{"id": "ok"}])
        self.assertEqual(attempts, 2)

    def test_reports_build_cleanly_without_windows_font(self):
        record = {
            "id": "12345678-1234-1234-1234-123456789012",
            "student": "Student → α/β",
            "knowledgeBase": "NLP Scheme • Part 1",
            "created_at": "2026-12-07T16:30:00Z",
            "summary": {
                "total": 42, "percentage": 84,
                "questions": [{"label": "Q1", "awarded": 9, "maximum": 10, "counted": True, "reason": "x ≥ 0 ⇒ valid ∑ steps ✓"}],
            },
            "question_review": [{"student_label": "Q1", "reference_question_id": "R1"}],
        }
        with patch.object(reports, "_register_unicode_font", return_value=None):
            pdf_bytes = reports.create_report_bytes(record)
        self.assertTrue(pdf_bytes.startswith(b"%PDF"))


if __name__ == "__main__":
    unittest.main()
