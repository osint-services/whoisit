# Who Is It?

Who Is It? is the native Electron investigation workspace for the [OSINT Services Platform](https://github.com/osint-services/platform).

## Install Whoisit

Install the unified Debian or Ubuntu x86-64 package from [OSINT Services Platform releases](https://github.com/osint-services/platform/releases/latest). The package includes Whoisit and the prebuilt backend images. Follow the [platform installer guide](https://github.com/osint-services/platform/blob/main/docs/debian-installer.md) for Docker prerequisites, first launch, and upgrades.

## Workspaces

- **Certificates** shows historical certificate records for configured domains, the last successful refresh, and exact matches against names you paste. Failed refreshes retain the previous snapshot.

- **Search** combines public profile, phone, and imported identity results. Provider failures stay isolated, source filters can avoid unnecessary live API calls, and the platform filter narrows profile results to one platform. Results with explicit coordinate evidence include a **Go to map** action.
- **Map** calls the shared `/map/search` GeoJSON API directly. It provides place, radius, keyword, and source controls; an interactive Leaflet map; result and archive lists; provider warnings; source and accuracy badges; provenance; and associated profile/phone metadata.
- **Datasets** previews and maps CSV, JSON, JSONL, or NDJSON into sparse entity records, including optional explicit coordinate evidence.
- **Integrations** reports each profile provider (X API and optional providers such as Instagram), Twilio Lookup, local dataset, and Social Mapping readiness and supports protected credential replacement.
- **History** keeps recent profile and phone searches on the local device.

The Map workspace is native UI, not an embedded browser. The standalone [`social_mapping`](https://github.com/osint-services/social_mapping) client remains available for development and browser demos, and both clients consume the same API contract.

Selecting **Go to map** switches workspaces and performs a coordinate-origin search centered on that evidence. Profiles and entities can use their own validated coordinate pair. A phone result can navigate only through a separately geolocated associated entity; the phone record itself never supplies or implies a location. Free-text locations do not enable the action.

## Development setup and tests

Start the parent platform stack first, then:

```bash
npm install
npm start
```

Useful commands:

```bash
npm test
npm run test:ui
npm run package
npm run audit:gate
```

`npm run audit:gate` runs `npm audit` including dev dependencies and fails on any high or critical advisory that is not listed in `audit-allowlist.json`. Each allowlist entry needs a reason and an expiry date no more than 180 days ahead, so exceptions are reviewed again instead of lasting forever. An expired entry fails the gate; a stale entry (its advisory is gone) is reported so it can be removed.

`npm run test:ui` renders the app in headless Chromium against the recorded service responses in `tests/ui/fixtures`. It checks that every tab renders without errors and with aligned grids, and that provider status, platform labels, and the X credits note are right with only X configured and with X and Instagram configured. Run `npx playwright install chromium` once first, or set `CHROMIUM_PATH` to an existing Chromium binary.

Set `WHOISIT_DEVTOOLS=1` before `npm start` to open Electron DevTools.

## Map behavior and accuracy

The map searches by investigator-entered place, radius, optional keyword, and one or both initial sources:

- **Datasets** returns only imported entities or profiles with a valid explicit latitude/longitude pair.
- **X** returns recent posts only when X provides exact coordinates or a place bounding box. Place results use the bounding-box centroid and are labeled `place` accuracy.

When X is unconfigured or unavailable, dataset results remain usable and the Map workspace displays a provider warning. Phone rows may appear as associated entity metadata but never create or imply a phone/device location. Free-text profile locations are not treated as post coordinates.

Search-to-map handoffs query by latitude and longitude, bypass Nominatim, select the matching mapped record when available, and display whether the coordinates came from the record or an associated entity.

Nominatim resolves only the investigator's entered search origin, server-side. OpenStreetMap attribution appears on the map. A marker is evidence tied to a source record, not proof of a person's present location.

## Data imports

Files are parsed in the renderer and sent to `/datasets/import`. Imports accept files up to 10 MiB and 10,000 records. The generated JSON request can be up to 16 MiB. Every entity row requires a username, profile URL, or E.164 phone number. Optional coordinate fields are `latitude`, `longitude`, `location_accuracy`, and `location_source`; latitude and longitude must be a valid pair.

Imported results retain dataset provenance, source, observation time, confidence, and the original row. Import only data you are authorized to retain and use.

## Service integration

The renderer requests data through the preload bridge. The Electron main process reads the gateway certificate and loopback TLS port from the local Compose proxy, then sends the desktop bearer token over that verified connection. First launch provisions separate desktop and service tokens in the owner-only Compose settings file. The supported routes include

- `/scan/{username}`
- `/focus?url=...`
- `/phone_search?phone_number=...`
- `/datasets/...`
- `/map/search`
- `/map/readyz`

Core platform readiness no longer requires an X credential. X integration status remains visible separately, while credential-free dataset search and mapping continue to work.

## License

GPL-3.0-only. See [LICENSE](LICENSE).
