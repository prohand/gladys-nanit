import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NanitApi,
  NanitAuthError,
  NanitConnectionError,
  NanitMfaRequiredError,
  tokenExpiry,
} from '../src/nanit/api.js';
import { makeToken } from './helpers.js';

// A fetch that answers from a list of [status, body] and records the calls.
function fakeFetch(...answers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), ...init, body: init.body ? JSON.parse(init.body) : undefined });
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    const [status, body] = answer;
    return new Response(JSON.stringify(body), { status });
  };
  return { fetch, calls };
}

test('login: Nanit asks for a verification code (HTTP 482), then signs in with it', async () => {
  const { fetch, calls } = fakeFetch(
    [482, { mfa_token: 'mfa-1' }],
    [201, { access_token: 'access', refresh_token: 'refresh' }],
  );
  const api = new NanitApi({ fetch });
  await assert.rejects(api.login('me@example.com', 'pw'), (err) => {
    assert.ok(err instanceof NanitMfaRequiredError);
    assert.equal(err.mfaToken, 'mfa-1');
    return true;
  });
  const tokens = await api.login('me@example.com', 'pw', { mfaToken: 'mfa-1', mfaCode: '123456' });
  assert.deepEqual(tokens, { accessToken: 'access', refreshToken: 'refresh' });

  assert.equal(calls[0].url, 'https://api.nanit.com/login');
  assert.equal(calls[0].method, 'POST');
  // The API answers 404 without the app headers.
  assert.equal(calls[0].headers['nanit-api-version'], '1');
  assert.match(calls[0].headers['User-Agent'], /^Nanit\//);
  assert.deepEqual(calls[1].body, {
    email: 'me@example.com',
    password: 'pw',
    mfa_token: 'mfa-1',
    mfa_code: '123456',
  });
});

test('login: bad credentials and refused codes are auth errors', async () => {
  const { fetch } = fakeFetch([401, {}], [400, { message: 'Invalid MFA code' }]);
  const api = new NanitApi({ fetch });
  await assert.rejects(api.login('me@example.com', 'bad'), NanitAuthError);
  await assert.rejects(
    api.login('me@example.com', 'pw', { mfaToken: 'm', mfaCode: '0' }),
    /Invalid MFA code/,
  );
});

test('login: a server error or a network failure is a connection error', async () => {
  const { fetch } = fakeFetch([503, {}], new TypeError('fetch failed'));
  const api = new NanitApi({ fetch });
  await assert.rejects(api.login('a', 'b'), NanitConnectionError);
  await assert.rejects(api.login('a', 'b'), NanitConnectionError);
});

test('refresh: sends the refresh token, an expired one (404) ends the session', async () => {
  const { fetch, calls } = fakeFetch(
    [200, { access_token: 'access2', refresh_token: 'refresh2' }],
    [404, {}],
    [500, {}],
  );
  const api = new NanitApi({ fetch });
  assert.deepEqual(await api.refresh('access1', 'refresh1'), {
    accessToken: 'access2',
    refreshToken: 'refresh2',
  });
  assert.equal(calls[0].url, 'https://api.nanit.com/tokens/refresh');
  assert.equal(calls[0].headers.Authorization, 'access1');
  assert.deepEqual(calls[0].body, { refresh_token: 'refresh1' });
  await assert.rejects(api.refresh('a', 'r'), NanitAuthError);
  await assert.rejects(api.refresh('a', 'r'), NanitConnectionError);
});

test('babies: one entry per baby, with its camera', async () => {
  const { fetch, calls } = fakeFetch([
    200,
    {
      babies: [
        { uid: 'b1', name: ' Léa ', camera_uid: 'CAM1', camera: { connected: true } },
        { uid: 'b2', name: '', speaker: { speaker: { uid: 'L1' } } },
        { name: 'no uid' },
      ],
    },
  ]);
  const babies = await new NanitApi({ fetch }).getBabies('token');
  assert.deepEqual(babies, [
    { uid: 'b1', name: 'Léa', cameraUid: 'CAM1', cameraConnected: true },
    { uid: 'b2', name: 'Nanit', cameraUid: '', cameraConnected: null },
  ]);
  assert.equal(calls[0].url, 'https://api.nanit.com/babies');
  assert.equal(calls[0].headers.Authorization, 'token');
});

test('babies: a 401 is an auth error, an answer without a list a connection error', async () => {
  const { fetch } = fakeFetch([401, {}], [200, { oops: true }]);
  const api = new NanitApi({ fetch });
  await assert.rejects(api.getBabies('t'), NanitAuthError);
  await assert.rejects(api.getBabies('t'), NanitConnectionError);
});

test('events: the latest messages of a baby, type upper-cased', async () => {
  const { fetch, calls } = fakeFetch([
    200,
    { messages: [{ type: 'MOTION', time: 1700000000 }, { type: 'sound', time: 1700000100 }, {}] },
  ]);
  const events = await new NanitApi({ fetch }).getEvents('t', 'b 1');
  assert.deepEqual(events, [
    { type: 'MOTION', time: 1700000000 },
    { type: 'SOUND', time: 1700000100 },
  ]);
  assert.equal(calls[0].url, 'https://api.nanit.com/babies/b%201/messages?limit=20');
});

test('tokenExpiry reads the exp claim of a JWT', () => {
  assert.equal(tokenExpiry(makeToken('a', 1_000_000, 60_000)), 1_060_000);
  assert.equal(tokenExpiry('not-a-jwt'), null);
});
