#!/usr/bin/env python3
"""
sync_library.py -- compares every Dreamweaver library item block on the
ChemCalc pages against its source .lbi file and syncs the drifted ones.

Scans every testing/*.html page for #BeginLibraryItem ... #EndLibraryItem
marker pairs and compares each block against the Library/X.lbi file the
opening marker names. The page list and the library-item list are
discovered from the markers. A leading Content-Type meta line and
trailing whitespace are ignored in the comparison, and write mode keeps
whichever Content-Type convention a block already has. Blocks that look
like UTF-8 read as Windows-1252 (mojibake) are reported separately and
are not written.

Usage (from testing/):
    python sync_library.py --check     # report what would change, write nothing
    python sync_library.py             # write mode: sync every drifted block
"""

import argparse
import re
import sys
from pathlib import Path
from typing import NamedTuple, Optional

ROOT = Path(__file__).resolve().parent
LIBRARY_DIR = ROOT / "Library"

ENCODING = "utf-8"

# ── Dreamweaver library markers ─────────────────────────────────────────
# Matched over the whole file text, so markers may share a line with content or with each other.
MARKER_RE = re.compile(
    r'<!--\s*#BeginLibraryItem\s+"([^"]*)"\s*-->'
    r'|<!--\s*#EndLibraryItem\s*-->'
)

CONTENT_TYPE_LINE = '<meta http-equiv="Content-Type" content="text/html; charset=utf-8">'


def read_text(path: Path) -> str:
    """Reads a file as UTF-8."""
    return path.read_text(encoding=ENCODING)


def write_text(path: Path, content: str) -> None:
    """Writes a file as UTF-8."""
    path.write_text(content, encoding=ENCODING)


class Block(NamedTuple):
    """One #BeginLibraryItem/#EndLibraryItem pair found on one page."""
    page: str
    lbi_name: str  # e.g. "nav.lbi", from the marker's own "/Library/X.lbi"
    content: str  # exactly what sits between the two markers
    begin_start: int  # offset of "<!-- #Begin..." in the page text
    content_start: int  # offset right after the Begin marker's "-->"
    content_end: int  # offset right before the End marker's "<!--"
    end_stop: int  # offset right after the End marker's "-->"


def find_library_blocks(text: str, page_name: str) -> tuple[list[Block], list[str]]:
    """Scan `text` for Dreamweaver #BeginLibraryItem/#EndLibraryItem
    pairs, in document order, by content position.

    Returns (blocks, errors). A nested pair, an End with no matching
    Begin, or a Begin left open at end-of-file appends a message to
    `errors`; a page with a structural error returns no blocks.
    """
    stack: list[tuple[str, int, int]] = []  # (lbi_name, begin_start, content_start)
    blocks: list[Block] = []
    errors: list[str] = []

    for m in MARKER_RE.finditer(text):
        if m.group(1) is not None:
            # #BeginLibraryItem "..."
            lbi_path = m.group(1)
            lbi_name = lbi_path.rsplit("/", 1)[-1]
            if stack:
                outer_name, _, _ = stack[-1]
                errors.append(
                    f'{page_name}: nested library item -- '
                    f'#BeginLibraryItem "{lbi_path}" opens at offset {m.start()} '
                    f'while "{outer_name}" is still open'
                )
            stack.append((lbi_name, m.start(), m.end()))
        else:
            # #EndLibraryItem
            if not stack:
                errors.append(
                    f"{page_name}: #EndLibraryItem at offset {m.start()} "
                    f"has no matching #BeginLibraryItem"
                )
                continue
            lbi_name, begin_start, content_start = stack.pop()
            blocks.append(Block(
                page=page_name,
                lbi_name=lbi_name,
                content=text[content_start:m.start()],
                begin_start=begin_start,
                content_start=content_start,
                content_end=m.start(),
                end_stop=m.end(),
            ))

    for lbi_name, begin_start, _content_start in stack:
        errors.append(
            f'{page_name}: unclosed #BeginLibraryItem "{lbi_name}" '
            f"at offset {begin_start} -- no matching #EndLibraryItem found"
        )

    if errors:
        return [], errors
    return blocks, errors


def looks_like_mojibake(text: str) -> bool:
    """True if `text` is UTF-8 bytes that were read as Windows-1252:
    encoding it back to cp1252 and decoding the bytes as UTF-8 succeeds
    and gives different text.
    """
    try:
        roundtripped = text.encode("cp1252").decode(ENCODING)
    except (UnicodeEncodeError, UnicodeDecodeError):
        return False
    return roundtripped != text


def strip_leading_content_type(s: str) -> str:
    """Remove exactly the leading Content-Type meta line, if present,
    and nothing else; a newline or blank line that follows is kept.
    """
    if s.startswith(CONTENT_TYPE_LINE):
        return s[len(CONTENT_TYPE_LINE):]
    return s


