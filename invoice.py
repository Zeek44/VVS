"""Fill the VVS invoice template.
Install: pip install reportlab pypdf      Run: python invoice.py"""
import io
from datetime import date
from pathlib import Path
from pypdf import PdfReader, PdfWriter
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

TEMPLATE = Path(__file__).with_name("invoice_template.pdf")
FONT_DIR = Path("C:/Windows/Fonts")

def register_fonts():
    candidates = {
        "InvoiceSans": (FONT_DIR / "segoeui.ttf", FONT_DIR / "arial.ttf"),
        "InvoiceSans-Bold": (FONT_DIR / "segoeuib.ttf", FONT_DIR / "arialbd.ttf"),
    }
    for name, paths in candidates.items():
        for font_path in paths:
            if font_path.exists():
                pdfmetrics.registerFont(TTFont(name, str(font_path)))
                break
    return "InvoiceSans" if "InvoiceSans" in pdfmetrics.getRegisteredFontNames() else "Helvetica", (
        "InvoiceSans-Bold" if "InvoiceSans-Bold" in pdfmetrics.getRegisteredFontNames() else "Helvetica-Bold"
    )

REGULAR_FONT, BOLD_FONT = register_fonts()

def cash(n):
    return f"N${n:,.2f}"

def make_invoice(number, bill_to, sender, items, payment, delivery=100, path=None):
    """bill_to, sender, payment: up to 3 text lines. items: (name, quantity, unit_price).
    On a server, take prices from your database, never from the customer's browser."""
    path = path or f"Invoice-{number}.pdf"
    rows = list(items) + ([("Delivery", 1, delivery)] if delivery else [])
    total = sum(q * p for _, q, p in rows)
    pages = [rows[i:i + 6] for i in range(0, len(rows), 6)]
    writer = PdfWriter()
    for n, chunk in enumerate(pages):
        buf = io.BytesIO()
        c = canvas.Canvas(buf, pagesize=(595.2756, 841.8898))
        c.setTitle(f"Invoice {number}")
        c.setAuthor(str(sender[0]) if sender else "VVS")
        c.setCreator("VVS Store")
        c.setFillColorRGB(0.11, 0.11, 0.11)

        def put(text, x, top, width, size=10.5, font=REGULAR_FONT, right=False):
            text = " ".join(str(text).split())
            while size > 6 and stringWidth(text, font, size) > width:
                size -= 0.5
            while stringWidth(text, font, size) > width:
                text = text[:-4] + "..."
            c.setFont(font, size)
            c.setFillColorRGB(0.11, 0.11, 0.11)
            (c.drawRightString if right else c.drawString)(x, 841.89 - top, text)

        put(number, 57, 301, 196, 11)
        put(f"{date.today():%d/%m/%Y}", 383, 301, 156, 10.5)
        for i, text in enumerate(bill_to[:3]):
            put(text, 57, 366 + i * 24, 210, 10.5)
        for i, text in enumerate(sender[:3]):
            put(text, 383, 366 + i * 24, 156, 10.5)
        for i, (name, qty, price) in enumerate(chunk):
            y = 500 + i * 28.4
            put(name, 65, y, 244, 10.5)
            put(qty, 356, y, 70, 10.5, right=True)
            put(cash(price), 460, y, 62, 10.5, right=True)
            put(cash(qty * price), 530, y, 58, 10.5, BOLD_FONT, True)
        for text, top in zip(payment, (694, 714, 732)):
            put(text, 57, top, 192, 9.5)
        put("Use as reference:", 300, 694, 105, 8.5)
        put(number, 300, 714, 105, 9.5, BOLD_FONT)
        if n == len(pages) - 1:
            put(cash(total), 539, 674, 90, 10.5, right=True)
            put("Not charged", 539, 697, 90, 9.5, right=True)  # VAT: change if registered
            put(cash(total), 539, 730, 90, 12, BOLD_FONT, True)
        else:
            put("Continued", 539, 730, 90, right=True)
        c.save()
        page = writer.add_page(PdfReader(TEMPLATE).pages[0])
        page.merge_page(PdfReader(buf).pages[0])
    with open(path, "wb") as f:
        writer.write(f)
    return path

if __name__ == "__main__":
    print(make_invoice(
        "VVS-TEST",
        ["Sample Customer", "081 000 0000", "Windhoek, Khomas"],
        ["VVS", "orders@example.com", "Windhoek"],
        [("Slouch leather tote (Black)", 1, 1450)],
        ["EFT bank transfer", "Bank, account holder", "Account and branch code"],
    ))
