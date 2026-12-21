#!/usr/bin/env python3
"""Lay out a Microsoft Store (MSIX) package around the built Windows app.

    msix.py <built exe> <layout folder>

Run from apps/readest-app after prepare_desktop.py. `makeappx pack` turns the
folder into the package. It is not signed here: the Store signs it, and
Windows will not install it from a download.

The identity must match Partner Center (Product identity) before uploading:
MSIX_IDENTITY_NAME, MSIX_PUBLISHER and MSIX_PUBLISHER_NAME. The Store also
wants MSIX_DISPLAY_NAME to be a name reserved for the product.
"""

import json
import os
import re
import shutil
import sys
from pathlib import Path
from xml.sax.saxutils import quoteattr

NAME = os.environ.get("STORE_APP_NAME") or "BookCubby"


def store_version(version: str, ref: str) -> str:
    """The Store wants a.b.c.0 with a above zero: 0.12.21-rc4 is 12.21.4.0.

    A final release is 99 in the third place, so it updates its candidates.
    Anything that is not a release tag is 0 there, below all of them.
    """
    major, minor, patch = (int(p) for p in version.split("-")[0].split("."))
    tag = re.fullmatch(r"bookcubby-[\d.]+(?:-rc(\d+))?", ref)
    build = int(tag[1] or 99) if tag else 0
    return f"{major * 100 + minor}.{patch}.{build}.0"


def manifest(conf: dict, env: dict) -> str:
    package_version = json.loads(Path("package.json").read_text(encoding="utf-8"))["version"]
    exe = conf["mainBinaryName"] + ".exe"
    types = sorted(
        {ext for entry in conf["bundle"]["fileAssociations"] for ext in entry["ext"]}
    )
    file_types = "".join(f"<uap:FileType>.{ext}</uap:FileType>" for ext in types)
    # Windows accepts protocol names of up to 39 characters.
    protocols = "".join(
        f'<uap:Extension Category="windows.protocol">'
        f"<uap:Protocol Name={quoteattr(s.lower())}/></uap:Extension>"
        for s in conf["plugins"]["deep-link"]["desktop"]["schemes"]
        if len(s) <= 39
    )
    identity = quoteattr(env.get("MSIX_IDENTITY_NAME") or f"Test.{NAME}")
    publisher = quoteattr(env.get("MSIX_PUBLISHER") or "CN=Test")
    publisher_name = env.get("MSIX_PUBLISHER_NAME") or "Test"
    display_name = env.get("MSIX_DISPLAY_NAME") or NAME
    version = store_version(package_version, env.get("GITHUB_REF_NAME", ""))
    return f"""<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap3="http://schemas.microsoft.com/appx/manifest/uap/windows10/3"
  xmlns:desktop="http://schemas.microsoft.com/appx/manifest/desktop/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap uap3 desktop rescap">
  <Identity Name={identity} Publisher={publisher} Version="{version}" ProcessorArchitecture="x64"/>
  <Properties>
    <DisplayName>{display_name}</DisplayName>
    <PublisherDisplayName>{publisher_name}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0"/>
  </Dependencies>
  <Resources><Resource Language="en-us"/></Resources>
  <Applications>
    <Application Id="App" Executable="{exe}" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="{display_name}" Description="E-book reader"
        BackgroundColor="transparent"
        Square150x150Logo="Assets\\Square150x150Logo.png"
        Square44x44Logo="Assets\\Square44x44Logo.png"/>
      <Extensions>
        <uap:Extension Category="windows.fileTypeAssociation">
          <uap3:FileTypeAssociation Name="books" Parameters="&quot;%1&quot;">
            <uap:SupportedFileTypes>{file_types}</uap:SupportedFileTypes>
          </uap3:FileTypeAssociation>
        </uap:Extension>
        {protocols}
        <uap3:Extension Category="windows.appExecutionAlias" Executable="{exe}" EntryPoint="Windows.FullTrustApplication">
          <uap3:AppExecutionAlias><desktop:ExecutionAlias Alias="{exe}"/></uap3:AppExecutionAlias>
        </uap3:Extension>
        <!-- Off until the person turns it on under Settings, Apps, Startup. -->
        <desktop:Extension Category="windows.startupTask" Executable="{exe}" EntryPoint="Windows.FullTrustApplication">
          <desktop:StartupTask TaskId="Startup" Enabled="false" DisplayName={quoteattr(display_name)}/>
        </desktop:Extension>
      </Extensions>
    </Application>
  </Applications>
  <Capabilities><rescap:Capability Name="runFullTrust"/></Capabilities>
</Package>
"""


def main() -> None:
    exe, layout = Path(sys.argv[1]), Path(sys.argv[2])
    conf = json.loads(Path("src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    (layout / "Assets").mkdir(parents=True, exist_ok=True)
    shutil.copy(exe, layout / (conf["mainBinaryName"] + ".exe"))
    for logo in ("StoreLogo", "Square150x150Logo", "Square44x44Logo"):
        shutil.copy(Path("src-tauri/icons") / f"{logo}.png", layout / "Assets")
    (layout / "AppxManifest.xml").write_text(
        manifest(conf, dict(os.environ)), encoding="utf-8"
    )


if __name__ == "__main__":
    main()