def has_leading_content_type(s: str) -> bool:
    return s.startswith(CONTENT_TYPE_LINE)


class Comparison(NamedTuple):
    status: str  # "in_sync" | "drift" | "suspected_mojibake"
    block_chars: int
    lbi_chars: int


def compare_block(block_content: str, lbi_content: str) -> Comparison:
    """Compare one page's block against its .lbi source. Equal content,
    equal content ignoring trailing whitespace, and equal content
    ignoring the leading Content-Type meta line count as in sync;
    otherwise the result is suspected mojibake or ordinary drift."""
    block_chars = len(block_content)
    lbi_chars = len(lbi_content)

    if block_content == lbi_content:
        return Comparison("in_sync", block_chars, lbi_chars)

    if block_content.rstrip() == lbi_content.rstrip():
        return Comparison("in_sync", block_chars, lbi_chars)

    norm_block = strip_leading_content_type(block_content).rstrip()
    norm_lbi = strip_leading_content_type(lbi_content).rstrip()
    if norm_block == norm_lbi:
        return Comparison("in_sync", block_chars, lbi_chars)

    if looks_like_mojibake(block_content):
        return Comparison("suspected_mojibake", block_chars, lbi_chars)

    return Comparison("drift", block_chars, lbi_chars)


def build_replacement(existing_block_content: str, lbi_content: str) -> str:
    """What to write into a page's block in write mode: the .lbi's
    content, with the leading Content-Type meta line added or removed to
    match the block's existing content."""
    existing_has_meta = has_leading_content_type(existing_block_content)
    lbi_has_meta = has_leading_content_type(lbi_content)

    if lbi_has_meta and not existing_has_meta:
        return strip_leading_content_type(lbi_content)
    if existing_has_meta and not lbi_has_meta:
        return CONTENT_TYPE_LINE + "\n" + lbi_content
    return lbi_content


def sync_dreamweaver_items(check_only: bool) -> dict:
    """Discover every Dreamweaver library block across testing/*.html,
    compare each to its .lbi source, and -- unless check_only -- write
    back every block found to be ordinary drift. Blocks flagged as
    suspected mojibake are not written in either mode.

    Returns a report dict.
    """
    html_pages = sorted(p for p in ROOT.glob("*.html"))

    all_blocks: list[Block] = []
    page_errors: list[str] = []
    referenced_lbi_names: set[str] = set()

    for page_path in html_pages:
        text = read_text(page_path)
        blocks, errors = find_library_blocks(text, page_path.name)
        all_blocks.extend(blocks)
        page_errors.extend(errors)
        for b in blocks:
            referenced_lbi_names.add(b.lbi_name)

    # Missing-source errors: a marker names a .lbi that does not exist on disk.
    missing_source_errors: list[str] = []
    lbi_cache: dict[str, Optional[str]] = {}
    for name in sorted(referenced_lbi_names):
        lbi_path = LIBRARY_DIR / name
        if lbi_path.exists():
            lbi_cache[name] = read_text(lbi_path)
        else:
            lbi_cache[name] = None
            missing_source_errors.append(
                f'"{name}" referenced by a marker but not found at {lbi_path}'
            )

    in_sync: list[Block] = []
    drifted: list[tuple[Block, Comparison]] = []
    mojibake: list[tuple[Block, Comparison]] = []
    skipped_missing_source: list[Block] = []
    written: list[Block] = []

    # Names of the pages with a structural error.
    pages_with_errors = {e.split(":", 1)[0] for e in page_errors}

    for block in all_blocks:
        lbi_content = lbi_cache.get(block.lbi_name)
        if lbi_content is None:
            skipped_missing_source.append(block)
            continue

        cmp = compare_block(block.content, lbi_content)
        if cmp.status == "in_sync":
            in_sync.append(block)
        elif cmp.status == "suspected_mojibake":
            mojibake.append((block, cmp))
        else:
            drifted.append((block, cmp))

    # Write mode: apply every ordinary-drift block, page by page, right-to-left by offset.
    if not check_only and drifted:
        by_page: dict[str, list[tuple[Block, Comparison]]] = {}
        for block, cmp in drifted:
            by_page.setdefault(block.page, []).append((block, cmp))

        for page_name, page_drifts in by_page.items():
            page_path = ROOT / page_name
            text = read_text(page_path)
            for block, _cmp in sorted(page_drifts, key=lambda bc: bc[0].content_start, reverse=True):
                lbi_content = lbi_cache[block.lbi_name]
                replacement = build_replacement(block.content, lbi_content)
                text = text[:block.content_start] + replacement + text[block.content_end:]
                written.append(block)
            write_text(page_path, text)

    # Orphan .lbi files: present in Library/, referenced by no marker.
    all_lbi_files = sorted(p.name for p in LIBRARY_DIR.glob("*.lbi"))
    orphans = [
        name for name in all_lbi_files
        if name not in referenced_lbi_names
    ]

    return {
        "pages_scanned": len(html_pages),
        "total_blocks": len(all_blocks),
        "in_sync": in_sync,
        "drifted": drifted,
        "mojibake": mojibake,
        "written": written,
        "page_errors": page_errors,
        "missing_source_errors": missing_source_errors,
        "skipped_missing_source": skipped_missing_source,
        "orphans": orphans,
        "referenced_lbi_names": sorted(referenced_lbi_names),
    }


