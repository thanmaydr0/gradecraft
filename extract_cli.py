"""One-off Gemini OCR to stdout; the web app stores application data in Supabase."""
import argparse
import logging
from pathlib import Path


def main(purpose='student answer'):
    parser = argparse.ArgumentParser(description='Extract a PDF with GradeCraft OCR')
    parser.add_argument('file', nargs='?', help='PDF or image path; opens a picker when omitted')
    args = parser.parse_args()
    filename = args.file
    if not filename:
        from tkinter import Tk, filedialog
        root = Tk()
        root.withdraw()
        filename = filedialog.askopenfilename(filetypes=[('Documents', '*.pdf *.png *.jpg *.jpeg')])
        root.destroy()
    if not filename:
        return
    from ocr import extract_pdf_text
    import fitz
    source = Path(filename)
    data = source.read_bytes()
    if source.suffix.lower() != '.pdf':
        with fitz.open(source) as image:
            data = image.convert_to_pdf()
    logging.basicConfig(level=logging.INFO)
    text = extract_pdf_text(data, purpose)
    print(text)
