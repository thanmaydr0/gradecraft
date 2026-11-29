"""Layout-aware question label parsing and conservative parent/subpart grouping."""
from __future__ import annotations

import re


_MAIN_LABEL = re.compile(
    r"^(?:question|ques|q\.?|qno\.?|ans(?:wer)?\.?)?\s*[-.:#]?\s*\(?\s*(\d{1,3})\s*\)?\s*(?:[.):-]?\s*\(?\s*([a-z])\s*\)?)?\s*[.):-]*$",
    re.IGNORECASE,
)
_PART_LABEL = re.compile(r"^\(?\s*([a-h])\s*[).:]+$|^\(\s*([a-h])\s*\)$", re.IGNORECASE)
_TAG_PATTERN = re.compile(
    r"\[(QUESTION LABEL|CONTINUATION OF QUESTION|CONTINUATION|SUBQUESTION LABEL|UNCERTAIN QUESTION LABEL):\s*([^\]]*)\]",
    re.IGNORECASE,
)


def _clean_label(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip().strip(";,."))


def _main_and_part(label: str, current_main: str | None = None):
    """Return a printed top-level number ('Q<n>') and optional lettered subpart ('a'..'h')."""
    label = _clean_label(label)
    match = _MAIN_LABEL.fullmatch(label)
    if match:
        part = (match.group(2) or "").lower()
        return f"Q{int(match.group(1))}", part
    part = _PART_LABEL.fullmatch(label)
    if part and current_main:
        letter = (part.group(1) or part.group(2) or "").lower()
        return current_main, letter
    return None, ""


def _exam_subpart_letter(label: str) -> str:
    """Return a single lowercase exam subpart letter ('a'..'h') or '' for numeric/roman list items."""
    cleaned = _clean_label(label)
    match = re.fullmatch(r"\(?\s*([a-h])\s*\)?[.):-]*", cleaned, re.IGNORECASE)
    return match.group(1).lower() if match else ""


def _inventory_labels(line: str) -> list[str]:
    match = re.search(r"\[OUTERMOST LEFT-MARGIN QUESTION LABELS:\s*([^\]]*)\]", line, re.I)
    if not match:
        return []
    raw = match.group(1).strip()
    if not raw or raw.casefold() in {"none", "none seen", "n/a", "unclear"}:
        return []
    # Labels are short, printed tokens. This split avoids treating prose in a
    # malformed OCR inventory as a list of question numbers.
    return [_clean_label(value) for value in re.split(r"[,;|]+", raw) if _clean_label(value)]


def _extract_relevant_overview(preamble: str, label: str) -> str:
    """Keep only the concise header and matching question row(s) from Page 1's scheme table."""
    if len(preamble) <= 1800:
        return preamble
    num_match = re.search(r"\d+", label)
    if not num_match:
        return preamble[:1800]
    qnum = num_match.group(0)
    lines = preamble.splitlines()
    kept = [ln for ln in lines[:8] if ln.strip()]
    q_pat = re.compile(rf"(?i)(?:^|[|*\s])(?:Q\.?\s*)?{re.escape(qnum)}(?:\s*\(?[a-h]\)?|[.)\s|])")
    for idx, ln in enumerate(lines):
        if q_pat.search(ln):
            kept.extend(lines[idx:idx + 2])
    if len(kept) <= 8:
        return preamble[:1800]
    return "\n".join(dict.fromkeys(kept))


