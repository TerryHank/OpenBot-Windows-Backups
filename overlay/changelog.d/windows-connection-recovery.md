### Fixed

- Concurrent reads of GitHub repositories now share the request. OpenBot discards late results when the account disconnects.
- A read of the GitHub API can now recover from a proxy or network change. OpenBot reloads the session proxy settings once and keeps the original request deadline.
- The local Windows launcher checks for an inactive local proxy when Clash Verge is enabled. It can use the active Clash Verge port for command-line tools without changing Windows settings.

### Changed

- The local Windows build can record a limited set of stack samples when its main process stops responding. The samples stay in the local log directory.
