#!/usr/bin/env python3
"""Builds the project site into website/_site. Standard library only."""
import pathlib
import re
import shutil

ROOT = pathlib.Path(__file__).parent
OUT = ROOT / "_site"
REPO = "https://github.com/SarangVehale/bookcubby"
NAV = [
    ("getting-started.html", "Get started"),
    ("walkthrough.html", "Walkthrough"),
    ("sync.html", "Sync"),
    ("devices.html", "Devices"),
    ("faq.html", "FAQ"),
]

HEAD = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>{title}</title>
<meta name="description" content="{description}">
<link rel="icon" href="assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/site.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
  <a class="brand" href="index.html"><img src="assets/icon.svg" alt="" width="32" height="32">BookCubby</a>
  <nav aria-label="Main">{nav}<a href="{repo}">Source</a></nav>
</header>
<main id="main" class="{kind}">
"""

FOOT = """</main>
<footer>
  <div class="cols">
    <div><h2>Product</h2><a href="index.html">Overview</a><a href="devices.html">Platforms and devices</a><a href="getting-started.html">Get started</a><a href="walkthrough.html">Walkthrough</a></div>
    <div><h2>Guides</h2><a href="sync.html">Syncing your devices</a><a href="server.html">Your own server</a><a href="faq.html">FAQ</a></div>
    <div><h2>Project</h2><a href="{repo}">Source code</a><a href="{repo}/blob/bookcubby/LICENSE">AGPL-3.0 licence</a><a href="{repo}/blob/bookcubby/selfhosted/SECURITY-AUDIT.md">Security audit</a></div>
    <div><h2>Trust</h2><a href="privacy.html">Privacy</a><a href="{repo}/security/advisories/new">Report a vulnerability</a></div>
  </div>
  <p>BookCubby is an independent fork of <a href="https://github.com/readest/readest">Readest</a>. It is not affiliated with or endorsed by the Readest project. Screenshots show public-domain books.</p>
</footer>
</body>
</html>
"""


def build():
    shutil.rmtree(OUT, ignore_errors=True)
    shutil.copytree(ROOT / "assets", OUT / "assets")
    for source in sorted((ROOT / "pages").glob("*.html")):
        text = source.read_text(encoding="utf-8")
        meta = dict(re.findall(r"^<!--\s*(\w+):\s*(.*?)\s*-->$", text, re.M))
        nav = "".join(
            '<a href="{}"{}>{}</a>'.format(
                href, ' aria-current="page"' if href == source.name else "", label
            )
            for href, label in NAV
        )
        head = HEAD.format(
            title=meta["title"],
            description=meta["description"],
            nav=nav,
            repo=REPO,
            kind=meta.get("kind", "doc"),
        )
        body = text.replace("{repo}", REPO)
        (OUT / source.name).write_text(head + body + FOOT.format(repo=REPO), encoding="utf-8")
    check()


def check():
    """Fails the build on a link or image that points at a file that is not there."""
    missing = []
    for page in OUT.glob("*.html"):
        for target in re.findall(r'(?:href|src)="([^"]+)"', page.read_text(encoding="utf-8")):
            if target.startswith(("https://", "#", "mailto:")):
                continue
            if not (OUT / target.split("#")[0]).is_file():
                missing.append(f"{page.name}: {target}")
    if missing:
        raise SystemExit("Broken links:\n" + "\n".join(missing))
    print(f"Built {len(list(OUT.glob('*.html')))} pages into {OUT}")


if __name__ == "__main__":
    build()
