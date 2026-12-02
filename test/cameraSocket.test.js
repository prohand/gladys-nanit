import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CameraSocket,
  KEEPALIVE_INTERVAL_MS,
  SENSOR_REFRESH_INTERVAL_MS,
} from '../src/nanit/cameraSocket.js';
import { MESSAGE_TYPE, REQUEST_TYPE, encodePush } from '../src/nanit/protobuf.js';
import { FakeClock, cameraReply, createFakeWebSocket, flush } from './helpers.js';

function setup(cameraOptions = { reply: cameraReply }) {
  const clock = new FakeClock();
  const WebSocket = createFakeWebSocket(cameraOptions);
  let tokenCount = 0;
  const socket = new CameraSocket({
    cameraUid: 'CAM123',
    getToken: async () => {
      tokenCount += 1;
      return `token${tokenCount}`;
    },
    WebSocket,
    timers: clock,
  });
  const states = [];
  socket.on('state', (state) => states.push(state));
  return { clock, WebSocket, socket, states };
}

test('connects to the cloud relay of the camera with a Bearer token', async () => {
  const { WebSocket, socket } = setup();
  socket.start();
  await flush();
  const [ws] = WebSocket.instances;
  assert.equal(ws.url, 'wss://api.nanit.com/focus/cameras/CAM123/user_connect');
  assert.deepEqual(ws.headers, { Authorization: 'Bearer token1' });
  assert.equal(socket.connected, true);
  socket.stop();
});

test('reads the camera state and enables the sensor push once connected', async () => {
  const { WebSocket, socket, states } = setup();
  socket.start();
  await flush();
  const [ws] = WebSocket.instances;
  const types = ws.sent.map((m) => m.request?.type);
  assert.deepEqual(types, [
    REQUEST_TYPE.GET_STATUS,
    REQUEST_TYPE.GET_SETTINGS,
    REQUEST_TYPE.GET_SENSOR_DATA,
    REQUEST_TYPE.GET_CONTROL,
    REQUEST_TYPE.PUT_CONTROL,
  ]);
  assert.equal(
    ws.requests(REQUEST_TYPE.PUT_CONTROL)[0].control.sensor_data_transfer.temperature,
    true,
  );
  assert.deepEqual(Object.assign({}, ...states), {
    cameraConnected: true,
    firmware: '1.2.3',
    sleepMode: false,
    nightLightBrightness: 40,
    temperature: 21.5,
    humidity: 48.2,
    light: 12,
    nightLight: false,
  });
  socket.stop();
});

test('a push from the camera becomes a state event', async () => {
  const { WebSocket, socket, states } = setup();
  socket.start();
  await flush();
  states.length = 0;
  WebSocket.instances[0].receive(
    encodePush({
      id: 9,
      type: REQUEST_TYPE.PUT_SENSOR_DATA,
      sensor_data: [{ sensor_type: 2, value_milli: 23100 }],
    }),
  );
  assert.deepEqual(states, [{ temperature: 23.1 }]);
  socket.stop();
});

test('sends a keepalive every 25 s and re-reads the sensors every 5 minutes', async () => {
  const { clock, WebSocket, socket } = setup();
  socket.start();
  await flush();
  const [ws] = WebSocket.instances;
  await clock.tick(KEEPALIVE_INTERVAL_MS);
  assert.equal(ws.sent.at(-1).type, MESSAGE_TYPE.KEEPALIVE);
  const before = ws.requests(REQUEST_TYPE.GET_SENSOR_DATA).length;
  await clock.tick(SENSOR_REFRESH_INTERVAL_MS);
  assert.equal(ws.requests(REQUEST_TYPE.GET_SENSOR_DATA).length, before + 1);
  socket.stop();
});

test('commands: night light, brightness and sleep mode', async () => {
  const { WebSocket, socket, states } = setup();
  socket.start();
  await flush();
  const [ws] = WebSocket.instances;
  states.length = 0;
  await socket.setNightLight(true);
  await socket.setNightLightBrightness(150);
  await socket.setSleepMode(true);
  assert.deepEqual(ws.requests(REQUEST_TYPE.PUT_CONTROL).at(-1).control, { night_light: 1 });
  const settings = ws.requests(REQUEST_TYPE.PUT_SETTINGS).map((r) => r.settings);
  assert.deepEqual(settings, [{ night_light_brightness: 100 }, { sleep_mode: true }]);
  assert.deepEqual(states, [
    { nightLight: true },
    { nightLightBrightness: 100 },
    { sleepMode: true },
  ]);
  socket.stop();
});

test('a request the camera refuses or ignores fails', async () => {
  const { clock, WebSocket, socket } = setup({
    reply: (request) =>
      request.type === REQUEST_TYPE.PUT_CONTROL ? { status_code: 500, status_message: 'busy' } : {},
  });
  socket.start();
  await flush();
  await assert.rejects(socket.setNightLight(true), /refused the request \(500 busy\)/);

  const silent = setup({ silent: true });
  silent.socket.start();
  await flush();
  const pending = assert.rejects(silent.socket.refreshSensors(), /did not answer/);
  await silent.clock.tick(10_000);
  await pending;
  silent.socket.stop();
  socket.stop();
  assert.ok(WebSocket.instances.length >= 1);
  assert.ok(clock);
});

test('a dropped connection reconnects with a fresh token, a stopped one does not', async () => {
  const { clock, WebSocket, socket } = setup();
  const events = [];
  socket.on('disconnected', () => events.push('disconnected'));
  socket.start();
  await flush();
  WebSocket.instances[0].close();
  assert.deepEqual(events, ['disconnected']);
  assert.equal(socket.connected, false);
  await assert.rejects(socket.refreshSensors(), /not connected/);
  await clock.tick(5_000);
  await flush();
  assert.equal(WebSocket.instances.length, 2);
  assert.deepEqual(WebSocket.instances[1].headers, { Authorization: 'Bearer token2' });
  assert.equal(socket.connected, true);

  socket.stop();
  await clock.tick(10 * 60_000);
  assert.equal(WebSocket.instances.length, 2);
});
