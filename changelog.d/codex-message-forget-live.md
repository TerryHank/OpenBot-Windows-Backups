The local MCP connection can delete its own message in a task with `delete_task_message`. It uses the normal application deletion service and request journal. A retained receipt from the same task can be used for the next message.

The tool requires the existing chat grant and a task reference owned by the current connection. It cannot delete assistant messages, another connection's messages, main chat messages or messages from another task. It adds no listener, credential or grant.

Deletion checks the sender in the stored delivery when a cached task message omits its sender field. The delivery must belong to the same agent and task.
