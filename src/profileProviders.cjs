// Platform-aware profile helpers shared by the main process and the renderer.
//
// Live profile lookups go through profile_search, which follows the social
// provider contract: `/focus/readyz` reports each provider's status and hosts,
// and `/focus` returns records with a `platform` id and canonical
// `profile_url`. Imported dataset profiles carry the same ids in
// `platform_id`, next to their original `platform` label.

const PLATFORM_NAMES = {
  bluesky: 'Bluesky',
  facebook: 'Facebook',
  github: 'GitHub',
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  reddit: 'Reddit',
  threads: 'Threads',
  tiktok: 'TikTok',
  x: 'X',
  youtube: 'YouTube',
};

// Used when the backend predates provider status, which only served X.
const LEGACY_PROVIDERS = {
  x: {
    displayName: 'X',
    hosts: ['mobile.twitter.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'www.x.com', 'x.com'],
  },
};

function platformDisplayName(platformId) {
  if (!platformId) return null;
  const id = String(platformId).toLowerCase();
  if (PLATFORM_NAMES[id]) return PLATFORM_NAMES[id];
  return id.split(/[-_\s]+/).filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ') || null;
}

function legacyProviders(configured, issue) {
  return Object.fromEntries(Object.entries(LEGACY_PROVIDERS).map(([id, provider]) => [
    id,
    { id, ...provider, configured, issue: configured ? null : issue },
  ]));
}

// Turn a `/focus/readyz` response into a provider status map.
// `status` is the HTTP status (0 when unreachable) and `body` the parsed JSON.
function parseProviderStatus(status, body) {
  const reachable = status === 200 || status === 503;
  const detail = typeof body?.detail === 'string' ? body.detail : null;
  if (body && typeof body.providers === 'object' && body.providers !== null) {
    const providers = {};
    Object.entries(body.providers).forEach(([id, provider]) => {
      providers[id] = {
        id,
        displayName: provider?.display_name || platformDisplayName(id),
        configured: Boolean(provider?.configured),
        issue: provider?.issue || null,
        hosts: Array.isArray(provider?.hosts)
          ? provider.hosts.map((host) => String(host).toLowerCase())
          : LEGACY_PROVIDERS[id]?.hosts || [],
      };
    });
    return { reachable, providers };
  }
  if (status === 200) return { reachable, providers: legacyProviders(true, null) };
  if (status === 503) return { reachable, providers: legacyProviders(false, detail || 'Profile inspection is not configured.') };
  return { reachable: false, providers: legacyProviders(false, 'The profile service is unavailable.') };
}

function hostOf(url) {
  try {
    return new URL(String(url)).hostname.toLowerCase();
  } catch {
    return null;
  }
}

// The provider that owns a profile URL's host, or null.
function providerForUrl(url, providers) {
  const host = hostOf(url);
  if (!host) return null;
  return Object.values(providers || {}).find((provider) => provider.hosts.includes(host)) || null;
}

// Whether a profile URL can be inspected, and if not, why.
function inspectionState(url, providers) {
  const provider = providerForUrl(url, providers);
  if (!provider) return { available: false, provider: null, reason: null };
  if (!provider.configured) {
    return {
      available: false,
      provider,
      reason: provider.issue
        ? `${provider.displayName} profile lookups are not configured: ${provider.issue}`
        : `${provider.displayName} profile lookups are not configured.`,
    };
  }
  return { available: true, provider, reason: null };
}

// The platform id of a live or imported profile record.
function profilePlatformId(record) {
  if (record?.source_type === 'dataset') return record.platform_id || null;
  return record?.platform ? String(record.platform).toLowerCase() : null;
}

// The platform name to show for a record. Imported records keep their own
// label. One without a label is named from its platform id, as live ones are;
// the dataset service stores "Imported" for those, so that counts as none.
function profilePlatformLabel(record, providers) {
  const id = profilePlatformId(record);
  const name = providers?.[id]?.displayName || platformDisplayName(id);
  if (record?.source_type === 'dataset') {
    const label = String(record.platform || '').trim();
    const placeholder = !label || label.toLowerCase() === 'imported';
    return (placeholder ? name : label) || 'Imported';
  }
  return name || 'Profile';
}

// Keep live scan results on the selected platform. `all` keeps everything.
function scanMatchesPlatform(record, platformFilter, providers) {
  if (!platformFilter || platformFilter === 'all') return true;
  const provider = providerForUrl(record?.profile_uri, providers);
  if (provider) return provider.id === platformFilter;
  return String(record?.title || '').toLowerCase() === platformFilter;
}

function datasetProfileSearchPath(query, platformFilter = 'all') {
  const params = new URLSearchParams({ query: String(query), fuzzy: 'true' });
  if (platformFilter && platformFilter !== 'all') params.set('platform', platformFilter);
  return `/datasets/search/profiles?${params}`;
}

// Integration cards for the profile providers.
// X keeps its original meaning: configured when its token is saved in the
// platform .env, connected when profile readiness passes. Other providers
// are optional and report the configuration the service sees.
function providerIntegrations({ reachable, providers }, statusCode = null, envConfigured = {}) {
  return Object.values(providers).map((provider) => {
    if (provider.id === 'x') {
      return {
        id: 'x',
        name: 'X API',
        client: 'HTTPS',
        configured: Boolean(envConfigured.x),
        reachable: statusCode === 200 && provider.configured,
        statusCode,
        optional: false,
        issue: provider.issue,
      };
    }
    return {
      id: provider.id,
      name: provider.displayName,
      client: 'Profile provider',
      configured: provider.configured,
      reachable,
      statusCode,
      optional: true,
      issue: provider.issue,
    };
  });
}

module.exports = {
  datasetProfileSearchPath,
  inspectionState,
  parseProviderStatus,
  platformDisplayName,
  profilePlatformId,
  profilePlatformLabel,
  providerForUrl,
  providerIntegrations,
  scanMatchesPlatform,
};