def print_library_report(report: dict, check_only: bool) -> bool:
    """Prints the Dreamweaver-library-item section of the report.
    Returns True if anything ERROR-level was found (missing source,
    structural)."""
    verb_written = "Would sync" if check_only else "Synced"

    print("=" * 72)
    print("DREAMWEAVER LIBRARY ITEMS")
    print("=" * 72)
    print(f"Pages scanned: {report['pages_scanned']}")
    print(f"Library items referenced: {', '.join(report['referenced_lbi_names'])}")
    print(f"Total blocks found: {report['total_blocks']}")
    print()

    # Per-library-item breakdown.
    by_item: dict[str, dict[str, list]] = {}
    for b in report["in_sync"]:
        by_item.setdefault(b.lbi_name, {"in_sync": [], "drift": [], "mojibake": []})
        by_item[b.lbi_name]["in_sync"].append(b)
    for b, cmp in report["drifted"]:
        by_item.setdefault(b.lbi_name, {"in_sync": [], "drift": [], "mojibake": []})
        by_item[b.lbi_name]["drift"].append((b, cmp))
    for b, cmp in report["mojibake"]:
        by_item.setdefault(b.lbi_name, {"in_sync": [], "drift": [], "mojibake": []})
        by_item[b.lbi_name]["mojibake"].append((b, cmp))

    for lbi_name in sorted(by_item):
        buckets = by_item[lbi_name]
        total = len(buckets["in_sync"]) + len(buckets["drift"]) + len(buckets["mojibake"])
        print(f"-- {lbi_name} ({total} block(s)) --")
        for b in buckets["in_sync"]:
            print(f"  in sync      {b.page}")
        for b, cmp in buckets["drift"]:
            print(
                f"  DRIFT        {b.page}  "
                f"(page block: {cmp.block_chars} chars, {lbi_name}: {cmp.lbi_chars} chars, "
                f"diff: {cmp.block_chars - cmp.lbi_chars:+d} chars)"
            )
        for b, cmp in buckets["mojibake"]:
            print(
                f"  MOJIBAKE     {b.page}  "
                f"(suspected UTF-8-read-as-Windows-1252 corruption; "
                f"page block: {cmp.block_chars} chars, {lbi_name}: {cmp.lbi_chars} chars) "
                f"-- not auto-fixed, needs a human decision"
            )
        print()

    if report["skipped_missing_source"]:
        print("-- blocks referencing a missing .lbi source (skipped) --")
        for b in report["skipped_missing_source"]:
            print(f"  {b.page}: \"{b.lbi_name}\"")
        print()

    if report["orphans"]:
        print("-- orphan .lbi files (in Library/, referenced by no marker) --")
        for name in report["orphans"]:
            print(f"  {name}  (not deleted -- that is a separate decision)")
        print()

    had_errors = False

    if report["missing_source_errors"]:
        had_errors = True
        print("ERROR: library item(s) referenced but not found:", file=sys.stderr)
        for msg in report["missing_source_errors"]:
            print(f"  - {msg}", file=sys.stderr)
        print(file=sys.stderr)

    if report["page_errors"]:
        had_errors = True
        print("ERROR: structural problems in library markers:", file=sys.stderr)
        for msg in report["page_errors"]:
            print(f"  - {msg}", file=sys.stderr)
        print(file=sys.stderr)

    drift_count = len(report["drifted"])
    mojibake_count = len(report["mojibake"])
    written_count = len(report["written"])

    if check_only and drift_count > 0:
        had_errors = True

    print(
        f"{verb_written}: {drift_count} drifted block(s)"
        + ("" if check_only else f" ({written_count} written)")
    )
    print(f"Suspected mojibake: {mojibake_count} block(s) -- never auto-synced")
    print(f"In sync: {len(report['in_sync'])} block(s)")
    print()

    return had_errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check",
        action="store_true",
        help="Report what would change without writing any file.",
    )
    args = parser.parse_args()

    library_report = sync_dreamweaver_items(args.check)

    had_library_errors = print_library_report(library_report, args.check)

    if had_library_errors:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
