import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../src/app.js';
import {
  EVENT_WINDOW_MS,
  EVENTS_POLL_INTERVAL_MS,
  MESSAGES,
  OFFLINE_GRACE_MS,
} from '../src/hub.js';
import { NanitAuthError } from '../src/nanit/api.js';
import { REQUEST_TYPE, encodePush } from '../src/nanit/protobuf.js';
import { FEATURE, cameraIds } from '../src/devices/camera.js';
import { SESSION_KEYS } from '../src/config.js';
import {
  BABY,
  FakeClock,
  FakeNanitApi,
  cameraReply,
  createFakeWebSocket,
  flush,
  makeToken,
} from './helpers.js';

const CREDENTIALS = { email: 'parent@example.com', password: 'secret' };

/** A Gladys (SDK fake) wired to the integration, a fake Nanit cloud and camera. */
async function setup({
  config = CREDENTIALS,
  signedIn = true,
  camera = { reply: cameraReply },
} = {}) {
  const clock = new FakeClock();
  const api = new FakeNanitApi(clock);
  const WebSocket = createFakeWebSocket(camera);
  const session = signedIn
    ? {
        [SESSION_KEYS.ACCESS_TOKEN]: makeToken('stored', clock.now()),
        [SESSION_KEYS.REFRESH_TOKEN]: 'stored-refresh',
        [SESSION_KEYS.EMAIL]: CREDENTIALS.email,
      }
    : {};
  const gladys = createFakeGladys({ config: { ...config, ...session } });
  const hub = registerHandlers(gladys, { api, WebSocket, timers: clock, now: clock.now });
  await gladys.connect();
  await flush();
  const ids = cameraIds(gladys, BABY.cameraUid);
  return { gladys, hub, api, clock, WebSocket, ids };
}

test('without a session, the status asks the user to sign in', async () => {
  const { gladys, api, hub } = await setup({ signedIn: false });
  assert.deepEqual(gladys.fake.connectionStatus, {
    connected: false,
    message: MESSAGES.notSignedIn,
  });
  assert.equal(api.calls.length, 0);
  hub.stop();
});

test('sign-in with the verification code: tokens stored, cameras discovered', async () => {
  const { gladys, api, hub, ids } = await setup({ signedIn: false });
  const sent = await gladys.fake.action('request_code');
  assert.deepEqual(sent, { success: true, data: { message: MESSAGES.codeSent } });

  const refused = await gladys.fake.action('verify_code', { code: '000000' });
  assert.deepEqual(refused.data.message, MESSAGES.badCode);

  const ok = await gladys.fake.action('verify_code', { code: ' 123456 ' });
  assert.equal(ok.success, true);
  assert.match(ok.data.message.en, /Signed in, 1 camera/);
  assert.deepEqual(api.calls.slice(0, 3), [
    ['login', CREDENTIALS.email, null, null],
    ['login', CREDENTIALS.email, 'mfa-token-1', '000000'],
    ['login', CREDENTIALS.email, 'mfa-token-1', '123456'],
  ]);
  // The session survives a restart: stored in the config, outside the schema.
  assert.equal(gladys.fake.config[SESSION_KEYS.REFRESH_TOKEN], 'refresh1');
  assert.equal(gladys.fake.config[SESSION_KEYS.EMAIL], CREDENTIALS.email);
  assert.equal(gladys.fake.discoveredDevices[0].external_id, ids.device);
  assert.equal(gladys.fake.connectionStatus.connected, true);
  hub.stop();
});

test('the verification code needs a pending sign-in and credentials', async () => {
  const { gladys, hub } = await setup({ signedIn: false, config: {} });
  assert.deepEqual(
    (await gladys.fake.action('request_code')).data.message,
    MESSAGES.missingCredentials,
  );
  await gladys.fake.configUpdated(CREDENTIALS);
  assert.deepEqual(
    (await gladys.fake.action('verify_code', { code: '1' })).data.message,
    MESSAGES.noPendingCode,
  );
  await gladys.fake.configUpdated({ ...CREDENTIALS, password: 'wrong' });
  assert.deepEqual(
    (await gladys.fake.action('request_code')).data.message,
    MESSAGES.badCredentials,
  );
  hub.stop();
});

test('an account without two-step verification is signed in at once', async () => {
  const clock = new FakeClock();
  const api = new FakeNanitApi(clock);
  api.mfaRequired = false;
  const gladys = createFakeGladys({ config: CREDENTIALS });
  const hub = registerHandlers(gladys, {
    api,
    WebSocket: createFakeWebSocket({ reply: cameraReply }),
    timers: clock,
    now: clock.now,
  });
  await gladys.connect();
  const result = await gladys.fake.action('request_code');
  assert.match(result.data.message.en, /Signed in/);
  hub.stop();
});

