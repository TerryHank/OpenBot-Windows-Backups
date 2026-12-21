### Changed

- OpenBot reads large tool replies in blocks. It no longer copies all earlier data each time it receives a block.
- OpenCode gets the built-in tools first. After it starts to connect, OpenBot can prepare the next two local tool servers while the current server starts.

### Fixed

- Opening an OpenCode chat could fail while the service was still starting. OpenBot now tries once more when the service explicitly reports this condition.
- A chat with many tools could read the provider configuration once for each server and delay other work. It now reads the settings once per set of new servers.
- A tool process that closed more than one stream could complete the same shutdown step twice.
