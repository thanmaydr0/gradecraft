import unittest
from grading import summarize
from recognition import headed_reference_questions, tagged_student_questions


class ScoringTests(unittest.TestCase):
    def test_best_five_of_six(self):
        rows = [{'label': f'Q{i+1}', 'maximum': 10, 'awarded': score} for i, score in enumerate([6, 9, 7, 10, 8, 4])]
        result = summarize(rows)
        self.assertEqual(result['total'], 40)
        self.assertEqual(result['percentage'], 80)
        self.assertEqual(sum(q['counted'] for q in rows), 5)
        self.assertFalse(rows[-1]['counted'])

    def test_fewer_attempts_still_out_of_fifty(self):
        result = summarize([{'label': 'Q1', 'maximum': 10, 'awarded': 8}])
        self.assertEqual(result['maximum'], 50)
        self.assertEqual(result['percentage'], 16)

    def test_invalid_scores_rejected(self):
        for score in (-1, 11, float('nan'), float('inf')):
            with self.subTest(score=score), self.assertRaises(ValueError):
                summarize([{'label': 'Q1', 'maximum': 10, 'awarded': score}])

    def test_duplicate_questions_rejected(self):
        with self.assertRaises(ValueError):
            summarize([{'label': 'Q1', 'maximum': 10, 'awarded': 5}] * 2)

    def test_subparts_and_continuations_stay_with_parent(self):
        text = '''PAGE 1
Cover sheet marks 49
[QUESTION LABEL: 6 a)] CYK answer
[SUBQUESTION LABEL: 1)] Nested list
PAGE 2
[CONTINUATION OF QUESTION: 6 a)] Parse tree
[QUESTION LABEL: b)] Bayes answer
[OUTERMOST LEFT-MARGIN QUESTION LABELS: b)]
PAGE 3
[QUESTION LABEL: 4b)] Another answer'''
        questions, warnings = tagged_student_questions(text)
        self.assertEqual([q['label'] for q in questions], ['Q6', 'Q4'])
        self.assertEqual(questions[0]['subparts'], ['a', 'b'])
        self.assertIn('Bayes answer', questions[0]['answer_text'])
        self.assertNotIn('49', questions[0]['answer_text'])
        self.assertEqual(warnings, [])

    def test_multitag_line_and_variant_labels_parsed(self):
        text = '''PAGE 1
[QUESTION LABEL: Q.1 a] [SUBQUESTION LABEL: 1)] First step
[OUTERMOST LEFT-MARGIN QUESTION LABELS: Q.1 a]
PAGE 2
[QUESTION LABEL: Ans 2(b)] Second question part
[OUTERMOST LEFT-MARGIN QUESTION LABELS: Ans 2(b)]'''
        questions, warnings = tagged_student_questions(text)
        self.assertEqual([q['label'] for q in questions], ['Q1', 'Q2'])
        self.assertEqual(questions[0]['subparts'], ['a'])
        self.assertEqual(questions[1]['subparts'], ['b'])
        self.assertEqual(warnings, [])

    def test_headed_reference_questions_parses_q_dot_headings(self):
        kb = '''Scheme overview
Q.1 a Explain Need for Energy
Detailed answer 1a.
Q.2 Illustrate Water Power Plant
Detailed answer 2.'''
        refs = headed_reference_questions(kb)
        self.assertIsNotNone(refs)
        self.assertEqual([r['label'] for r in refs], ['Q1', 'Q2'])
        self.assertEqual(refs[0]['subparts'], ['a'])


if __name__ == '__main__':
    unittest.main()
