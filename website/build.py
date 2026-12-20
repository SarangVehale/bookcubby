#!/usr/bin/env python3
"""Builds the project site into website/_site. Standard library only."""
import html
import pathlib
import re
import shutil

ROOT = pathlib.Path(__file__).parent
OUT = ROOT / "_site"
REPO = "https://github.com/SarangVehale/bookcubby"
VERSION = "0.12.21-rc3"
TAG = f"bookcubby-{VERSION}"
RELEASE = f"{REPO}/releases/tag/{TAG}"
ASSET = f"{REPO}/releases/download/{TAG}"
VARS = {
    "repo": REPO,
    "version": VERSION,
    "release": RELEASE,
    "apk": f"{ASSET}/BookCubby_{VERSION}_android.apk",
    "appimage": f"{ASSET}/BookCubby_{VERSION}_amd64.AppImage",
    "deb": f"{ASSET}/BookCubby_{VERSION}_amd64.deb",
    "exe": f"{ASSET}/BookCubby_{VERSION}_x64-setup.exe",
    "dmg": f"{ASSET}/BookCubby_{VERSION}_universal.dmg",
    "sums": f"{ASSET}/SHA256SUMS.txt",
}

TOP = [("download.html", "Download"), ("walkthrough.html", "Docs")]

DOCS = [
    ("Start here", [("walkthrough.html", "A first tour"),
                    ("getting-started.html", "Install on Android"),
                    ("install-linux.html", "Install on Linux"),
                    ("install-windows-macos.html", "Install on Windows and macOS"),
                    ("build.html", "Build from source")]),
    ("Using BookCubby", [("library.html", "Adding books"),
                         ("reading.html", "Reading and appearance"),
                         ("notes.html", "Highlights and notes"),
                         ("read-aloud.html", "Read aloud"),
                         ("catalogues.html", "Catalogues"),
                         ("shortcuts.html", "Keyboard shortcuts")]),
    ("Sync and backup", [("sync.html", "Between your devices"),
                         ("server.html", "Your own server"),
                         ("backup.html", "Backup and restore"),
                         ("troubleshooting.html", "Troubleshooting")]),
    ("Reference", [("devices.html", "Platforms and devices"),
                   ("releases.html", "Release notes"),
                   ("faq.html", "Questions"),
                   ("privacy.html", "Privacy")]),
]
ORDER = [page for _, items in DOCS for page in items]

FOOTER = [
    ("Product", [("index.html#features", "Features"), ("index.html#sync", "Sync"),
                 ("download.html", "Download"), ("devices.html", "Platforms and devices"),
                 ("releases.html", "Release notes")]),
    ("Documentation", [("walkthrough.html", "A first tour"), ("getting-started.html", "Install"),
                       ("sync.html", "Sync your devices"), ("server.html", "Your own server"),
                       ("troubleshooting.html", "Troubleshooting")]),
    ("Project", [(REPO, "Source code"), (f"{REPO}/issues", "Report a bug"),
                 ("build.html", "Build from source"), (f"{REPO}/blob/bookcubby/LICENSE", "AGPL-3.0 licence")]),
    ("Trust", [("privacy.html", "Privacy"),
               (f"{REPO}/blob/bookcubby/selfhosted/SECURITY-AUDIT.md", "Security audit"),
               (f"{REPO}/security/advisories/new", "Report a vulnerability")]),
]


def link(href, label, current=False):
    mark = ' aria-current="page"' if current else ""
    return f'<a href="{href}"{mark}>{label}</a>'


def header(name, is_doc):
    nav = "".join(
        link(href, label, label == "Docs" and is_doc and name != "download.html"
             or href == name)
        for href, label in TOP
    )
    return f"""<a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="bar">
  <a class="brand" href="index.html"><img src="assets/icon.svg" alt="" width="28" height="28">BookCubby</a>
  <nav aria-label="Main">{nav}<a href="{REPO}">Source</a></nav>
  <label class="switch eink-switch" hidden>E-ink<input type="checkbox" role="switch" id="eink"><span></span></label>
</div></header>
"""


def footer():
    cols = "".join(
        f"<div><h2>{title}</h2>" + "".join(link(h, l) for h, l in items) + "</div>"
        for title, items in FOOTER
    )
    return f"""<footer><div class="cols">{cols}</div>
  <p class="legal">BookCubby is free software under the AGPL-3.0 licence. It is an independent fork of
  <a href="https://github.com/readest/readest">Readest</a> and is not affiliated with or endorsed by the Readest project.
  Screenshots and the sample page show public-domain books. The interface type is Inter
  (<a href="assets/fonts/OFL.txt">SIL Open Font License</a>).</p>
</footer>
<script src="assets/site.js"></script>
</body>
</html>
"""


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", html.unescape(re.sub("<[^>]+>", "", text)).lower()).strip("-")