def headed_reference_questions(text):
    """Split explicit solution headings without asking a model to rewrite the answer key."""
    # Match explicit Q-prefixed headings (e.g. "Q1(a):", "**Q.1 a ...**", "Q2:")
    q_pattern = re.compile(
        r"(?im)^[#* \t]*(Q\.?\s*(\d{1,2})\s*(?:[.)]?\s*\(?\s*([a-h])\s*\)?)?)\s*(?:[:.\-\]]|\s+(?=[A-Z]))\s*([^\n]+)"
    )
    found = list(q_pattern.finditer(text))
    # Ensure distinct question blocks (at least 2 matches and nontrivial separation).
    if len(found) < 2:
        return None
    preamble = text[:found[0].start()]
    rows = []
    for index, match in enumerate(found):
        end = found[index + 1].start() if index + 1 < len(found) else len(text)
        part = (match.group(3) or "").lower()
        rows.append({
            "label": f"Q{int(match.group(2))}",
            "question_text": match.group(4).strip("* "),
            "answer_text": text[match.start():end],
            "subparts": [part] if part else [],
            "pages": [],
            "needs_review": False,
        })
    grouped = group_main_questions(rows)
    for question in grouped:
        overview = _extract_relevant_overview(preamble, question["label"])
        question["answer_text"] = (
            "SCHEME OVERVIEW (use only criteria for " + question["label"] + "):\n"
            + overview + "\nFULL SOLUTION:\n" + question["answer_text"]
        )
    return grouped


