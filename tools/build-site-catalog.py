#!/usr/bin/env python3
"""Build the local CTS site catalog the companion and the menu bar read.

The OneNote export stays where it is. This writes one JSON file under
~/Library/Application Support/TerrierGPTMenu/ask-cts/catalog.json
(mode 600). That file is not committed.

    python3 tools/build-site-catalog.py --material "/path/to/Ask CTS Agent/material"
    python3 tools/build-site-catalog.py --self-test

--material is the folder that contains "CTS Site Directory.csv" and
"Ask-CTS Knowledge/01 Site Info".
"""

import argparse
import csv
import json
import re
import sys
import tempfile
import zipfile
from datetime import date
from pathlib import Path

SECRET_HEADING = re.compile(r"(?i)password|passcode|passwd|credential|secret|\bpin\b|vault")
SECRET_LINE = re.compile(r"(?i)\b(password|passcode|passwd|pin|secret|credential)\b\s*[:=]")
EXPORTED = re.compile(r"Exported (\d{4}-\d{2}-\d{2})")
CODE = re.compile(r"^[A-Za-z][A-Za-z0-9-]{1,20}$")
PARENS = re.compile(r"\(([A-Z][A-Z0-9]{2,7})\)")
TITLE_CODE = re.compile(r"^[A-Z][A-Z0-9]+(?:-[A-Z0-9]+)*$")
TABLE_LABELS = {
    "Matrix site",
    "Client rep",
    "Rep email",
    "CTS primary (PR)",
    "Secondary",
    "Tertiary",
    "Confirmed",
    "HIPAA",
}
MAX_SECTIONS = 8
MAX_SECTION_CHARS = 450
# The notes a ticket is likely to need. These win a slot over the overview.
PRIORITY = re.compile(
    r"(?i)printer|storage|drive|software|network|equipment|directory|onboard|offboard|server|phone|asset|share"
)
SKIP_HEADING = re.compile(r"(?i)^who supports|^overview$|^general information$|CTS Site Info")


def unescape(text):
    return (
        text.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", '"')
        .replace("&apos;", "'")
    )


def paragraphs(xml):
    found = []
    for part in re.split(r"<w:p[ >]", xml):
        bold = "<w:b" in part
        text = re.sub(r"<w:tab[^>]*/>", " ", part)
        text = re.sub(r"</w:p>.*", "", text, flags=re.DOTALL)
        text = re.sub(r"<[^>]+>", "", text)
        text = unescape(text).strip()
        if text:
            found.append((bold, text))
    return found


def read_docx(path):
    with zipfile.ZipFile(path) as package:
        xml = package.read("word/document.xml").decode("utf-8", "replace")
    blocks = paragraphs(xml)
    exported = ""
    for _, text in blocks:
        match = EXPORTED.search(text)
        if match:
            exported = match.group(1)
            break
    sections = []
    heading = None
    body = []

    def flush():
        if not heading or SECRET_HEADING.search(heading) or SKIP_HEADING.search(heading):
            return
        lines = [line for line in body if line and not SECRET_LINE.search(line)]
        text = "\n".join(lines).strip()
        if not text:
            return
        sections.append({"heading": heading, "text": text[:MAX_SECTION_CHARS]})

    for bold, text in blocks:
        is_heading = bold and 3 <= len(text) <= 80 and text not in TABLE_LABELS
        if is_heading:
            flush()
            heading = text
            body = []
            continue
        if heading:
            body.append(text)
    flush()
    preferred = [item for item in sections if PRIORITY.search(item["heading"])]
    rest = [item for item in sections if item not in preferred]
    return exported, (preferred + rest)[:MAX_SECTIONS]


def norm(value):
    return re.sub(r"[^a-z0-9]", "", value.lower())


def index_files(site_root):
    files = {}
    if not site_root.is_dir():
        return files
    for path in site_root.rglob("*.docx"):
        if path.name.startswith("~$"):
            continue
        key = norm(path.stem)
        files.setdefault(key, path)
    return files


def find_file(files, page_name):
    key = norm(page_name)
    if not key:
        return None
    if key in files:
        return files[key]
    for stem, path in files.items():
        if stem.startswith(key) or key.startswith(stem):
            return path
    return None


def codes_for(title, page_name):
    codes = []
    if CODE.match(page_name or ""):
        codes.append(page_name.strip().upper())
    first = (title or "").split()[0] if title else ""
    if TITLE_CODE.match(first) and first.upper() not in codes:
        codes.append(first.upper())
    parens = PARENS.findall(title or "")
    if len(parens) == 1 and parens[0] not in codes:
        codes.append(parens[0])
    return codes


def display_code(title, codes):
    if codes:
        return sorted(codes, key=len)[0]
    return (title or "Site")[:24]


def aliases_for(title):
    aliases = []
    cleaned = (title or "").strip()
    if len(cleaned) >= 12:
        aliases.append(cleaned)
    if " - " in cleaned:
        rest = cleaned.split(" - ", 1)[1].strip()
        if len(rest) >= 12 and rest not in aliases:
            aliases.append(rest)
    return aliases


def yes(value):
    return str(value or "").strip().lower() in {"yes", "true", "y"}


