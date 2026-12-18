# OpenBot 9.0.1 Windows rollback archives

Private recovery files for TerryHank. The base is openbot-hub/openbot at commit 5a03cdbc241b8edcf4df6d3316796f5656bc5923. These archives use the original OpenBot license.

The folders in the archives are relative to the existing installation. The first two snapshots contain only the available main process and MCP files from December 17. The third snapshot predates the Rust change. The fourth snapshot contains the installed files from the first Rust update. The source overlay contains the local changes for that fourth snapshot. Apply it to the base commit in a separate folder. The pre-Rust source archive contains the nine earlier files reconstructed from the base and the retained local provider and search changes.

Confirm the archive hash with manifest.json and the extracted file hashes with SHA256.json. Quit the app before you restore a main process. Restore a single matching snapshot. Keep your current profile.path, user profile and SQLite files in place. These files contain no personal workspace backup. They require the existing runtime and installed dependencies.

The responsiveness archive contains the Windows launcher and main process after the tool startup and message buffer fixes. Apply its source delta over the skill-rust source overlay.
