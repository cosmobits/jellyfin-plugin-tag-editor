# Jellyfin Tag Toolkit

An installable Jellyfin server plugin by **cosmobits**. Search, organize, and edit tags for movies, videos, music videos, series, episodes, and music albums in Jellyfin Web.

The plugin loads its own web UI automatically. It does not require a JavaScript injector, edits to `index.html`, or writable web client files. Tag changes use an administrator-only endpoint that updates tags without submitting the rest of the item's metadata. If another tag editor saved changes while your dialog was open, your save is rejected so their changes are not overwritten.

## Using Tag Toolkit

Go to **Dashboard → Plugins → Tag Toolkit → Settings** and refresh Jellyfin Web after saving. Search, smart suggestions, tag management and bulk editing are enabled by default. Each can be disabled independently. Home rows are opt-in.

- **Find by tags** is in the profile dropdown. On clients where the avatar opens Settings, look just below Profile. Use + to include, − to exclude, then choose **Match all** or **Match any**. Exclusions always win. Name a search to save and reopen it. Settings control the default match mode, saved searches and page size.
- **Filter by tags** narrows the cards already returned by the active search provider. The cards keep their order, artwork and actions. Only loaded results can be filtered. With no text, matching titles appear as poster rows by media type. Clear the text to return to those rows while keeping your tags. **Clear tags** restores the original results without clearing your text. Disable this control separately under **Advanced tag combinations**.
- Copy the search URL to reopen a filtered search. Both `#/search` and `#/search.html` work. For example, `#/search.html?query=party&type=videos&tag=Comedy&excludeTag=Horror` includes Comedy and excludes Horror. Repeat `tag` and set `tagMatch=all` or `tagMatch=any` to combine tags. Tag names are visible in the link.
- **Tag autocomplete** shows up to eight existing library tags after a brief pause in typing. Exact matches and names starting with your text appear first. Click a match or use the arrow keys and Enter. You can still enter a new tag with a comma or Enter.
- **Suggested tags** appear in the item editor. Shared tags carry three times the weight of shared genres. Choose whether to include genres and recent additions, and set a suggestion limit. Turning off smart suggestions leaves autocomplete available.
- **Home rows** include popular, favorite, recently added, trending and random tags. Choose which to display and set limits, minimum usage, count visibility and exclusions. Use **Choose favorites** on Home to pin tags. Recent tags rank by number of newly added items within the configured period. Trending compares tag counts in two consecutive groups of videos sorted by the user's last play date. Row badges show total visible item counts.
- Favorites, recent tag choices and saved searches are scoped to this browser, server and account. Clearing site data removes them.
- The search and administration dialogs load the signed-in user's supported titles and tags on demand. Large libraries can take longer to load. Home rows and smart recommendations are calculated on the server.

### Managing tags as an administrator

Open **Profile menu → Manage tags**. On clients where the avatar opens Settings, use **Manage tags** there. Filter the directory by usage or possible duplicates. The duplicate filter compares case, spacing and punctuation. Renaming to an existing tag merges them. Settings control removal, rename/merge and the rare-tag threshold.

To remove just **Sci-Fi** across videos, find the exact entry, choose **Remove**, and select **Videos only** on the confirmation screen. Check the affected titles and select **Remove from N items** to confirm. Matching ignores capitalization. Other tags, including **Sci-Fi comedy**, are preserved. The scope includes accessible movies, episodes, music videos and standalone videos. Choose **All matching items** to include series and albums too.

**Bulk edit** lets you select individual titles, all filtered results, episodes of a series or supported members of a collection. Copy tags from one title or enter comma-separated additions and removals. The selection persists across filters. Review every page of the preview before applying. Settings allow add-only editing, batch size and undo depth.

Dashboard operations protect tags used by parental controls. Writes check each item's original tags and skip stale edits. Batches are not atomic. Stopping leaves completed batches in place. **Undo last change** restores confirmed edits in reverse operation order and checks for further edits. History is held in memory and is lost on refresh or account change. If a connection fails, reopen the dashboard to verify unconfirmed items before retrying.

## Compatibility

- Jellyfin Server **10.11.x**, with its bundled Jellyfin Web client.
- Signed-in viewers can search their accessible titles. Editing and the management dashboard require administrator privileges.
- The plugin targets ABI `10.11.0.0` and .NET 9. Search, profile navigation, tag management and undo were also tested on Jellyfin 12.4.
- The button is a Jellyfin Web feature. Native TV/mobile clients and separately hosted web clients do not automatically receive the button.
- Standard Jellyfin base URLs and gzip/Brotli responses are supported.

## Install from the Jellyfin catalog

1. In Jellyfin, open **Dashboard → Plugins → Repositories**, then add a repository.
2. Set its name to **cosmobits** and URL to:

   ```text
   https://raw.githubusercontent.com/cosmobits/jellyfin-plugin-tag-editor/main/manifest.json
   ```