test('a stored session publishes the camera and its pushed values', async () => {
  const { gladys, hub, ids, WebSocket } = await setup();
  assert.equal(gladys.fake.discoveredDevices.length, 1);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.TEMPERATURE)), 21.5);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.HUMIDITY)), 48.2);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.LIGHT)), 12);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.NIGHT_LIGHT)), 0);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.NIGHT_LIGHT_BRIGHTNESS)), 40);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.CAMERA_POWER)), 1);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.MOTION)), 0);
  assert.deepEqual(gladys.fake.transports.at(-1), {
    device_external_id: ids.device,
    transport: 'cloud',
  });

  WebSocket.instances[0].receive(
    encodePush({
      id: 1,
      type: REQUEST_TYPE.PUT_SENSOR_DATA,
      sensor_data: [{ sensor_type: 3, value_milli: 55000 }],
    }),
  );
  await flush();
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.HUMIDITY)), 55);
  hub.stop();
});

test('motion and sound events: scene triggers and 5-minute states', async () => {
  const { gladys, hub, api, clock, ids } = await setup();
  const nowSeconds = () => clock.now() / 1000;
  // Already there at start: history, no trigger.
  assert.equal(gladys.fake.sceneEvents.length, 0);

  api.events[BABY.uid] = [{ type: 'MOTION', time: nowSeconds() + 10 }];
  await clock.tick(EVENTS_POLL_INTERVAL_MS);
  assert.deepEqual(gladys.fake.sceneEvents, [
    {
      key: 'motion_detected',
      data: { camera: ids.device, time: new Date((nowSeconds() - 20) * 1000).toISOString() },
    },
  ]);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.MOTION)), 1);

  // The same event on the next poll is not news.
  await clock.tick(EVENTS_POLL_INTERVAL_MS);
  assert.equal(gladys.fake.sceneEvents.length, 1);

  api.events[BABY.uid] = [
    { type: 'MOTION', time: nowSeconds() - 50 },
    { type: 'SOUND', time: nowSeconds() + 5 },
  ];
  await clock.tick(EVENTS_POLL_INTERVAL_MS);
  assert.deepEqual(
    gladys.fake.sceneEvents.map((event) => event.key),
    ['motion_detected', 'sound_detected'],
  );
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.SOUND)), 1);

  await clock.tick(EVENT_WINDOW_MS);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.MOTION)), 0);
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.SOUND)), 0);
  hub.stop();
});

test('commands on the features reach the camera', async () => {
  const { gladys, hub, ids, WebSocket } = await setup();
  const [ws] = WebSocket.instances;
  const device = { external_id: ids.device };
  const feature = (key) => ({ external_id: ids.feature(key) });

  assert.equal((await gladys.fake.setValue(device, feature(FEATURE.NIGHT_LIGHT), 1)).success, true);
  assert.deepEqual(ws.requests(REQUEST_TYPE.PUT_CONTROL).at(-1).control, { night_light: 1 });
  await flush();
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.NIGHT_LIGHT)), 1);

  await gladys.fake.setValue(device, feature(FEATURE.NIGHT_LIGHT_BRIGHTNESS), 70);
  assert.deepEqual(ws.requests(REQUEST_TYPE.PUT_SETTINGS).at(-1).settings, {
    night_light_brightness: 70,
  });

  await gladys.fake.setValue(device, feature(FEATURE.CAMERA_POWER), 0);
  assert.deepEqual(ws.requests(REQUEST_TYPE.PUT_SETTINGS).at(-1).settings, { sleep_mode: true });
  await flush();
  assert.equal(gladys.fake.lastState(ids.feature(FEATURE.CAMERA_POWER)), 0);

  const refused = await gladys.fake.setValue(device, feature(FEATURE.TEMPERATURE), 3);
  assert.equal(refused.success, false);
  const unknown = await gladys.fake.setValue({ external_id: 'ext:x:y' }, feature('x'), 1);
  assert.equal(unknown.success, false);
  hub.stop();
});

test('a camera unreachable for 2 minutes is reported offline, then online again', async () => {
  const { gladys, hub, clock, ids, WebSocket } = await setup();
  WebSocket.instances[0].close();
  await clock.tick(OFFLINE_GRACE_MS / 2);
  // Back within the grace period: no trigger.
  assert.equal(gladys.fake.sceneEvents.length, 0);
  await flush();
  assert.equal(WebSocket.instances.length, 2);

  WebSocket.instances[1].receive(
    encodePush({ id: 3, type: REQUEST_TYPE.PUT_STATUS, status: { connection_to_server: 0 } }),
  );
  await clock.tick(OFFLINE_GRACE_MS);
  assert.deepEqual(gladys.fake.sceneEvents.at(-1), {
    key: 'camera_connection_changed',
    data: { camera: ids.device, state: 'offline' },
  });
  assert.equal(gladys.fake.transports.at(-1).transport, 'unreachable');

  WebSocket.instances[1].receive(
    encodePush({ id: 4, type: REQUEST_TYPE.PUT_STATUS, status: { connection_to_server: 1 } }),
  );
  await flush();
  assert.deepEqual(gladys.fake.sceneEvents.at(-1).data, { camera: ids.device, state: 'online' });
  assert.equal(gladys.fake.transports.at(-1).transport, 'cloud');
  hub.stop();
});

