// -----------------------------------------------------------------------------
// Device registry.
//
// The Nanit integration has a single device type, the camera (baby monitor),
// published once per camera of the account by NanitHub (src/hub.js). This
// module lists it, with the scene triggers its devices fire: each one must be
// declared in the manifest `scene_triggers` field, or the core answers 404
// (see test/manifest.test.js).
// -----------------------------------------------------------------------------

import { TRIGGERS } from '../hub.js';
import { DEVICE_TYPE } from './camera.js';

export const DEVICE_BLUEPRINTS = [
  {
    key: DEVICE_TYPE,
    sceneTriggers: [TRIGGERS.MOTION, TRIGGERS.SOUND, TRIGGERS.CONNECTION],
  },
];

export const SCENE_TRIGGER_KEYS = DEVICE_BLUEPRINTS.flatMap((bp) => bp.sceneTriggers ?? []);