def doc_shell(name, body):
    """Wraps a documentation page: sidebar, breadcrumbs, contents, previous and next."""
    group = next(g for g, items in DOCS if name in dict(items))
    title = dict(ORDER)[name]
    side = "".join(
        f"<p>{g}</p><ul>" + "".join(f"<li>{link(h, l, h == name)}</li>" for h, l in items) + "</ul>"
        for g, items in DOCS
    )
    heads = []

    def anchor(match):
        ident = slug(match.group(1))
        heads.append((ident, re.sub("<[^>]+>", "", match.group(1))))
        return f'<h2 id="{ident}"><a href="#{ident}">{match.group(1)}</a></h2>'

    body = re.sub(r"<h2>(.*?)</h2>", anchor, body)
    toc = ""
    if len(heads) > 1:
        toc = ('<aside class="toc" aria-label="On this page"><p>On this page</p><ul>'
               + "".join(f'<li><a href="#{i}">{t}</a></li>' for i, t in heads) + "</ul></aside>")
    at = [h for h, _ in ORDER].index(name)
    pager = '<nav class="pager" aria-label="Previous and next">'
    if at:
        pager += f'<a class="prev" href="{ORDER[at - 1][0]}"><span>Previous</span>{ORDER[at - 1][1]}</a>'
    if at + 1 < len(ORDER):
        pager += f'<a class="next" href="{ORDER[at + 1][0]}"><span>Next</span>{ORDER[at + 1][1]}</a>'
    pager += "</nav>"
    return f"""<div class="docs">
<details class="side" id="side"><summary>Documentation menu</summary><nav aria-label="Documentation">{side}</nav></details>
<main id="main">
<p class="crumbs"><a href="walkthrough.html">Docs</a> / {group} / {title}</p>
{body}
<p class="edit"><a href="{REPO}/edit/bookcubby/website/pages/{name}">Edit this page on GitHub</a></p>
{pager}
</main>
{toc}
</div>
"""


def build():
    shutil.rmtree(OUT, ignore_errors=True)
    shutil.copytree(ROOT / "assets", OUT / "assets")
    for source in sorted((ROOT / "pages").glob("*.html")):
        text = source.read_text(encoding="utf-8")
        meta = dict(re.findall(r"^<!--\s*(\w+):\s*(.*?)\s*-->$", text, re.M))
        body = re.sub(r"^<!--\s*\w+:.*?-->\n", "", text, flags=re.M)
        for key, value in VARS.items():
            body = body.replace("{" + key + "}", value)
        name = source.name
        is_doc = name in dict(ORDER)
        main = doc_shell(name, body) if is_doc else f'<main id="main" class="{meta.get("kind", "wide")}">\n{body}</main>\n'
        # The bookmark ribbon belongs to the home page alone.
        home = name == "index.html"
        ribbon_css = '\n<link rel="stylesheet" href="assets/ribbon.css">' if home else ""
        tail = footer()
        if home:
            tail = tail.replace("</body>", '<script src="assets/ribbon.js"></script>\n</body>')
        page = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'self'; font-src 'self'; script-src 'self'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>{meta["title"]}</title>
<meta name="description" content="{meta["description"]}">
<link rel="icon" href="assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="assets/site.css">{ribbon_css}
</head>
<body>
"""
        (OUT / name).write_text(page + header(name, is_doc) + main + tail, encoding="utf-8")
    check()


def check():
    """Fails the build on a link, image or anchor that leads nowhere."""
    missing = []
    for page in OUT.glob("*.html"):
        for target in re.findall(r'(?:href|src|srcset)="([^"]+)"', page.read_text(encoding="utf-8")):
            if target.startswith(("https://", "mailto:")):
                continue
            path, _, frag = target.partition("#")
            file = OUT / path if path else page
            if not file.is_file():
                missing.append(f"{page.name}: {target}")
            elif frag and f'id="{frag}"' not in file.read_text(encoding="utf-8"):
                missing.append(f"{page.name}: missing anchor {target}")
    unlisted = [n for n, _ in ORDER if not (OUT / n).is_file()]
    if missing or unlisted:
        raise SystemExit("Broken links:\n" + "\n".join(missing + unlisted))
    print(f"Built {len(list(OUT.glob('*.html')))} pages into {OUT}")


if __name__ == "__main__":
    build()
