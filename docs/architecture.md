# Architecture and data ownership

## Deployment

FastAPI serves the production React application and local JSON API. Python’s filesystem layer is the source of truth. SQLite FTS5 indexes prose and metadata on demand. With no cloud settings configured, the browser loads fonts, scripts, and styles locally and the server makes no network requests. Loopback is the default binding. The app trusts the request host only when configured and checks browser origins for writes.

## Library format

| Path inside the library | Purpose |
| --- | --- |
| `universes/<universe-id>/universe.json` | Portable schema version, node IDs and parents, sibling order, category templates, facts and scene metadata, relationship records |
| `universes/<universe-id>/text/<item-id>.md` | Authoritative prose and long-form notes |
| `universes/<universe-id>/assets/` | Uploaded images and attachments |
| `universes/<universe-id>/imports/original/` | Original import files as available from the source |
| `universes/<universe-id>/history/<item-id>/` | Markdown copies with adjacent JSON snapshot metadata |
| `backups/<universe-id>/` | Dated portable ZIP archives with the `.tiroma` extension |
| `cache/` | Disposable SQLite index, local file locks, Drive copy status |

The library defaults to the OS application-data directory. Set `TIROMA_HOME` or pass `--home` to choose another location. Use one live copy per universe. The library may sit in a private version-control repository if the author chooses. Keep the application’s public Git repository separate from author data.

## IDs and relationships

The universe and each item receive a UUID. A hierarchy change updates the single versioned JSON manifest and preserves item IDs. Book outlines and encyclopedia entries are scoped to a universe. Category names index their custom-field templates. Explicit links store an entity UUID in `[[uuid]]` or `[[uuid|display text]]`. A link with no custom display text follows an entity rename. Name and alias matching is case-insensitive. Ambiguous matches require a selection before they become backlinks. Imported external IDs and unknown fields remain in the original metadata.

## Writes and recovery

Prose saves carry the SHA-256 digest of the bytes the editor last received. If the file on disk differs, the API returns both the version token and the current Markdown. Replacing it through the conflict dialog first creates a snapshot. Choosing the disk version saves a named recovery snapshot of the browser draft. The editor keeps pending drafts in browser storage when available. Markdown and JSON writes use a same-folder temporary file, file sync, and atomic replacement. A per-universe lock serializes writes from multiple server requests and app processes sharing the same local library. External editors and cloud agents do not participate in this lock, so use a local disk for the active library.

An import is assembled in a separate directory and published by renaming it into the library. Archives are complete files before they are mirrored or uploaded. Restoring an archive creates another universe ID while retaining item IDs within that copy. Restore is available even after the SQLite cache is deleted. This release has no retention cutoff on backups, so the owner can keep as many dated versions as desired.

## Search and schema evolution

The manifest carries its own format version. The first SQLite migration lives in `studio/migrations/001.sql` and uses `PRAGMA user_version`. Indexed text is refreshed from authoritative files before a search query; the cache can be discarded between app versions. Future changes can add ordered SQLite migrations and explicit portable-manifest migrations independently.

## Scope of external communication

Without a user action or startup destination, Studio works offline. Remote images in prose are blocked. On desktop, the manual connection uses rclone with the drive.file scope. Each connection has its own private configuration under the user's configuration directory, outside the universe and its portable backups. Studio records the upload result and available folder ID in its disposable cache. The manual operation creates a fresh archive under the universe lock before uploading that archive with an immutable destination and a checksum check. Drive failures leave the local archive intact.

The optional startup destination uses an independently configured rclone remote. It copies archives for all universes while running. A startup mirror simply writes archive copies to the configured filesystem location.

The [Android app](../android/README.md) calls the same Python routes inside the app, without listening on a network port. Users choose an external provider with the Android document picker when importing or saving a copy. A provider may finish its upload later. A restored copy always gets a new universe ID. The app has no automatic cross-device merge.
