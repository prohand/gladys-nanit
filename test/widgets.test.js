import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../src/app.js';
import { SESSION_KEYS } from '../src/config.js';
import { FEATURE, cameraIds } from '../src/devices/camera.js';
import { REQUEST_TYPE } from '../src/nanit/protobuf.js';
import { NURSERY_WIDGET, timeAgo } from '../src/widgets.js';
import {
  BABY,
  FakeClock,
  FakeNanitApi,
  cameraReply,
  createFakeWebSocket,
  flush,
  makeToken,
} from './helpers.js';

async function setup() {
  const clock = new FakeClock();
  const api = new FakeNanitApi(clock);
  api.events[BABY.uid] = [{ type: 'MOTION', time: clock.now() / 1000 - 120 }];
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
  const hub = registerHandlers(gladys, { api, WebSocket, timers: clock, now: clock.now });
  await gladys.connect();
  await flush();
  const ids = cameraIds(gladys, BABY.cameraUid);
  return { gladys, hub, ids, ws: WebSocket.instances[0] };
}

test('the nursery widget content is rendered exactly as sent, in every language', async () => {
  const { gladys, hub, ids } = await setup();
  for (const language of ['en', 'fr', 'de', 'es']) {
    const { data } = await gladys.fake.widgetGet(NURSERY_WIDGET, {
      settings: { camera: ids.device },
      language,
    });
    // [] = nothing the core would drop, truncate or trim to the content budget.
    assert.deepEqual(validateWidgetContent(data.content), [], language);
  }
  hub.stop();
});

test('the widget shows live tiles and the camera status', async () => {
  const { gladys, hub, ids } = await setup();
  const { data } = await gladys.fake.widgetGet(NURSERY_WIDGET, {
    settings: { camera: ids.device },
    language: 'fr',
  });
  const { components } = data.content;
  assert.deepEqual(
    components.filter((c) => c.type === 'value').map((c) => c.device_feature),
    [ids.feature(FEATURE.TEMPERATURE), ids.feature(FEATURE.HUMIDITY)],
  );
  const status = components.find((c) => c.type === 'status').items;
  assert.deepEqual(
    status.map((item) => [item.label, item.value]),
    [
      ['Caméra', 'En ligne'],
      ['Veilleuse', 'Éteinte'],
      ['Dernier mouvement', 'il y a 2 min'],
      ['Dernier son', 'Aucun récemment'],
    ],
  );
  hub.stop();
});

test('without a chosen camera the widget explains what to do', async () => {
  const { gladys, hub } = await setup();
  const { data } = await gladys.fake.widgetGet(NURSERY_WIDGET, { settings: {}, language: 'es' });
  assert.deepEqual(validateWidgetContent(data.content), []);
  assert.match(data.content.components[0].text, /Elija una cámara Nanit/);
  hub.stop();
});

test('the widget buttons drive the night light and the camera power', async () => {
  const { gladys, hub, ids, ws } = await setup();
  const settings = { camera: ids.device };
  const result = await gladys.fake.widgetAction(
    NURSERY_WIDGET,
    'night_light',
    { on: true },
    { settings },
  );
  assert.equal(result.success, true);
  assert.deepEqual(ws.requests(REQUEST_TYPE.PUT_CONTROL).at(-1).control, { night_light: 1 });
  await gladys.fake.widgetAction(NURSERY_WIDGET, 'camera_power', { on: false }, { settings });
  assert.deepEqual(ws.requests(REQUEST_TYPE.PUT_SETTINGS).at(-1).settings, { sleep_mode: true });
  const unknown = await gladys.fake.widgetAction(NURSERY_WIDGET, 'nope', {}, { settings });
  assert.equal(unknown.success, false);
  // The status rows changed: open dashboards are nudged.
  assert.ok(gladys.fake.widgetRefreshes.includes(NURSERY_WIDGET));
  hub.stop();
});

test('timeAgo reads in minutes, then hours', () => {
  const now = 10_000_000;
  assert.equal(timeAgo(now / 1000 - 300, now, 'en'), '5 min ago');
  assert.equal(timeAgo(now / 1000 - 7200, now, 'de'), 'vor 2 Std.');
  assert.equal(timeAgo(now / 1000 - 60, now, 'xx'), '1 min ago');
});
