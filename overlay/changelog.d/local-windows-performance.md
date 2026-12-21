### Changed

- OpenBot reads skill files in small groups and reuses descriptions when the files have not changed. The local Windows build uses a Rust reader for simple skill descriptions.

### Fixed

- Ordinary files in a workspace skill folder could hide skills from the list.
- Short searches and searches during index creation could show replies that were still in progress.
- Search could miss uppercase accented and Cyrillic text. A phrase that started with emoji could also miss the search index.
- Opening agent settings could start a provider and show a connection error even when that provider had no session options.
