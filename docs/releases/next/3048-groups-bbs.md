## Desktop groups become boards of topics (#3048)

Manifest entry `desktop-groups-bbs` covers the desktop side of retiring the Rooms group chat (code kept at tag `archive/rooms`).

- **Bridge version 31.** The `room.*` methods are gone; the renderer uses `group.list`, `group.view`, `group.save`, `group.archive`, `group.topic`, `group.post`, `group.pinTopic` and `group.archiveTopic`. `group.save` takes a name and an announcement only. `group.post` takes the renderer's action id (reused on retry), the text, the Bots it calls, and a `groupId` for a new topic or a `topicId` for a follow-up.
- **Host store schema 18.** Export any room data you need and take a snapshot with the previous app before upgrading. The Host refuses v0.52.0 schema 15 and pre-release schema 16 stores without changing them. Use **Start fresh** to initialize a separate store. There is no in-place migration.
- **How a topic runs.** Each called Bot gets the post as an owner input on its `main`, which only splits and dispatches. A `main` Turn for a topic reads only that topic's earlier Turns, and other `main` Turns read none of a topic's. A Bot calls another by writing `@Name` in its reply, at most twice per owner post.
