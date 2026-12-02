// -----------------------------------------------------------------------------
// SDK wiring: registers every handler on a Gladys client and returns the hub.
//
// Shared by index.js (real client) and the tests (the SDK's fake Gladys), so
// the tests exercise the exact handlers production runs.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { normalizeConfig } from './config.js';
import { NanitHub } from './hub.js';
import { SCENE_ACTIONS } from './scenes.js';
import { WIDGETS, refreshWidgets } from './widgets.js';

const logger = createLogger({ name: 'app' });

// Keys of the manifest `actions` (buttons of the Configuration screen).
export const MANIFEST_ACTIONS = {
  REQUEST_CODE: 'request_code',
  VERIFY_CODE: 'verify_code',
};

/**
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
 * @param {ConstructorParameters<typeof NanitHub>[1]} [hubOptions] injected
 *   Nanit API, WebSocket and timers (tests)
 */
export function registerHandlers(gladys, hubOptions = {}) {
  const hub = new NanitHub(gladys, { onChange: () => refreshWidgets(gladys), ...hubOptions });

  // Discovery: re-read the cameras of the account.
  gladys.onScanRequest(async () => {
    if (!hub.session) {
      await gladys.publishDiscoveredDevices([]);
      return;
    }
    await hub.refreshBabies();
  });

  // Commands on the controllable features (night light, camera power).
  gladys.onSetValue(async (device, feature, value) => {
    logger.info(`onSetValue <- ${feature.external_id} = ${value}`);
    await hub.setValue(device, feature, value);
  });

  // Sign-in: Nanit protects every account with a code sent by SMS or e-mail.
  gladys.onAction(MANIFEST_ACTIONS.REQUEST_CODE, () => hub.requestCode());
  gladys.onAction(MANIFEST_ACTIONS.VERIFY_CODE, (fields) => hub.verifyCode(fields.code));

  for (const [actionKey, handler] of Object.entries(SCENE_ACTIONS)) {
    gladys.onSceneAction(actionKey, (fields) => handler(hub, { fields }));
  }

  for (const [widgetKey, widget] of Object.entries(WIDGETS)) {
    gladys.onWidgetGet(widgetKey, (request) => widget.get(hub, request));
    gladys.onWidgetAction(widgetKey, (actionKey, params, { settings }) =>
      widget.action(hub, { actionKey, params, settings }),
    );
  }

  gladys.onConfigUpdated(async (config) => {
    logger.info('onConfigUpdated -> new configuration received');
    await hub.applyConfig(normalizeConfig(config));
  });

  // (Re)connected to Gladys: start from the stored config and session.
  gladys.on('connected', async () => {
    try {
      await hub.start(normalizeConfig(await gladys.getConfig()));
      refreshWidgets(gladys);
    } catch (err) {
      logger.error('Post-connection initialization failed', err);
      await gladys
        .setConnectionStatus(false, {
          en: 'Initialization failed, check the integration logs.',
          fr: "L'initialisation a échoué, consultez les logs de l'intégration.",
          de: 'Initialisierung fehlgeschlagen, prüfen Sie die Logs der Integration.',
          es: 'La inicialización ha fallado, consulte los registros de la integración.',
        })
        .catch(() => {});
    }
  });

  gladys.on('disconnected', () => hub.stop());

  return hub;
}