3. Open **Catalog**, install the plugin, and restart Jellyfin.
4. Refresh Jellyfin Web and sign in as an administrator. Open a supported item and choose **Add tags** or the pencil beside existing tags. If that layout has no tag container, the button appears near the item title or in the lower right.
5. To show popular tags on the home page, open **Dashboard → Plugins → Tag Toolkit → Settings** and enable the option.

Type to see matching library tags. Click a suggestion or use the arrow keys and Enter to select one. A comma or Enter finishes a new tag. Use × to remove a tag. Save also adds text still in the input. Escape dismisses open suggestions first. Press Escape again or choose Cancel to close the dialog. Saves support up to 100 tags with 256 characters per tag; names are trimmed and duplicate names are combined without regard to capitalization.

## Install a local build

1. Build the package with the command below, or use the prepared ZIP in `artifacts/`.
2. Stop Jellyfin. Create a folder such as `TagEditor_1.2.4.0` inside its **data directory's `plugins` folder**.
3. Extract `Jellyfin.Plugin.TagEditor.dll` from the ZIP directly into that folder.
4. Start Jellyfin and refresh the browser. The plugin should appear in **Dashboard → Plugins**.

Uninstall through Jellyfin and restart the server to remove the integration. No web files need restoring. Removing the plugin does not remove saved item tags.

## Build and check

Building requires the .NET 9 SDK and Python 3.10+. Browser interaction checks additionally require Node.js 24.

```sh
dotnet test tests/Jellyfin.Plugin.TagEditor.Tests --configuration Release
npm ci --ignore-scripts
npm test
python3 scripts/package.py
```

The packaging script builds a Release DLL and creates:

- `artifacts/jellyfin-plugin-tag-editor_<version>.zip`, containing the plugin assembly at the archive root.
- A SHA-256 checksum file for manual downloads.
- `manifest.json` with the archive's actual MD5 checksum, as required by Jellyfin's catalog.
- `artifacts/release-manifest.json` for publishing the new version while preserving earlier catalog versions.

The generated manifest points to the intended GitHub release URL. The URL only becomes available after that exact archive has been published. Never replace an archive without regenerating its manifest checksum.

## Publish under cosmobits

Create an empty public GitHub repository named **`jellyfin-plugin-tag-editor`** in the **`cosmobits`** account. Then connect and push this local repository:

```sh
git remote add origin git@github.com:cosmobits/jellyfin-plugin-tag-editor.git
git push -u origin main
git tag v1.0.0.0
git push origin v1.0.0.0
```

If this checkout already has `origin`, skip the `git remote add` command. This local checkout uses a dedicated cosmobits SSH key and an SSH remote; its settings live in `.git/config` and are not part of the published source. Keep private keys outside the repository. Set the Git author name/email locally for each checkout if you use multiple accounts.

The tag starts the release workflow. It runs the checks, builds the ZIP, creates a GitHub Release with the archive and checksum, and then commits the matching `manifest.json` to `main`. The workflow uses GitHub's repository token; no publishing secret is required. Allow GitHub Actions to write repository contents, and ensure branch rules permit its manifest commit.

For later releases, bump the four-part `<Version>` in `Directory.Build.props`, update `CHANGELOG.md`, commit, and push a matching `v` tag. Release archives and existing catalog versions should be retained so already installed versions remain available. If the catalog commit is blocked by repository rules, the release archive is still published. Download that release's `release-manifest.json` into `artifacts/`, then merge it into `main` and push that change. Use the manifest attached to the release so its checksum matches the published archive:

```sh
python3 scripts/package.py --merge artifacts/release-manifest.json
git add manifest.json
git commit -m "Update plugin catalog"
git push origin main
```

For a fork, update `repository.json` and the project repository URL before packaging. Preserve the plugin GUID for releases of this same plugin; give a separately distributed incompatible fork its own GUID.

## Source layout

| Path | Purpose |
| --- | --- |
| `src/Jellyfin.Plugin.TagEditor/Plugin.cs` | Stable Jellyfin identity and plugin metadata |
| `TagEditorController.cs` and `TagService.cs` | Authorization, validation, tag-only persistence, stale-edit checks |
| `Web/` | Embedded JS/CSS, web startup hook, and HTML response integration |
| `tests/` | HTTP integration checks and browser DOM interaction checks |
| `scripts/package.py` | Release archive, manifest, and checksums |
| `.github/workflows/` | CI and tag-driven publication |

The web hook transforms only the HTML shell returned by Jellyfin's own request pipeline. It leaves disk files alone, preserves base URL routing, and does not intercept media responses. The editor uses the signed-in web client's API session; no API key is configured or embedded.

## Verification scope

Automated checks cover the administrator policy, invalid payloads, tag-only updates, stale edits, persistence failures, compressed HTML, base URLs, cache/range handling, HTTP HEAD, cancellation/reopening, focus behavior, navigation, session changes, and safe rendering of tag/item names. The first release still needs a smoke check on the intended Jellyfin server before public distribution; these checks do not replace that server-specific check.

## License

No redistribution license has been selected. Choose and add a license before publishing for public reuse.
