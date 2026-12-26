#!/usr/bin/env python3
"""Write kits/<id>/kit.docx from kits/<id>/kit.md. No third-party packages.

Arabic lines are marked right-to-left. The docx is the same text as the
markdown, so a person can hand either file to ChatGPT, Claude, or Gemini.
"""

from __future__ import annotations

import html
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
KITS = ROOT / "kits"

CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>
"""

RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>
"""


def arabic(text: str) -> bool:
    return any("\u0600" <= ch <= "\u06FF" for ch in text)


def paragraph(text: str, heading: bool) -> str:
    rtl = arabic(text)
    size = "32" if heading else "22"
    bold = "<w:b/>" if heading else ""
    # bidi + rtl keep an Arabic line in reading order. An English line stays left to right.
    ppr = "<w:bidi/>" if rtl else ""
    rpr_dir = "<w:rtl/>" if rtl else ""
    safe = html.escape(text)
    return (
        f"<w:p><w:pPr>{ppr}</w:pPr>"
        f"<w:r><w:rPr>{bold}{rpr_dir}<w:sz w:val=\"{size}\"/><w:szCs w:val=\"{size}\"/></w:rPr>"
        f"<w:t xml:space=\"preserve\">{safe}</w:t></w:r></w:p>"
    )


def document_xml(markdown: str) -> str:
    parts: list[str] = []
    for raw in markdown.splitlines():
        line = raw.rstrip()
        if not line.strip():
            parts.append("<w:p/>")
            continue
        heading = False
        text = line
        if line.startswith("# "):
            heading = True
            text = line[2:].strip()
        elif line.startswith("## "):
            heading = True
            text = line[3:].strip()
        elif line.startswith("### "):
            heading = True
            text = line[4:].strip()
        parts.append(paragraph(text, heading))
    body = "".join(parts)
    return (
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
        "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">"
        f"<w:body>{body}<w:sectPr><w:bidi/></w:sectPr></w:body></w:document>"
    )


def write_docx(folder: Path) -> None:
    markdown = (folder / "kit.md").read_text(encoding="utf-8")
    target = folder / "kit.docx"
    xml = document_xml(markdown)
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", CONTENT_TYPES)
        archive.writestr("_rels/.rels", RELS)
        archive.writestr("word/document.xml", xml)


def main() -> None:
    folders = sorted(path for path in KITS.iterdir() if path.is_dir() and (path / "kit.md").is_file())
    if len(folders) != 8:
        raise SystemExit(f"expected 8 kit folders, found {len(folders)}")
    for folder in folders:
        write_docx(folder)
        print(folder.name)


if __name__ == "__main__":
    main()
