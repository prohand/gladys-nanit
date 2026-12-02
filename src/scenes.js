// -----------------------------------------------------------------------------
// Scene actions (SDK v0.14+, Gladys 5.1+).
//
// Each action is declared in the manifest `scene_actions` field (key, label,
// `fields`, scalar `outputs`) and handled here, keyed by that same `key`;
// index.js registers every entry with `gladys.onSceneAction(key, ...)`.
//
//   - `fields` arrive RESOLVED (scene variables substituted, defaults applied,
//     validated by the core); `camera` is the chosen device external_id;
//   - the resolved object carries the declared `outputs`;
//   - throwing fails THIS action only: the scene logs it and continues;
//   - no scene event is ever fired as a consequence of an action (no loops).
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';

const logger = createLogger({ name: 'scenes' });

const isOn = (value) => value === true || value === 'on' || value === 1 || value === '1';

export const SCENE_ACTIONS = {
  async set_night_light(hub, { fields }) {
    logger.info(`Scene action set_night_light <- ${fields.camera} ${fields.state}`);
    const brightness =
      fields.brightness === undefined || fields.brightness === null || fields.brightness === ''
        ? undefined
        : Number(fields.brightness);
    const state = await hub.setNightLight(fields.camera, isOn(fields.state), brightness);
    return {
      night_light: Boolean(state.nightLight),
      brightness: state.nightLightBrightness ?? null,
    };
  },

  async set_camera_power(hub, { fields }) {
    logger.info(`Scene action set_camera_power <- ${fields.camera} ${fields.state}`);
    const state = await hub.setCameraPower(fields.camera, isOn(fields.state));
    return { camera_on: state.sleepMode === undefined ? isOn(fields.state) : !state.sleepMode };
  },

  async refresh_readings(hub, { fields }) {
    logger.info(`Scene action refresh_readings <- ${fields.camera}`);
    const state = await hub.refreshReadings(fields.camera);
    return {
      temperature: state.temperature ?? null,
      humidity: state.humidity ?? null,
      light: state.light ?? null,
    };
  },
};
