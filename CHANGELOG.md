# Changelog

## 1.2.4.0

- Restore autocomplete in Add tags when Jellyfin's legacy filter returns no tags.
- Highlight matches after a brief typing pause and show exact matches and prefixes first.

## 1.2.3.0

- Show poster rows by media type when you start a search with tags, including in KefinTweaks.
- Keep tags selected when switching between browsing posters and filtering text search results.

## 1.2.2.0

- Move Manage tags from Home to the administrator's profile menu.
- Combine tag removal scope, affected titles and confirmation on one screen.
- Filter existing Jellyfin and KefinTweaks search cards in place and restore tag criteria from search URLs.

## 1.2.1.0

- Restore Manage tags and bulk editing on servers using the newer user enumeration API. Keep parental-control checks in place.
- Move Find by tags to the avatar menu or the user settings page.
- Filter Search by tag combinations, alone or alongside a text query. Add a separate Search page setting.
- Distinguish server errors from permission failures when loading a library.

## 1.2.0.0

- Add include/exclude searches, saved combinations, and personalized home rows.
- Add smart suggestions, keyboard autocomplete, comma help and inline editing.
- Add an administrator tag directory with exact removal, rename, merge, duplicate detection and bulk selection.
- Preview and undo edits, protect parental-control tags and configure features independently.

## 1.1.0.0

- Add a native plugin settings page.
- Add an optional home-page row showing the 12 tags used by the most visible items; disabled by default.
- Count tags against each signed-in user's accessible libraries and link tags to Jellyfin's filtered item list.

## 1.0.0.0

- Convert the standalone tag script into an installable Jellyfin 10.11 server plugin.
- Load the editor automatically in the web client without modifying files on disk.
- Provide administrator-only tag endpoints that preserve unrelated metadata.
- Detect stale edits, deduplicate tags, and retain edits when saving fails.
- Support tag suggestions, keyboard navigation, cancellation, and repeated editing.
- Add release archives, checksums, a repository manifest, and GitHub release automation.