test('the access token is refreshed before it expires, and stored', async () => {
  const { gladys, hub, api, clock } = await setup();
  await clock.tick(56 * 60_000);
  assert.ok(api.calls.some(([name]) => name === 'refresh'));
  assert.equal(gladys.fake.config[SESSION_KEYS.REFRESH_TOKEN], 'refresh1');
  hub.stop();
});

test('a refused refresh ends the session and says so', async () => {
  const { gladys, hub, api, clock } = await setup();
  api.refreshError = new NanitAuthError('Nanit session expired');
  await clock.tick(56 * 60_000);
  assert.deepEqual(gladys.fake.connectionStatus, {
    connected: false,
    message: MESSAGES.sessionExpired,
  });
  assert.equal(gladys.fake.config[SESSION_KEYS.ACCESS_TOKEN], '');
  assert.equal(hub.cameras.size, 0);
});

test('new credentials end the session; the stored tokens alone change nothing', async () => {
  const { gladys, hub } = await setup();
  await gladys.fake.configUpdated({ ...CREDENTIALS, [SESSION_KEYS.REFRESH_TOKEN]: 'x' });
  assert.equal(hub.cameras.size, 1);
  await gladys.fake.configUpdated({ ...CREDENTIALS, email: 'other@example.com' });
  assert.equal(hub.cameras.size, 0);
  assert.equal(hub.session, null);
  assert.deepEqual(gladys.fake.connectionStatus.message, MESSAGES.notSignedIn);
});

test('a new password forgets the stored tokens, so a restart asks for a new code', async () => {
  const { gladys, hub } = await setup();
  await gladys.fake.configUpdated({ ...gladys.fake.config, password: 'new-secret' });
  assert.equal(hub.session, null);
  assert.equal(gladys.fake.config[SESSION_KEYS.ACCESS_TOKEN], '');
  assert.equal(gladys.fake.config[SESSION_KEYS.REFRESH_TOKEN], '');
  assert.equal(hub.sessionFromConfig(gladys.fake.config), null);
});

test('tokens issued for another account are ignored', async () => {
  const { gladys, api, hub } = await setup({
    config: { ...CREDENTIALS, email: 'new@example.com' },
  });
  assert.equal(api.calls.length, 0);
  assert.equal(gladys.fake.connectionStatus.connected, false);
  hub.stop();
});

test('Nanit unreachable at start: the camera list is retried at the next poll', async () => {
  const clock = new FakeClock();
  const api = new FakeNanitApi(clock);
  const getBabies = api.getBabies.bind(api);
  // The start and its immediate first poll both fail.
  let failures = 2;
  api.getBabies = async (token) => {
    if (failures-- > 0) throw new Error('network down');
    return getBabies(token);
  };
  const gladys = createFakeGladys({
    config: {
      ...CREDENTIALS,
      [SESSION_KEYS.ACCESS_TOKEN]: makeToken('stored', clock.now()),
      [SESSION_KEYS.REFRESH_TOKEN]: 'r',
      [SESSION_KEYS.EMAIL]: CREDENTIALS.email,
    },
  });
  const hub = registerHandlers(gladys, {
    api,
    WebSocket: createFakeWebSocket({ reply: cameraReply }),
    timers: clock,
    now: clock.now,
  });
  await gladys.connect();
  assert.deepEqual(gladys.fake.connectionStatus, {
    connected: false,
    message: MESSAGES.unreachable,
  });
  await clock.tick(EVENTS_POLL_INTERVAL_MS);
  assert.equal(gladys.fake.connectionStatus.connected, true);
  assert.equal(gladys.fake.discoveredDevices.length, 1);
  hub.stop();
});

test('the scan re-reads the cameras of the account', async () => {
  const { gladys, hub, api } = await setup();
  api.babies = [BABY, { uid: 'b2', name: 'Tom', cameraUid: 'CAM2', cameraConnected: true }];
  await gladys.fake.scanRequest();
  assert.equal(gladys.fake.discoveredDevices.length, 2);
  assert.equal(hub.cameras.size, 2);
  api.babies = [BABY];
  await gladys.fake.scanRequest();
  assert.equal(hub.cameras.size, 1);
  hub.stop();
});

test('the Gladys disconnection stops the cameras', async () => {
  const { gladys, hub } = await setup();
  await gladys.disconnect();
  assert.equal(hub.cameras.size, 0);
});

test('a Gladys that refuses the status during a poll stops nothing', async () => {
  const { gladys, hub, api, clock } = await setup();
  api.getEvents = async () => {
    throw new NanitAuthError('refused');
  };
  gladys.setConnectionStatus = async () => {
    throw new Error('Gladys is restarting');
  };
  // The runner fails the test on an unhandled rejection.
  await clock.tick(EVENTS_POLL_INTERVAL_MS);
  assert.equal(hub.session, null, 'signed out');
  hub.stop();
});
