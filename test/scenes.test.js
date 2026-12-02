import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../src/app.js';
import { SESSION_KEYS } from '../src/config.js';
import { cameraIds } from '../src/devices/camera.js';
import { REQUEST_TYPE } from '../src/nanit/protobuf.js';
import {
  BABY,
  FakeClock,
  FakeNanitApi,
  cameraReply,
  createFakeWebSocket,
  flush,
  makeToken,
} from './helpers.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);

async function setup() {
  const clock = new FakeClock();
  const WebSocket = createFakeWebSocket({ reply: cameraReply });
  const gladys = createFakeGladys({
    config: {
      email: 'parent@example.com',
      password: 'secret',
      [SESSION_KEYS.ACCESS_TOKEN]: makeToken('a', clock.now()),
      [SESSION_KEYS.REFRESH_TOKEN]: 'r',
      [SESSION_KEYS.EMAIL]: 'parent@example.com',
    },
  });
  const hub = registerHandlers(gladys, {
    api: new FakeNanitApi(clock),
    WebSocket,
    timers: clock,
    now: clock.now,
  });
  await gladys.connect();
  await flush();
  return {
    gladys,
    hub,
    ws: WebSocket.instances[0],
    camera: cameraIds(gladys, BABY.cameraUid).device,
  };
}

const outputsOf = (key) =>
  manifest.scene_actions.find((action) => action.key === key).outputs.map((o) => o.key);

test('set_night_light turns the night light on at a brightness, then off', async () => {
  const { gladys, hub, ws, camera } = await setup();
  const on = await gladys.fake.sceneAction('set_night_light', {
    camera,
    state: 'on',
    brightness: 30,
  });
  assert.deepEqual(on, { success: true, data: { outputs: { night_light: true, brightness: 30 } } });
  assert.deepEqual(Object.keys(on.data.outputs), outputsOf('set_night_light'));
  assert.deepEqual(ws.requests(REQUEST_TYPE.PUT_SETTINGS).at(-1).settings, {
    night_light_brightness: 30,
  });
  assert.deepEqual(ws.requests(REQUEST_TYPE.PUT_CONTROL).at(-1).control, { night_light: 1 });

  const off = await gladys.fake.sceneAction('set_night_light', { camera, state: 'off' });
  assert.equal(off.data.outputs.night_light, false);
  assert.deepEqual(ws.requests(REQUEST_TYPE.PUT_CONTROL).at(-1).control, { night_light: 0 });
  hub.stop();
});

test('set_camera_power puts the camera to sleep and wakes it up', async () => {
  const { gladys, hub, ws, camera } = await setup();
  const asleep = await gladys.fake.sceneAction('set_camera_power', { camera, state: 'off' });
  assert.deepEqual(asleep.data.outputs, { camera_on: false });
  assert.deepEqual(ws.requests(REQUEST_TYPE.PUT_SETTINGS).at(-1).settings, { sleep_mode: true });
  const awake = await gladys.fake.sceneAction('set_camera_power', { camera, state: 'on' });
  assert.deepEqual(awake.data.outputs, { camera_on: true });
  assert.deepEqual(Object.keys(awake.data.outputs), outputsOf('set_camera_power'));
  hub.stop();
});

test('refresh_readings returns the fresh sensor values', async () => {
  const { gladys, hub, camera } = await setup();
  const result = await gladys.fake.sceneAction('refresh_readings', { camera });
  assert.deepEqual(result.data.outputs, { temperature: 21.5, humidity: 48.2, light: 12 });
  assert.deepEqual(Object.keys(result.data.outputs), outputsOf('refresh_readings'));
  hub.stop();
});

test('an unknown camera fails the action only', async () => {
  const { gladys, hub } = await setup();
  const result = await gladys.fake.sceneAction('refresh_readings', { camera: 'ext:x:nope' });
  assert.equal(result.success, false);
  assert.match(result.error, /Unknown Nanit camera/);
  hub.stop();
});

test('no scene event is fired by an action (no loops)', async () => {
  const { gladys, hub, camera } = await setup();
  await gladys.fake.sceneAction('set_night_light', { camera, state: 'on' });
  await gladys.fake.sceneAction('set_camera_power', { camera, state: 'off' });
  assert.equal(gladys.fake.sceneEvents.length, 0);
  hub.stop();
});
