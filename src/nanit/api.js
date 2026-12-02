// -----------------------------------------------------------------------------
// Nanit cloud REST client (https://api.nanit.com).
//
// Nanit publishes no public API: the endpoints, headers and status codes below
// are the ones the Nanit app uses, as documented by the Home Assistant Nanit
// integration. The API answers 404 to requests without the app's version and
// User-Agent headers, hence NANIT_HEADERS on every call.
//
// `fetch` is injected so the tests never touch the network.
// -----------------------------------------------------------------------------

export const NANIT_API_URL = 'https://api.nanit.com';

const NANIT_HEADERS = {
  'nanit-api-version': '1',
  'User-Agent': 'Nanit/767 CFNetwork/1498.700.2 Darwin/23.6.0',
};

const REQUEST_TIMEOUT_MS = 15_000;

/** The credentials or the session are refused: the user must sign in again. */
export class NanitAuthError extends Error {
  constructor(message) {
    super(message);
    this.name = 'NanitAuthError';
  }
}

/** Nanit sent a verification code: finish the login with it and this token. */
export class NanitMfaRequiredError extends Error {
  constructor(mfaToken) {
    super('Nanit requires a verification code');
    this.name = 'NanitMfaRequiredError';
    this.mfaToken = mfaToken;
  }
}

/** Network failure, timeout or server error: retry later, keep the session. */
export class NanitConnectionError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'NanitConnectionError';
    this.status = status;
  }
}

// An OAuth2-style `{ error, error_description }` or Nanit's `{ message }`.
function errorMessage(body) {
  if (body && typeof body === 'object') {
    if (body.error) {
      return body.error_description ? `${body.error}: ${body.error_description}` : body.error;
    }
    if (body.message && !body.access_token) return String(body.message);
  }
  return null;
}

/**
 * Expiry of a JWT access token, in ms since the epoch (`exp` claim), or null
 * when the token is not a readable JWT.
 */
export function tokenExpiry(accessToken) {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString());
    return Number.isFinite(payload.exp) ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export class NanitApi {
  /**
   * @param {{ fetch?: typeof fetch, baseUrl?: string }} [options]
   */
  constructor({ fetch: fetchImpl = globalThis.fetch, baseUrl = NANIT_API_URL } = {}) {
    this.fetch = fetchImpl;
    this.baseUrl = baseUrl;
  }

  async request(method, path, { body, token, query } = {}) {
    const url = new URL(path, this.baseUrl);
    for (const [key, value] of Object.entries(query ?? {})) {
      url.searchParams.set(key, String(value));
    }
    const headers = { ...NANIT_HEADERS };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = token;
    try {
      return await this.fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw new NanitConnectionError(`Nanit API unreachable: ${err.message ?? err.name}`);
    }
  }

  async json(response, what) {
    try {
      return await response.json();
    } catch {
      throw new NanitConnectionError(`${what}: invalid response`, response.status);
    }
  }

  /**
   * Sign in. Nanit answers HTTP 482 with an `mfa_token` and sends a code to
   * the user (SMS or e-mail): thrown as NanitMfaRequiredError. Called again
   * with `mfaToken` and `mfaCode`, it resolves the tokens.
   * @returns {Promise<{ accessToken: string, refreshToken: string }>}
   */
  async login(email, password, { mfaToken, mfaCode } = {}) {
    const body = { email, password };
    if (mfaToken) {
      body.mfa_token = mfaToken;
      body.mfa_code = mfaCode;
    }
    const response = await this.request('POST', '/login', { body });
    if (response.status === 401) throw new NanitAuthError('Invalid e-mail or password');
    if (response.status === 429 || response.status >= 500) {
      throw new NanitConnectionError(`Login failed with HTTP ${response.status}`, response.status);
    }
    const data = await this.json(response, 'Login');
    if (data?.mfa_token) throw new NanitMfaRequiredError(data.mfa_token);
    const error = errorMessage(data);
    if (error) throw new NanitAuthError(error);
    if (!response.ok || !data?.access_token) {
      throw new NanitAuthError(`Login refused (HTTP ${response.status})`);
    }
    return { accessToken: data.access_token, refreshToken: data.refresh_token };
  }

  /** Exchange the refresh token for a new pair of tokens. */
  async refresh(accessToken, refreshToken) {
    const response = await this.request('POST', '/tokens/refresh', {
      body: { refresh_token: refreshToken },
      token: accessToken,
    });
    // 404: the refresh token expired; 401: the session is gone.
    if (response.status === 404 || response.status === 401) {
      throw new NanitAuthError('Nanit session expired');
    }
    if (!response.ok) {
      throw new NanitConnectionError(
        `Token refresh failed with HTTP ${response.status}`,
        response.status,
      );
    }
    const data = await this.json(response, 'Token refresh');
    const error = errorMessage(data);
    if (error || !data?.access_token) throw new NanitAuthError(error ?? 'Token refresh refused');
    return { accessToken: data.access_token, refreshToken: data.refresh_token ?? refreshToken };
  }

  async getAuthorized(path, token, what, query) {
    const response = await this.request('GET', path, { token, query });
    if (response.status === 401) throw new NanitAuthError('Nanit session refused');
    if (!response.ok) {
      throw new NanitConnectionError(
        `${what} failed with HTTP ${response.status}`,
        response.status,
      );
    }
    return this.json(response, what);
  }

  /**
   * The babies of the account, each with its camera.
   * @returns {Promise<Array<{ uid: string, name: string, cameraUid: string, cameraConnected: boolean | null }>>}
   */
  async getBabies(token) {
    const data = await this.getAuthorized('/babies', token, 'Babies fetch');
    if (!Array.isArray(data?.babies)) {
      throw new NanitConnectionError('Babies fetch: no babies list in the response');
    }
    return data.babies
      .filter((baby) => typeof baby?.uid === 'string' && baby.uid)
      .map((baby) => ({
        uid: baby.uid,
        name: typeof baby.name === 'string' && baby.name.trim() ? baby.name.trim() : 'Nanit',
        cameraUid: typeof baby.camera_uid === 'string' ? baby.camera_uid : '',
        cameraConnected: typeof baby.camera?.connected === 'boolean' ? baby.camera.connected : null,
      }));
  }

  /**
   * The latest cloud events of a baby's camera (motion, sound...).
   * @returns {Promise<Array<{ type: string, time: number }>>} time in seconds
   */
  async getEvents(token, babyUid, limit = 20) {
    const data = await this.getAuthorized(
      `/babies/${encodeURIComponent(babyUid)}/messages`,
      token,
      'Events fetch',
      { limit },
    );
    return (Array.isArray(data?.messages) ? data.messages : [])
      .filter((msg) => typeof msg?.type === 'string' && Number.isFinite(msg.time))
      .map((msg) => ({ type: msg.type.toUpperCase(), time: msg.time }));
  }
}
