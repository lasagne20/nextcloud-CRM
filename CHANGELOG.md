# Changelog - English version

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

### Changed

### Fixed

## [0.1.7] - 2026-12-27

### Added
- Admin settings: **Import / Export** buttons for the app configuration.
  - `GET /apps/crm/settings/export` returns a JSON file
    (`crm-config-<date>.json`) with every user-configurable key (sync
    settings, configs, paths, animations); technical keys
    (`enabled`, `installed_version`, `types`) are never exported.
  - `POST /apps/crm/settings/import` re-applies such a file: only known
    scalar keys are persisted, unknown keys are ignored and reported
    (`{"status":"ok","imported":N,"ignored":[...]}`), invalid payloads
    return 400. The page reloads after a successful import.
  - The exported format is also compatible with `occ config:list` /
    `occ config:import`.

### Changed

### Fixed
- Calendar sync: events could **duplicate or overwrite each other**.
  - The dedup URI is now derived from the file's stable frontmatter `id`
    (new `{id}` placeholder, default `id_format` = `{id}_{index}`):
    renaming a file no longer leaves stale duplicates, and two files
    with the same class never overwrite each other's events anymore.
  - Events from a previous sync that are no longer generated (item
    removed from the array, `id_format` changed, file deleted, class or
    filter no longer matching) are now automatically deleted instead of
    remaining as orphans.
  - The sync keeps an index of created events (`sync_calendar_event_index`)
    and listens to `NodeDeletedEvent` / `NodeRenamedEvent`.
- `SettingsController::getJsonBody()` / `saveAnimationConfigs()` called
  `OC\AppFramework\Http\Request::getContent()`, which is **protected** on
  Nextcloud >= 32 (`method_exists()` detects it but the call is a fatal
  scope error): every JSON-body save (`settings/sync`,
  `settings/saveAnimationConfigs`) and the new import returned HTTP 500.
  The raw body is now read from `php://input`.

## [0.1.6] - 2026-12-07

### Changed
- Workflow check "Markdown Metadata" is now registered through the official
  Nextcloud API (`RegisterChecksEvent`, available since NC 18): **no manual
  patch of `workflowengine/lib/Manager.php` is required anymore**. Existing
  patches can be safely reverted.
- Removed the non-standard `<signature>` block from `appinfo/info.xml`
  (the app store signature belongs in the release `.sig` file, not in
  `info.xml`).

### Fixed
- Multi-sync admin settings (backend & frontend):
  - Auto-save of global sync fields never triggered (listened on
    non-existent field IDs `sync_contact_global_*` instead of
    `sync_contacts_global_*`)
  - `sync_calendar_array_properties` was silently wiped with `{}` on every
    save; it is now preserved when no editor field exists
  - HTML/XSS injection in config rendering (values were interpolated
    unescaped into `innerHTML`); UI is now built via the DOM API
  - Inline event handlers (blocked by the Nextcloud CSP) replaced with
    `addEventListener`
  - Concurrent saves are serialized; a manual save cancels the pending
    auto-save debounce
  - Metadata filter JSON validation (non-object JSON rejected, user feedback)
  - Config IDs made collision-free; duplicate-ID removal is now surgical
- Security: `SettingsController::saveSyncSettings` and `saveAnimationConfigs`
  now require an admin session and a CSRF token (previously callable by any
  logged-in user)
- `SettingsController` no longer calls `getContent()` on `OCP\IRequest`
  (method not part of the interface); protected `getJsonBody()` with fallback
- Missing config keys are never overwritten with default values on the
  server side
- PHP unit test suite repair: composer `autoload-dev` for OCP, bootstrap
  loading of `TestCase` and `OC\Hooks\Emitter` stub, PHPUnit 10 config,
  `FileController` test constructor drift, listener tests re-synced with the
  storage-based file reading

## [0.1.5] - 2026-02-24

### Fixed
- Fixed animation configs being erased when saving sync settings
  - `saveSyncSettings()` was overwriting `animation_configs` with `[]` because `MultiSyncSettings.ts` never includes it in its payload
  - Removed `animation_configs` handling from `saveSyncSettings()` — it is exclusively managed by `saveAnimationConfigs()`

## [0.1.4] - 2026-02-24

### Fixed
- Fixed 405/503 errors on settings API routes caused by pending Nextcloud DB upgrade after installing Calendar/Contacts apps — run `occ upgrade` after installing
- Fixed hardcoded API URLs in `MultiSyncSettings.ts` and `AnimationSettings.ts`
  - Changed `/apps/crm/settings/sync`, `/apps/crm/settings/saveAnimationConfigs` and `/apps/crm/settings/getUserCalendars/{userId}` to use `OC.generateUrl()` for compatibility with Nextcloud subfolder installs

## [0.1.3] - 2026-02-24

### Fixed
- Fixed contact sync race condition: `NodeWrittenEvent` was fired before file content was available in Nextcloud's VFS cache
  - Changed file reading from `$node->fopen('r')` (VFS layer) to `$node->getStorage()->fopen($node->getInternalPath(), 'r')` (direct storage backend)
  - Eliminates duplicate event processing (2 events per write → 1 event)
  - Eliminates "Contact ignoré - classe incorrecte" false negatives on first write
  - Eliminates "dirty table reads" debug noise in logs
- Fixed dead code in `AdminSettings.ts`
  - Removed `MDManagementApp` class (referenced non-existent DOM elements)
  - Removed `SyncSettingsManager` class (wrong element IDs, conflicted with `MultiSyncSettings.ts`)

## [0.1.1] - 2026-01-27

### Fixed
- Fixed TypeScript compilation errors in `NextcloudApp` class
  - Added missing IApp interface methods: `selectFromList()`, `needDisplayRefresh()`, `getCurrentFile()`
  - Implemented proper generic typing for `selectFromList()` method
- Fixed uninitialized property errors in `AdminSettings.ts`
  - Made `container` and `addBtn` properties optional
- Fixed duplicate identifier error in `MultiSyncSettings.ts`
  - Exported `MultiSyncSettingsManager` class properly
- All TypeScript errors resolved, clean build achieved

### Changed
- Improved code quality and type safety across the application

## [0.1.0] - 2026-01-16

### Added

- **Array Properties**: Automatic creation of multiple events from a single Markdown file
  - Configuration interface with filter management, title and description formats
  - Support for dynamic variables: `{fieldName}`, `{index}`, `{filename}`
  - Access to root metadata via `_root.FieldName` and content via `_content`
  - Smart duplicate management with unique IDs
  - Complete documentation in [docs/ARRAY_PROPERTIES.md](docs/ARRAY_PROPERTIES.md)

- **Enhanced admin interface**: Dark interface with better readability for array properties configuration

- **Contacts & Calendar Synchronization**: Automatic synchronization from Markdown files to Nextcloud
  - Support for multiple sync configurations per type
  - Metadata mapping and filtering
  - Array properties for bulk event creation

- **Workflow filter by metadata**: Create workflow rules based on YAML metadata

- **Comprehensive test suite**: 48 tests covering Unit, Integration, and E2E scenarios
  - PHPUnit tests for backend logic
  - Jest tests for frontend components
  - Playwright tests for end-to-end workflows

### Fixed

- Fixed array properties configuration save (added @CSRFCheck, using FormData)
- Improved configuration persistence after Nextcloud restart
- PHP 8.3 compatibility improvements
