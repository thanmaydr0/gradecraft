import io
import json
import os
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest.mock import patch

from PIL import Image, ImageDraw

import ai_service
import ocr
from recognition import tagged_student_questions


class _Fake429Error(Exception):
    def __init__(self, msg="429 RESOURCE_EXHAUSTED. Please retry in 2.5s."):
        super().__init__(msg)
        self.code = 429


class _Fake404Error(Exception):
    def __init__(self, msg="404 NOT_FOUND"):
        super().__init__(msg)
        self.code = 404


class SchedulerAndOcrTests(unittest.TestCase):
    def setUp(self):
        with ai_service._state_lock:
            ai_service._clients.clear()
            ai_service._buckets.clear()
            ai_service._disabled_models.clear()
            ai_service._disabled_keys.clear()
            ai_service._cached_keys_sig = ""

    def test_single_flight_coalesces_concurrent_work(self):
        calls = 0
        lock = threading.Lock()

        def expensive():
            nonlocal calls
            time.sleep(0.05)
            with lock:
                calls += 1
            return {"ok": True, "calls": calls}

        with ThreadPoolExecutor(max_workers=10) as pool:
            results = list(pool.map(lambda _: ai_service.single_flight("same-key", expensive), range(10)))

        self.assertEqual(calls, 1)
        self.assertTrue(all(r["ok"] for r in results))

    def test_rate_limit_fallback_and_404_eviction(self):
        seen_models = []

        class FakeModels:
            def generate_content(self, model, contents, config=None):
                seen_models.append(model)
                if model == "gemini-3.8-flash":
                    raise _Fake429Error("429 RESOURCE_EXHAUSTED. Please retry in 5s.")
                if model == "gemini-3.7-flash":
                    raise _Fake404Error("404 NOT_FOUND")
                return SimpleNamespace(text='{"ok": true}')

        fake_client = SimpleNamespace(models=FakeModels())
        with patch.dict(os.environ, {
            "GEMINI_API_KEY": "key-alpha",
            "GEMINI_API_KEYS": "",
            "GEMINI_RATE_LIMIT_FALLBACK": "1",
            "GEMINI_FALLBACK_MODELS": "gemini-3.7-flash,gemini-3.6-flash",
        }):
            with patch.object(ai_service, "_client_for_key", return_value=fake_client):
                resp = ai_service.generate("gemini-3.8-flash", "hello")

        self.assertEqual(resp.text, '{"ok": true}')
        self.assertEqual(seen_models, ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash"])
        stats = ai_service.scheduler_stats()
        self.assertIn("gemini-3.7-flash", stats["disabled_models"])

    def test_multi_key_rotation_around_429(self):
        used_keys = []

        def client_factory(ki, kv):
            class FakeModels:
                def generate_content(self, model, contents, config=None):
                    used_keys.append(kv)
                    if kv == "key-1":
                        raise _Fake429Error("429 RESOURCE_EXHAUSTED. Please retry in 10s.")
                    return SimpleNamespace(text="ok-from-key-2")

            return SimpleNamespace(models=FakeModels())

        with patch.dict(os.environ, {
            "GEMINI_API_KEY": "key-1",
            "GEMINI_API_KEYS": "key-1,key-2",
            "GEMINI_RATE_LIMIT_FALLBACK": "0",
        }):
            with patch.object(ai_service, "_client_for_key", side_effect=client_factory):
                resp = ai_service.generate("gemini-3.8-flash", "hello")

        self.assertEqual(resp.text, "ok-from-key-2")
        self.assertEqual(used_keys, ["key-1", "key-2"])

    def test_red_ink_and_geometric_margin_filters(self):
        # Build synthetic 1000x1000 white page with:
        # - Black margin rule at x=80
        # - Blue/black student label "2." at [100, 30, 140, 70]
        # - Red examiner score "10" at [300, 20, 360, 65]
        # - Indented black list item "1." at [500, 160, 540, 195]
        # - Facing-page bleed "3b." at [150, 930, 190, 975]
        img = Image.new("RGB", (1000, 1000), (255, 255, 255))
        draw = ImageDraw.Draw(img)
        draw.line([(80, 0), (80, 1000)], fill=(30, 30, 30), width=3)
        draw.rectangle([30, 100, 70, 140], fill=(20, 20, 40))       # blue/black student label
        draw.rectangle([140, 100, 400, 140], fill=(20, 20, 40))     # blue/black answer text
        draw.rectangle([20, 300, 65, 360], fill=(220, 25, 25))      # red teacher score
        draw.rectangle([140, 300, 400, 360], fill=(20, 20, 40))     # black body text adjacent
        draw.rectangle([160, 500, 195, 540], fill=(20, 20, 40))     # indented item

        raw_page = {
            "page_type": "answer_sheet",
            "margin_rule_x": 80,
            "body_left_x": 110,
            "uncertain_labels": [],
            "segments": [
                {
                    "kind": "question_start", "raw_label": "2.", "label_box_2d": [100, 30, 140, 70],
                    "in_outer_margin": True, "is_red_examiner_mark": False,
                    "has_horizontal_divider_above": False, "continues_mid_sentence": False,
                    "confidence": "high", "text": "Paninian framework answer",
                },
                {
                    "kind": "question_start", "raw_label": "10", "label_box_2d": [300, 20, 360, 65],
                    "in_outer_margin": True, "is_red_examiner_mark": False,
                    "has_horizontal_divider_above": False, "continues_mid_sentence": False,
                    "confidence": "high", "text": "More framework details",
                },
                {
                    "kind": "question_start", "raw_label": "1.", "label_box_2d": [500, 160, 540, 195],
                    "in_outer_margin": True, "is_red_examiner_mark": False,
                    "has_horizontal_divider_above": False, "continues_mid_sentence": False,
                    "confidence": "high", "text": "Yesterday -> Kala",
                },
                {
                    "kind": "question_start", "raw_label": "3b.", "label_box_2d": [150, 930, 190, 975],
                    "in_outer_margin": False, "is_red_examiner_mark": False,
                    "has_horizontal_divider_above": False, "continues_mid_sentence": False,
                    "confidence": "high", "text": "",
                },
            ],
        }
        filtered = ocr._apply_geometric_filters(raw_page, img)
        kinds_and_labels = [(s["kind"], s["raw_label"]) for s in filtered["segments"]]
        self.assertEqual(kinds_and_labels[0], ("question_start", "2."))
        # Red score "10" demoted from question_start
        self.assertEqual(kinds_and_labels[1], ("continuation", ""))
        # Indented "1." demoted to nested_item
        self.assertEqual(kinds_and_labels[2], ("nested_item", ""))
        # Right-edge facing page "3b." with empty text dropped completely
        self.assertEqual(len(kinds_and_labels), 3)

    def test_kb_catalog_extraction_and_reconciled_rendering(self):
        kb_text = """
| 1(a) | Data parallelism vs task parallelism | 6 |
| 1(b) | OpenMP loop pragma | 4 |
| 2(a) | Reduction clause | 6 |
| 3(a) | MPI_Comm_rank and MPI_Comm_size | 4 |
| 4(b) | MPI_Scatter and MPI_Gather | 6 |
"""
        catalog = ocr._extract_kb_catalog(kb_text)
        labels = [item["label"] for item in catalog]
        self.assertEqual(labels, ["Q1", "Q2", "Q3", "Q4"])

        # Simulate out-of-order pages (Page 1 has Q3(a) unfinished; Page 2 has Q4(b); Page 3 continues Q3(a))
        page_results = [
            {
                "page_type": "answer_sheet",
                "segments": [{
                    "kind": "question_start", "raw_label": "3a.", "confidence": "high",
                    "text": "MPI_Comm_rank communicates with",
                }],
            },
            {
                "page_type": "answer_sheet",
                "segments": [{
                    "kind": "question_start", "raw_label": "4b", "confidence": "high",
                    "text": "MPI_Scatter(&data...)",
                }],
            },
            {
                "page_type": "answer_sheet",
                "segments": [{
                    "kind": "continuation", "raw_label": "", "confidence": "high",
                    "text": "each other in MPI_COMM_WORLD.",
                }],
            },
        ]
        assignments = {
            "p1_s0": {"seg_id": "p1_s0", "action": "question_start", "main_label": "Q3", "subpart": "a", "confidence": "high", "reason": ""},
            "p2_s0": {"seg_id": "p2_s0", "action": "question_start", "main_label": "Q4", "subpart": "b", "confidence": "high", "reason": ""},
            "p3_s0": {"seg_id": "p3_s0", "action": "continuation", "main_label": "Q3", "subpart": "a", "confidence": "high", "reason": "Completes Page 1 sentence"},
        }
        rendered = ocr._render_reconciled_pages(page_results, assignments, [])
        questions, warnings = tagged_student_questions(rendered)
        self.assertEqual([q["label"] for q in questions], ["Q3", "Q4"])
        self.assertIn("each other in MPI_COMM_WORLD.", questions[0]["answer_text"])
        self.assertNotIn("each other", questions[1]["answer_text"])
        self.assertEqual(warnings, [])

    def test_extract_pdf_text_end_to_end_mocked_gemini(self):
        import fitz
        with fitz.open() as doc:
            page = doc.new_page(width=595, height=842)
            page.insert_text((30, 100), "1(a)")
            page.insert_text((110, 100), "Data parallelism runs across data partitions.")
            pdf_bytes = doc.tobytes()

        fake_page_json = json.dumps({
            "page_type": "answer_sheet",
            "margin_rule_x": 85,
            "body_left_x": 105,
            "uncertain_labels": [],
            "segments": [{
                "kind": "question_start", "raw_label": "1(a)", "label_box_2d": [90, 25, 120, 75],
                "in_outer_margin": True, "is_red_examiner_mark": False,
                "has_horizontal_divider_above": False, "continues_mid_sentence": False,
                "confidence": "high", "text": "Data parallelism runs across data partitions.",
            }],
        })
        fake_reconcile_json = json.dumps({
            "assignments": [{
                "seg_id": "p1_s0", "action": "question_start", "main_label": "Q1",
                "subpart": "a", "confidence": "high", "reason": "Matches Q1(a)",
            }],
            "warnings": [],
        })
        responses = [
            SimpleNamespace(candidates=[SimpleNamespace(finish_reason="STOP")], text=fake_page_json),
            SimpleNamespace(candidates=[SimpleNamespace(finish_reason="STOP")], text=fake_reconcile_json),
        ]
        with patch.object(ocr, "cache_get", return_value=None), \
             patch.object(ocr, "cache_put"), \
             patch.object(ocr, "gemini_generate", side_effect=responses):
            out = ocr.extract_pdf_text(pdf_bytes, "student answer", kb_text="Q1(a): Data parallelism")

        questions, warnings = tagged_student_questions(out)
        self.assertEqual([q["label"] for q in questions], ["Q1"])
        self.assertEqual(questions[0]["subparts"], ["a"])
        self.assertEqual(warnings, [])


if __name__ == "__main__":
    unittest.main()
