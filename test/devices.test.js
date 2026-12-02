import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import {
  FEATURE,
  buildCameraDevice,
  cameraIds,
  cameraStates,
  cameraUidFromExternalId,
  featureKeyFromExternalId,
} from '../src/devices/camera.js';
import { BABY } from './helpers.js';

const gladys = createFakeGladys();

test('Gladys accepts the discovery payload', async () => {
  // The SDK fake checks it like the host API: external_id prefix, known
  // category/type/unit, and the columns Gladys needs to create a feature.
  const fresh = createFakeGladys();
  await fresh.publishDiscoveredDevices([buildCameraDevice(fresh, BABY)]);
  assert.equal(fresh.fake.discoveredDevices.length, 1);
});

test('every feature carries name, min, max, read_only and has_feedback', () => {
  // Gladys stores them NOT NULL: a missing one fails when the user clicks "Add".
  for (const feature of buildCameraDevice(gladys, BABY).features) {
    assert.equal(typeof feature.name, 'string', `${feature.external_id}: name`);
    assert.ok(Number.isFinite(feature.min), `${feature.external_id}: min`);
    assert.ok(Number.isFinite(feature.max), `${feature.external_id}: max`);
    assert.ok(feature.min <= feature.max, `${feature.external_id}: min <= max`);
    assert.equal(typeof feature.read_only, 'boolean', `${feature.external_id}: read_only`);
    assert.equal(typeof feature.has_feedback, 'boolean', `${feature.external_id}: has_feedback`);
  }
});

test('external ids come from the camera uid, never from the baby name', () => {
  const device = buildCameraDevice(gladys, BABY);
  const renamed = buildCameraDevice(gladys, { ...BABY, name: 'Other name' });
  assert.equal(device.external_id, 'ext:test-integration:nanit-camera:CAM123');
  assert.deepEqual(
    renamed.features.map((f) => f.external_id),
    device.features.map((f) => f.external_id),
  );
  assert.equal(device.name, 'Nanit Léa');
  assert.equal(device.should_poll, false);
});

test('only the night light and the camera power are controllable', () => {
  const writable = buildCameraDevice(gladys, BABY)
    .features.filter((f) => !f.read_only)
    .map((f) => featureKeyFromExternalId(cameraIds(gladys, BABY.cameraUid).device, f.external_id));
  assert.deepEqual(writable, [
    FEATURE.NIGHT_LIGHT,
    FEATURE.NIGHT_LIGHT_BRIGHTNESS,
    FEATURE.CAMERA_POWER,
  ]);
});

test('cameraUidFromExternalId only accepts this integration camera ids', () => {
  const ids = cameraIds(gladys, 'CAM9');
  assert.equal(cameraUidFromExternalId(gladys, ids.device), 'CAM9');
  assert.equal(cameraUidFromExternalId(gladys, ids.feature('motion')), null);
  assert.equal(cameraUidFromExternalId(gladys, 'ext:other:nanit-camera:CAM9'), null);
  assert.equal(cameraUidFromExternalId(gladys, undefined), null);
});

test('cameraStates maps the camera state to feature states, unknown values left out', () => {
  const ids = cameraIds(gladys, BABY.cameraUid);
  const states = cameraStates(gladys, BABY.cameraUid, {
    temperature: 21.5,
    motion: true,
    sound: false,
    nightLight: true,
    sleepMode: true,
  });
  assert.deepEqual(states, [
    { device_feature_external_id: ids.feature(FEATURE.TEMPERATURE), state: 21.5 },
    { device_feature_external_id: ids.feature(FEATURE.MOTION), state: 1 },
    { device_feature_external_id: ids.feature(FEATURE.SOUND), state: 0 },
    { device_feature_external_id: ids.feature(FEATURE.NIGHT_LIGHT), state: 1 },
    // Asleep = camera off.
    { device_feature_external_id: ids.feature(FEATURE.CAMERA_POWER), state: 0 },
  ]);
});
