"""Printable PDF reports from validated scores."""
from html import escape
from io import BytesIO
from pathlib import Path
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle


def _register_unicode_font():
    candidates = [
        Path('C:/Windows/Fonts/arial.ttf'),
        Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'),
        Path('/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf'),
        Path('/usr/share/fonts/TTF/DejaVuSans.ttf'),
    ]
    for font_path in candidates:
        if font_path.is_file():
            if 'GradeCraft' not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont('GradeCraft', str(font_path)))
            return 'GradeCraft'
    return None


def _ascii_safe_text(text: str) -> str:
    replacements = {
        '→': '->', '←': '<-', '↔': '<->', '⇒': '=>',
        '≥': '>=', '≤': '<=', '≠': '!=', '≈': '~=',
        '×': 'x', '÷': '/', '±': '+/-', '·': '*', '•': '*',
        '–': '-', '—': '-', '’': "'", '‘': "'", '“': '"', '”': '"',
        '✓': '[ok]', '✗': '[x]', '∑': 'SUM', '∈': 'in',
    }
    for src, dst in replacements.items():
        text = text.replace(src, dst)
    return text.encode('latin-1', 'replace').decode('latin-1')


def _build_report(destination, record):
    styles = getSampleStyleSheet()
    font_name = _register_unicode_font()
    if font_name:
        for style in styles.byName.values():
            style.fontName = font_name
    styles['BodyText'].leading = 15
    styles['Heading2'].keepWithNext = True
    def para(text, style='BodyText'):
        raw = str(text)
        if not font_name:
            raw = _ascii_safe_text(raw)
        return Paragraph(escape(raw).replace('\n', '<br/>'), styles[style])
    summary = record['summary']
    content = [para('GradeCraft | Evaluation report', 'Title'), Spacer(1, 5*mm),
               para(record['student'], 'Heading1'), para('Reference: ' + record['knowledgeBase']),
               para('Generated: ' + record['created_at'][:19].replace('T', ' ') + ' UTC'),
               Spacer(1, 5*mm), para(f"{summary['total']:g} / 50  |  {summary['percentage']:g}%", 'Heading1'),
               para('Best five main questions count. Subparts are included under their parent question.'), Spacer(1, 4*mm)]
    rows = [['Question', 'Awarded', 'Maximum', 'Included in total']]
    for q in summary['questions']:
        rows.append([para(q['label']), f"{q['awarded']:g}", f"{q['maximum']:g}", 'Yes' if q['counted'] else 'No'])
    table = Table(rows, colWidths=[55*mm, 30*mm, 30*mm, 55*mm], repeatRows=1)
    table.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor('#172f39')),
        ('TEXTCOLOR',(0,0),(-1,0),colors.white), ('BOTTOMPADDING',(0,0),(-1,-1),9),
        ('TOPPADDING',(0,0),(-1,-1),9), ('VALIGN',(0,0),(-1,-1),'TOP'),
        ('ROWBACKGROUNDS',(0,1),(-1,-1),[colors.HexColor('#eef5f4'), colors.white])]))
    content.extend([table, Spacer(1, 5*mm)])
    for q in summary['questions']:
        content.extend([para(f"{q['label']} - {q['awarded']:g}/{q['maximum']:g}", 'Heading2'), para(q['reason']), Spacer(1, 3*mm)])
    excluded = [q['student_label'] for q in record.get('question_review', []) if not q['reference_question_id']]
    if excluded:
        content.append(para('Not graded (no reference selected): ' + ', '.join(excluded)))
    content.extend([Spacer(1, 5*mm), para('AI-assisted assessment. Verify OCR, question mappings, and marking decisions before using this as an official grade.')])
    def footer(canvas, doc):
        canvas.setFont('Helvetica', 9)
        canvas.drawString(20*mm, 12*mm, 'GradeCraft - ' + record['id'][:8])
        canvas.drawRightString(190*mm, 12*mm, f'Page {doc.page}')
    SimpleDocTemplate(destination, rightMargin=20*mm, leftMargin=20*mm,
        topMargin=18*mm, bottomMargin=22*mm).build(content, onFirstPage=footer, onLaterPages=footer)


def create_report(path, record):
    """Compatibility writer for callers that explicitly provide a path."""
    _build_report(str(path), record)


def create_report_bytes(record):
    """Build a report in memory so the API can persist it only in Supabase."""
    output = BytesIO()
    _build_report(output, record)
    return output.getvalue()
