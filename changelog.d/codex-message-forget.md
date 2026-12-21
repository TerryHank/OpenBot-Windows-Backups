Deleting a message now invalidates its provider context and cached handoff data. The next turn uses the remaining chat in a new provider session. Deletion also removes chat summaries and automatic memories from the affected turn and its next memory review. Other messages and manually saved memories stay in place. A deletion that fails its database transaction keeps the original context.

An active turn can finish, but the app does not save new memories from its old context.
