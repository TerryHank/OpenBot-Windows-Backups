### Changed

- You can show or copy an API key as you enter it. For a saved local provider or custom endpoint, confirm the action in the desktop window. The saved key stays out of the renderer.

- After setup, the loading screen fades as soon as the workspace is ready. The first search can start immediately when you paste a phrase.
- An assigned provider can start while the preferred provider connects. OpenBot reads each model version once when it sorts the catalog.

- On the local computer, Provider Settings can show recently connected providers while it checks their current status.
- Model lists can update as each provider replies. A ready provider can accept work while other providers start.
- Saving an endpoint confirms the write while OpenBot reloads the affected models of a running provider in the background.
- Storage statistics read small groups of conversations. GitHub repository lists can load two pages at a time.

### Fixed

- A turn can end if an ACP process stops answering and does not accept a cancel request.
- A failed endpoint check keeps the last list and offers a retry. Changing servers clears that list.
- In Natural mode, a direct chat shows ordinary reply text as it arrives. It does not wait for the last part of the answer.
- Pi reads a large reply without scanning the same bytes again. A slow queue reply no longer prevents OpenBot from sending the stop command.
- Concurrent model list requests can share a read when the provider and timeout match.
- When a custom endpoint rejects its credentials, the chat identifies the endpoint and avoids a refresh of all provider connections.
