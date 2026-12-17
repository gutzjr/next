# 603 — Ship Git with the Windows app (libraos/next#603)

First part: the Windows installer carries the official PortableGit of Git for Windows, still packed, pinned by version and SHA-256 in one place. The packager refuses a missing or altered archive, and checks it again in the packaged app. Git's licence and where to get its source are in the app's licence list. Unpacking it at server start, putting it on the path of the server, agents and terminal, and making project creation wait for it are still to do.

PortableGit is staged as `portable-git/PortableGit.7z.sfx`, not `.exe`: electron-builder signs every `.exe` among the extra resources, which would replace the Git for Windows maintainer's signature and change the pinned bytes. It adds one file to the Windows payload.

Installer size (PortableGit 2.56.1.2 x64): 70 MB more, packed; to be measured on the next Windows release build and written here.

Ours (no upstream counterpart):

- `apps/server/src/agentd/portableGit.json` — the pin: version, release, asset name, URL and SHA-256 for x64 and arm64.
- `agentd/scripts/build-desktop.sh` — downloads the pinned PortableGit for a Windows build (`AGENTD_PORTABLE_GIT_DIR` overrides).
- `third-party-licenses/spdx/v3.28.0/GPL-2.0-only.json` — the GPL text for the licence list (`vp run licenses:sync`).

Upstream files:

- `scripts/build-desktop-artifact.ts` — stages PortableGit for Windows, ships it as an extra resource, and validates it in the packaged payload.
- `scripts/build-desktop-artifact.test.ts` — a missing or altered PortableGit fails the build.
- `third-party-licenses.config.json` — the Git for Windows notice.
