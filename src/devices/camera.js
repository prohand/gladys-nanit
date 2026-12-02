// -----------------------------------------------------------------------------
// Device type: NANIT CAMERA (baby monitor).
//
// One Gladys device per camera of the Nanit account. Its external id is built
// from the camera uid Nanit gives the hardware (never from the baby's name,
// which the user can change in the app):
//   ext:<selector>:nanit-camera:<camera_uid>
//
// Features, as in the Home Assistant Nanit integration:
//   - temperature, humidity, light level of the nursery (pushed by the camera);
//   - motion and sound detection (Nanit cloud events, kept "on" 5 minutes);
//   - the night light (on/off and brightness);
//   - the camera power: 1 = awake, 0 = asleep (Nanit "sleep mode").
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';

export const DEVICE_TYPE = 'nanit-camera';

// Feature keys: part of the external ids, so never renamed.
export const FEATURE = {
  TEMPERATURE: 'temperature',
  HUMIDITY: 'humidity',
  LIGHT: 'light',
  MOTION: 'motion',
  SOUND: 'sound',
  NIGHT_LIGHT: 'night-light',
  NIGHT_LIGHT_BRIGHTNESS: 'night-light-brightness',
  CAMERA_POWER: 'camera-power',
};

export function cameraIds(gladys, cameraUid) {
  return gladys.externalIds(DEVICE_TYPE, cameraUid);
}

/**
 * The camera uid behind a device external id, or null when the device is not
 * a Nanit camera of this integration.
 */
export function cameraUidFromExternalId(gladys, externalId) {
  const prefix = gladys.externalId(`${DEVICE_TYPE}:`);
  if (typeof externalId !== 'string' || !externalId.startsWith(prefix)) return null;
  const uid = externalId.slice(prefix.length);
  return uid && !uid.includes(':') ? uid : null;
}

/** The feature key behind a feature external id of a camera device. */
export function featureKeyFromExternalId(deviceExternalId, featureExternalId) {
  const prefix = `${deviceExternalId}:`;
  return featureExternalId?.startsWith(prefix) ? featureExternalId.slice(prefix.length) : null;
}

function feature(ids, key, name, fields) {
  return {
    name,
    external_id: ids.feature(key),
    read_only: true,
    has_feedback: false,
    keep_history: true,
    ...fields,
  };
}

/**
 * The discovery payload of one camera.
 * @param {{ uid: string, name: string, cameraUid: string }} baby
 */
export function buildCameraDevice(gladys, baby) {
  const ids = cameraIds(gladys, baby.cameraUid);
  const binarySensor = { type: DEVICE_FEATURE_TYPES.SENSOR.BINARY, min: 0, max: 1 };
  return {
    name: `Nanit ${baby.name}`,
    external_id: ids.device,
    // Values arrive by push (camera WebSocket) and by the integration's own
    // event poll: Gladys never needs to poll this device.
    should_poll: false,
    params: [{ name: 'baby_uid', value: baby.uid }],
    features: [
      feature(ids, FEATURE.TEMPERATURE, 'Temperature', {
        category: DEVICE_FEATURE_CATEGORIES.TEMPERATURE_SENSOR,
        type: DEVICE_FEATURE_TYPES.SENSOR.DECIMAL,
        unit: DEVICE_FEATURE_UNITS.CELSIUS,
        min: -40,
        max: 85,
      }),
      feature(ids, FEATURE.HUMIDITY, 'Humidity', {
        category: DEVICE_FEATURE_CATEGORIES.HUMIDITY_SENSOR,
        type: DEVICE_FEATURE_TYPES.SENSOR.DECIMAL,
        unit: DEVICE_FEATURE_UNITS.PERCENT,
        min: 0,
        max: 100,
      }),
      feature(ids, FEATURE.LIGHT, 'Light level', {
        category: DEVICE_FEATURE_CATEGORIES.LIGHT_SENSOR,
        type: DEVICE_FEATURE_TYPES.SENSOR.DECIMAL,
        unit: DEVICE_FEATURE_UNITS.LUX,
        min: 0,
        max: 10000,
      }),
      feature(ids, FEATURE.MOTION, 'Motion', {
        category: DEVICE_FEATURE_CATEGORIES.MOTION_SENSOR,
        ...binarySensor,
      }),
      feature(ids, FEATURE.SOUND, 'Sound', {
        category: DEVICE_FEATURE_CATEGORIES.NOISE_SENSOR,
        ...binarySensor,
      }),
      feature(ids, FEATURE.NIGHT_LIGHT, 'Night light', {
        category: DEVICE_FEATURE_CATEGORIES.LIGHT,
        type: DEVICE_FEATURE_TYPES.LIGHT.BINARY,
        min: 0,
        max: 1,
        read_only: false,
        has_feedback: true,
      }),
      feature(ids, FEATURE.NIGHT_LIGHT_BRIGHTNESS, 'Night light brightness', {
        category: DEVICE_FEATURE_CATEGORIES.LIGHT,
        type: DEVICE_FEATURE_TYPES.LIGHT.BRIGHTNESS,
        unit: DEVICE_FEATURE_UNITS.PERCENT,
        min: 0,
        max: 100,
        read_only: false,
        has_feedback: true,
      }),
      feature(ids, FEATURE.CAMERA_POWER, 'Camera on', {
        category: DEVICE_FEATURE_CATEGORIES.SWITCH,
        type: DEVICE_FEATURE_TYPES.SWITCH.BINARY,
        min: 0,
        max: 1,
        read_only: false,
        has_feedback: true,
      }),
    ],
  };
}

/**
 * The feature states a camera state stands for (unknown values are left out).
 * @param {object} state merged camera state (see NanitHub)
 */
export function cameraStates(gladys, cameraUid, state) {
  const ids = cameraIds(gladys, cameraUid);
  const values = {
    [FEATURE.TEMPERATURE]: state.temperature,
    [FEATURE.HUMIDITY]: state.humidity,
    [FEATURE.LIGHT]: state.light,
    [FEATURE.MOTION]: state.motion === undefined ? undefined : state.motion ? 1 : 0,
    [FEATURE.SOUND]: state.sound === undefined ? undefined : state.sound ? 1 : 0,
    [FEATURE.NIGHT_LIGHT]: state.nightLight === undefined ? undefined : state.nightLight ? 1 : 0,
    [FEATURE.NIGHT_LIGHT_BRIGHTNESS]: state.nightLightBrightness,
    [FEATURE.CAMERA_POWER]: state.sleepMode === undefined ? undefined : state.sleepMode ? 0 : 1,
  };
  return Object.entries(values)
    .filter(([, value]) => Number.isFinite(value))
    .map(([key, value]) => ({ device_feature_external_id: ids.feature(key), state: value }));
}