def build(material, out):
    material = Path(material)
    directory = material / "CTS Site Directory.csv"
    site_root = material / "Ask-CTS Knowledge" / "01 Site Info"
    files = index_files(site_root)
    sites = []
    newest = ""
    with directory.open(newline="", encoding="utf-8-sig") as handle:
        for row in csv.DictReader(handle):
            title = (row.get("Title") or "").strip()
            if not title:
                continue
            confirmed_on = (row.get("LastConfirmed") or "").strip()
            if confirmed_on > newest:
                newest = confirmed_on
            page_name = (row.get("SiteInfoPage") or "").strip()
            path = find_file(files, page_name)
            exported, sections = ("", [])
            relative = ""
            if path:
                exported, sections = read_docx(path)
                relative = path.relative_to(site_root).as_posix()
            codes = codes_for(title, page_name)
            sites.append({
                "code": display_code(title, codes),
                "codes": codes,
                "title": title,
                "aliases": aliases_for(title),
                "pr": (row.get("PR") or "").strip(),
                "clientRep": (row.get("ClientRep") or "").strip(),
                "secondary": (row.get("Secondary") or "").strip(),
                "hipaa": yes(row.get("HIPAA")),
                "confirmed": yes(row.get("Confirmed")),
                "gaps": (row.get("Gaps") or "").strip(),
                "hasPage": path is not None,
                "exported": exported,
                "file": f"01 Site Info/{relative}" if relative else "",
                "sections": sections,
            })
    catalog = {
        "built": newest or date.today().isoformat(),
        "source": "ask-cts",
        "sites": sites,
    }
    out.parent.mkdir(parents=True, exist_ok=True)
    # Compact on purpose. The native host refuses a catalog over 700 KB.
    out.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    out.chmod(0o600)
    return catalog


def docx_with(paragraphs_in):
    body = []
    for bold, text in paragraphs_in:
        flag = "<w:b/>" if bold else ""
        escaped = (
            text.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
        )
        body.append(
            f'<w:p><w:r><w:rPr>{flag}</w:rPr>'
            f'<w:t xml:space="preserve">{escaped}</w:t></w:r></w:p>'
        )
    xml = (
        '<?xml version="1.0"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f'<w:body>{"".join(body)}</w:body></w:document>'
    )
    return xml.encode("utf-8")


def self_test():
    failures = 0

    def check(name, ok):
        nonlocal failures
        print(("ok  " if ok else "FAIL") + "  " + name)
        if not ok:
            failures += 1

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        site = root / "Ask-CTS Knowledge" / "01 Site Info" / "East"
        site.mkdir(parents=True)
        package = site / "LAB.docx"
        with zipfile.ZipFile(package, "w") as archive:
            archive.writestr("word/document.xml", docx_with([
                (False, "Exported 2026-09-01 from the practice book."),
                (True, "Printers"),
                (False, "Queue LAB-PRN-01 on floor 2."),
                (True, "Password vault"),
                (False, "password: 1234"),
            ]))
        (root / "CTS Site Directory.csv").write_text(
            "Title,Cluster,ClientRep,ClientRepEmail,AdditionalContacts,PR,Secondary,Tertiary,Confirmed,SiteInfoPage,MatchMethod,HIPAA,Gaps,Notes,LastConfirmed,NextReview\n"
            'Lab East Building,East,"Rivera, Ana",ana@example.edu,,"Chen, Mei","Patel, Omar",,Yes,LAB,code,no,,,2026-10-31,\n'
            'WEST - West Hall,West,"Nguyen, Lee",lee@example.edu,,"Chen, Mei",,,Yes,,,no,no Site Info page,,2026-10-31,\n',
            encoding="utf-8",
        )
        catalog = build(root, root / "catalog.json")
        by_code = {site["code"]: site for site in catalog["sites"]}
        lab = by_code["LAB"]
        west = by_code["WEST"]
        check("the page site keeps the printer note", any(s["heading"] == "Printers" for s in lab["sections"]))
        blob = json.dumps(lab)
        check("a password heading is dropped", "1234" not in blob and "Password" not in blob)
        check("the export date is kept", lab["exported"] == "2026-09-01" and lab["hasPage"] is True)
        check("a row with no page stays empty", west["hasPage"] is False and west["sections"] == [])
        check("the catalog is only the owner can read", (root / "catalog.json").stat().st_mode & 0o777 == 0o600)
    print(f"\n{failures} failing." if failures else "\nAll catalog builder checks passed.")
    return failures


def main():
    parser = argparse.ArgumentParser(description="Build the local CTS site catalog.")
    parser.add_argument("--material", type=Path, help="Ask CTS Agent/material folder")
    parser.add_argument("--out", type=Path, help="catalog.json path")
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        sys.exit(self_test())
    if not args.material:
        parser.error("--material is required")
    out = args.out or (Path.home() / "Library/Application Support/TerrierGPTMenu/ask-cts/catalog.json")
    catalog = build(args.material, out)
    pages = sum(1 for site in catalog["sites"] if site["hasPage"])
    print(f"Wrote {len(catalog['sites'])} sites ({pages} with a page) to {out}")


if __name__ == "__main__":
    main()
