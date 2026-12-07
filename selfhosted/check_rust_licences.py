#!/usr/bin/env python3
"""List the licences of the Rust dependencies and fail on one the app cannot use.

BookCubby is AGPL-3.0. A dependency is fine when at least one of the licences it
offers is on the allow-list below. GPL-2.0-only, a proprietary licence and the
like are not. A crate with no licence field is reported but does not fail the
check: a person has to look at it.

Reads `cargo metadata` JSON from stdin, or runs it when stdin is a terminal.
"""
import json
import re
import subprocess
import sys

ALLOWED = {
    "0BSD", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "BSD-2-Clause",
    "BSD-3-Clause", "BSL-1.0", "CC0-1.0", "ISC", "MIT", "MIT-0", "MPL-2.0",
    "Unicode-3.0", "Unicode-DFS-2016", "Unlicense", "Zlib", "OpenSSL",
    "CDLA-Permissive-2.0", "NCSA",
    # Copyleft that is compatible with AGPL-3.0.
    "AGPL-3.0", "AGPL-3.0-only", "AGPL-3.0-or-later", "GPL-3.0", "GPL-3.0-only",
    "GPL-3.0-or-later", "LGPL-2.1", "LGPL-2.1-only", "LGPL-2.1-or-later",
    "LGPL-3.0", "LGPL-3.0-only", "LGPL-3.0-or-later",
}


def alternatives(expression):
    """Split an SPDX expression into its OR branches, each a list of AND terms."""
    text = expression.replace("(", " ").replace(")", " ").replace("/", " OR ")
    branches = []
    for branch in re.split(r"\s+OR\s+", text.strip()):
        terms = [t.strip() for t in re.split(r"\s+AND\s+", branch) if t.strip()]
        if terms:
            branches.append(terms)
    return branches


def usable(expression):
    return any(all(term in ALLOWED for term in branch) for branch in alternatives(expression))


def main():
    raw = sys.stdin.read() if not sys.stdin.isatty() else subprocess.check_output(
        ["cargo", "metadata", "--locked", "--format-version", "1"], text=True
    )
    if not raw.strip():
        print("cargo metadata printed nothing; see its error above", file=sys.stderr)
        return 2
    meta = json.loads(raw)
    workspace = set(meta.get("workspace_members", []))
    by_licence, missing, bad = {}, [], []
    for pkg in meta["packages"]:
        if pkg["id"] in workspace:
            continue
        lic = (pkg.get("license") or "").strip()
        label = f'{pkg["name"]} {pkg["version"]}'
        if not lic:
            missing.append(label)
            continue
        by_licence.setdefault(lic, []).append(label)
        if not usable(lic):
            bad.append(f"{label}: {lic}")

    lines = ["## Rust dependency licences", ""]
    lines.append(f"{sum(len(v) for v in by_licence.values()) + len(missing)} packages.")
    lines.append("")
    lines.append("| Licence | Packages |")
    lines.append("| --- | --- |")
    for lic, pkgs in sorted(by_licence.items(), key=lambda kv: -len(kv[1])):
        lines.append(f"| {lic} | {len(pkgs)} |")
    if missing:
        lines += ["", "No licence field (check by hand): " + ", ".join(sorted(missing))]
    if bad:
        lines += ["", "**Not allowed:**"] + [f"- {b}" for b in sorted(bad)]
    print("\n".join(lines))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
