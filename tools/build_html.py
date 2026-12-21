#!/usr/bin/env python3
"""Builds the single-file OpenChart terminal HTML by inlining web/engine.js into
web/terminal.src.html, writing both crates/server/src/assets/terminal.html (compiled into
the native Rattle binary) and docs/index.html (GitHub Pages live demo)."""
from pathlib import Path

root = Path(__file__).resolve().parent.parent
src = (root / "web" / "terminal.src.html").read_text(encoding="utf-8")
engine = (root / "web" / "engine.js").read_text(encoding="utf-8")
marker = "<script>/*ENGINE*/</script>"
assert src.count(marker) == 1, "web/terminal.src.html must contain the engine marker exactly once"
page = src.replace(marker, "<script>\n" + engine + "\n</script>")

for rel in ("crates/server/src/assets/terminal.html", "docs/index.html"):
    out = root / rel
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(page, encoding="utf-8")
    size_kb = len(page.encode("utf-8")) / 1024.0
    print(f"wrote {rel} ({size_kb:.1f} KB)")

# Publish the separate, read-only UAE market dashboard alongside the GitHub Pages demo.
for rel in ("docs/uae.html", "docs/uae-market-data.js", "docs/uae-market-calendar.js"):
    source = root / ("web/uae.html" if rel.endswith(".html") else "web/uae-market-data.js" if rel.endswith("data.js") else "web/uae-market-calendar.js")
    out = root / rel
    out.write_text(source.read_text(encoding="utf-8"), encoding="utf-8")
    print(f"copied {rel}")