def tagged_student_questions(text):
    """Parse Gemini's visually classified anchors and audit its per-page inventory.

    A number only becomes a main question when placed in the outermost margin column
    or reconciled document-wide. Nested list numbers stay inside answer text.
    """
    if not any(marker in text for marker in (
        "[QUESTION LABEL:", "[CONTINUATION OF QUESTION:", "[CONTINUATION:",
        "[CONTINUATION]", "[UNCERTAIN QUESTION LABEL:",
    )):
        return None

    questions: dict[str, dict] = {}
    current_main: str | None = None
    current_key: str | None = None
    previous_main: str | None = None
    page = "1"
    page_inventory: list[str] = []
    page_anchors: set[str] = set()
    saw_inventory_line = False
    page_start_main: str | None = None
    warnings: list[str] = []
    unclear = 0

    def flush_page():
        nonlocal page_inventory, page_anchors, saw_inventory_line, page_start_main
        if not saw_inventory_line:
            page_inventory, page_anchors = [], set()
            page_start_main = current_main
            return
        inventory_mains = set()
        ctx_main = page_start_main
        for label in page_inventory:
            main, _ = _main_and_part(label, ctx_main)
            if main:
                inventory_mains.add(main)
                ctx_main = main
        for label in page_inventory:
            main, _ = _main_and_part(label, page_start_main)
            if main and main not in page_anchors:
                warnings.append(f"Page {page}: margin inventory lists {label}, but no answer anchor was transcribed.")
        for main in page_anchors - inventory_mains:
            warnings.append(f"Page {page}: answer anchor {main} is not corroborated by the margin-label inventory.")
        page_inventory, page_anchors = [], set()
        saw_inventory_line = False
        page_start_main = current_main

    def get_question(main: str, part: str, page_id: str, needs_review=False):
        key = main
        question = questions.setdefault(key, {
            "label": main, "question_text": "", "answer_text": "", "subparts": [],
            "pages": [], "needs_review": needs_review,
        })
        question["needs_review"] = question["needs_review"] or needs_review
        if part and part not in question["subparts"]:
            question["subparts"].append(part)
        if page_id not in question["pages"]:
            question["pages"].append(page_id)
        return question

    for line in text.splitlines():
        page_match = re.fullmatch(r"\s*PAGE\s+([^\s=]+)\s*", line, re.I)
        if page_match:
            flush_page()
            page = page_match.group(1)
            current_key = current_main
            continue
        if not line.strip("= \t"):
            continue

        inventory = _inventory_labels(line)
        if inventory:
            saw_inventory_line = True
            page_inventory.extend(inventory)
            continue
        if re.search(r"\[OUTERMOST LEFT-MARGIN QUESTION LABELS:\s*None\s*\]", line, re.I):
            saw_inventory_line = True
            continue
        warning_match = re.match(r"\s*\[OCR WARNING:\s*(.*?)\]\s*$", line, re.I)
        if warning_match:
            warnings.append(f"Page {page}: {warning_match.group(1).strip()}")
            continue

        # Handle bare [CONTINUATION] without colon too.
        if "[CONTINUATION]" in line.upper() and not _TAG_PATTERN.search(line):
            markers = [("CONTINUATION", "")]
        else:
            markers = [(m.group(1).upper(), _clean_label(m.group(2))) for m in _TAG_PATTERN.finditer(line)]

        if not markers:
            if current_key:
                question = questions.get(current_key)
                if question:
                    question["answer_text"] += line + "\n"
                    if page not in question["pages"]:
                        question["pages"].append(page)
            continue

        target_key: str | None = current_key
        for kind, label in markers:
            if kind == "SUBQUESTION LABEL":
                if target_key and target_key in questions and label:
                    part = _exam_subpart_letter(label)
                    if part and part not in questions[target_key]["subparts"]:
                        questions[target_key]["subparts"].append(part)
                continue

            if kind == "CONTINUATION":
                if previous_main and previous_main in questions:
                    current_main = previous_main
                    current_key = previous_main
                    target_key = previous_main
                    question = questions[current_key]
                    if page not in question["pages"]:
                        question["pages"].append(page)
                else:
                    unclear += 1
                    current_main = f"Unclear {unclear}"
                    current_key = current_main
                    target_key = current_key
                    questions.setdefault(current_key, {
                        "label": current_key, "question_text": "Continuation with no readable parent label.",
                        "answer_text": "", "subparts": [], "pages": [page], "needs_review": True,
                    })
                    warnings.append(f"Page {page}: continuation could not be attached to a question confidently.")
                continue

            main, part = _main_and_part(label, current_main)
            if main:
                if kind == "CONTINUATION OF QUESTION":
                    current_main = main
                    previous_main = main
                elif main != current_main:
                    current_main = main
                    previous_main = main
                current_key = main
                target_key = main
                question = get_question(main, part, page, kind == "UNCERTAIN QUESTION LABEL")
                if main.startswith("Q") and kind in {"QUESTION LABEL", "UNCERTAIN QUESTION LABEL"}:
                    page_anchors.add(main)
            else:
                unclear += 1
                current_key = f"Unclear {unclear}"
                target_key = current_key
                question = get_question(current_key, "", page, True)
                question["question_text"] = "The outer-margin question number could not be read confidently."
                warnings.append(f"Page {page}: verify handwritten label {label!r}.")

        if target_key and target_key in questions:
            questions[target_key]["answer_text"] += line + "\n"

    flush_page()
    result = list(questions.values())
    for index, question in enumerate(result, 1):
        question["id"] = f"S{index}"
    return result, list(dict.fromkeys(warnings))


def group_main_questions(questions):
    grouped: dict[str, dict] = {}
    for question in questions:
        raw_label = str(question.get("label", ""))
        main, part = _main_and_part(raw_label)
        key = main or (raw_label or "Unclear")
        if key not in grouped:
            grouped[key] = {
                **question, "label": key, "answer_text": "", "subparts": [], "pages": [],
            }
        dest = grouped[key]
        if raw_label and raw_label != key:
            dest["answer_text"] += "\n" + raw_label + "\n"
        dest["answer_text"] += question.get("answer_text", "")
        if question.get("question_text") and question["question_text"] not in dest["question_text"]:
            dest["question_text"] = (dest["question_text"] + "\n" + question["question_text"]).strip()
        dest["needs_review"] = bool(dest.get("needs_review")) or bool(question.get("needs_review"))
        extra_subparts = ([part] if part else []) + (
            question.get("subparts", []) if isinstance(question.get("subparts"), list) else []
        )
        dest["subparts"] = list(dict.fromkeys(dest["subparts"] + [s for s in extra_subparts if s]))
        pages = question.get("pages", [])
        if isinstance(pages, list):
            dest["pages"] = list(dict.fromkeys(dest["pages"] + pages))
    return list(grouped.values())
