import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, hasCredentials, normalizeConfig } from '../src/config.js';

test('normalizeConfig returns the defaults when called with no argument', () => {
  assert.deepEqual(normalizeConfig(), DEFAULT_CONFIG);
});

test('normalizeConfig trims the e-mail and keeps the internal session keys', () => {
  const config = normalizeConfig({
    email: ' parent@example.com ',
    password: ' pw ',
    session_refresh_token: 'r',
  });
  assert.equal(config.email, 'parent@example.com');
  // A password may legitimately start or end with a space.
  assert.equal(config.password, ' pw ');
  assert.equal(config.session_refresh_token, 'r');
});

test('hasCredentials needs both the e-mail and the password', () => {
  assert.equal(hasCredentials(normalizeConfig({ email: 'a@b.c' })), false);
  assert.equal(hasCredentials(normalizeConfig({ email: 'a@b.c', password: 'x' })), true);
});
