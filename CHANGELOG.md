# Changelog

## Bundled in Platform v1.2.7

Download the updated Whoisit Debian/Ubuntu installer from [Platform v1.2.7](https://github.com/osint-services/platform/releases/tag/v1.2.7).

- Show each live profile's own platform instead of assuming X, and offer profile inspection only for sites a configured profile provider serves.
- Report each profile provider in Integrations, with optional providers that are not configured shown as a notice.
- Add a platform filter to profile searches. It narrows live scan results and imported dataset matches.
- Save optional Instagram credentials from Integrations. Saving them restarts only the profile service.
- Save an optional Meta app secret with the Instagram credentials, so profile lookups are signed with `appsecret_proof`.
- Name imported profiles without a platform label after their platform, such as Instagram, instead of "Imported", and show the note about X API credits only on X scan results.
- Line up the panel grids on every page with the rest of the layout. They were shifted right and ran past the right edge.

## Bundled in Platform v1.2.6

Download the updated Whoisit Debian/Ubuntu installer from [Platform v1.2.6](https://github.com/osint-services/platform/releases/tag/v1.2.6).

- Verify bundled Docker image identities before startup. Reload the installer images if a local tag points to a different build.
- Update Electron Forge build dependencies to address the dependency audit findings.
- Verify that the installed desktop app negotiates hybrid TLS 1.3 with its local gateway on both fresh installs and upgrades.

## [Unreleased]

- Fix `npm start`: the development window had no desktop bridge, so it could not reach the platform or integrations. Reload the window to pick up code changes in development.
- Update `tar` and `ws` in the build tooling to versions without their reported high-severity advisories.
- Gate the dependency audit on an allowlist with reasons and expiry dates (`npm run audit:gate`). It allows four high advisories in build tooling that have no fix yet (`html-minifier-terser` and `domutils`, through Electron Forge's webpack plugin) until 2027-03-31, and fails on any other high or critical advisory.
- Updated Electron and Forge, enabled renderer sandboxing, and opened HTTP and HTTPS links in the default browser.
- Added Compose v5 support and required Docker Engine 28 or newer for managed startup.
- Set an explicit limit for serialized dataset imports.

### Added

- Support for the platform Debian package, including bundled backend images, Docker Compose startup, and per-user settings.

- **Certificates** shows historical certificate records for configured domains, the last successful refresh, and exact matches against names you paste. Failed refreshes retain the previous snapshot.

- Native Map workspace backed by the shared Social Mapping GeoJSON API.
- Place, radius, keyword, and source controls with interactive map and result/archive views.
- Provider degradation warnings, source and accuracy badges, provenance details, and associated identity/phone metadata.
- Social Mapping readiness in the Integrations workspace and platform startup checks.
- Unit coverage for canonical map query construction and GeoJSON normalization.
- A **Go to map** action for search results backed by explicit coordinates, including safe phone-to-associated-entity navigation.

### Changed

- Core platform readiness now permits operation without X credentials; X availability remains a separate integration status.
- X credential updates recreate both profile search and Social Mapping services.
- Corrected package license metadata to GPL-3.0-only.
- Coordinate handoffs now open the Map workspace, bypass text geocoding, and select the matching evidence record.

### Accuracy

- Phone records are displayed only as associations and never as phone/device location evidence.
- The UI distinguishes exact coordinates, place centroids, and unknown dataset accuracy.
