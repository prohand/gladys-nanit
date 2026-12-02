// -----------------------------------------------------------------------------
// Integration configuration.
//
// The user fills in the `config_schema` of `gladys-assistant-integration.json`
// (Nanit e-mail and password); the SDK fetches it (`gladys.getConfig()`) and
// notifies every change (`gladys.onConfigUpdated()`).
//
// The Nanit session (access and refresh tokens) is stored in the same config,
// under keys OUTSIDE the config_schema: internal storage, never shown in the
// UI, so a restart of the container needs no new verification code.
// -----------------------------------------------------------------------------

// Defaults: they MUST stay consistent with the `default` values declared in the
// `config_schema` of the manifest.
export const DEFAULT_CONFIG = {
  email: '',
  password: '',
};

// Internal keys of the Nanit session (not in the config_schema).
export const SESSION_KEYS = {
  ACCESS_TOKEN: 'session_access_token',
  REFRESH_TOKEN: 'session_refresh_token',
  // The account the tokens were issued for: new credentials end the session.
  EMAIL: 'session_email',
};

/**
 * Merge the user config with the defaults.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    // A stray space copied with the e-mail breaks the sign-in.
    email: String(raw.email ?? DEFAULT_CONFIG.email).trim(),
    password: String(raw.password ?? DEFAULT_CONFIG.password),
  };
}

export function hasCredentials(config) {
  return Boolean(config.email && config.password);
}
