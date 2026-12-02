// -----------------------------------------------------------------------------
// Dashboard widgets (SDK v0.14+, Gladys 5.1+).
//
// `nursery`: the essentials of one Nanit camera on the dashboard — live
// temperature and humidity tiles, the camera / night light / motion / sound
// status, and two buttons (night light, camera on/off).
//
// Each entry of WIDGETS is keyed by the widget `key` of the manifest and
// exposes `get(hub, { settings, language })` (registered with onWidgetGet)
// and `action(hub, { actionKey, params, settings })` (onWidgetAction).
// The device-bound tiles follow the published states in real time; the
// status rows are refreshed with `requestWidgetRefresh` when they change.
// -----------------------------------------------------------------------------

import { WIDGET_COLORS, createLogger } from '@gladysassistant/integration-sdk';
import { FEATURE, cameraIds, cameraUidFromExternalId } from './devices/camera.js';

const logger = createLogger({ name: 'widgets' });

export const NURSERY_WIDGET = 'nursery';

export const NURSERY_ACTIONS = { NIGHT_LIGHT: 'night_light', CAMERA_POWER: 'camera_power' };

const TEXTS = {
  noCamera: {
    en: 'Choose a Nanit camera in the widget settings, and sign in to Nanit in the integration.',
    fr: "Choisissez une caméra Nanit dans les réglages du widget, et connectez-vous à Nanit dans l'intégration.",
    de: 'Wählen Sie eine Nanit-Kamera in den Widget-Einstellungen und melden Sie sich in der Integration bei Nanit an.',
    es: 'Elija una cámara Nanit en los ajustes del widget e inicie sesión en Nanit en la integración.',
  },
  temperature: { en: 'Temperature', fr: 'Température', de: 'Temperatur', es: 'Temperatura' },
  humidity: { en: 'Humidity', fr: 'Humidité', de: 'Feuchtigkeit', es: 'Humedad' },
  camera: { en: 'Camera', fr: 'Caméra', de: 'Kamera', es: 'Cámara' },
  nightLight: { en: 'Night light', fr: 'Veilleuse', de: 'Nachtlicht', es: 'Luz nocturna' },
  motion: {
    en: 'Last motion',
    fr: 'Dernier mouvement',
    de: 'Letzte Bewegung',
    es: 'Último movimiento',
  },
  sound: { en: 'Last sound', fr: 'Dernier son', de: 'Letztes Geräusch', es: 'Último sonido' },
  online: { en: 'Online', fr: 'En ligne', de: 'Online', es: 'En línea' },
  offline: { en: 'Offline', fr: 'Hors ligne', de: 'Offline', es: 'Sin conexión' },
  asleep: { en: 'Asleep', fr: 'En veille', de: 'Im Ruhemodus', es: 'En reposo' },
  connecting: { en: 'Connecting…', fr: 'Connexion…', de: 'Verbindung…', es: 'Conectando…' },
  on: { en: 'On', fr: 'Allumée', de: 'An', es: 'Encendida' },
  off: { en: 'Off', fr: 'Éteinte', de: 'Aus', es: 'Apagada' },
  unknown: { en: 'Unknown', fr: 'Inconnu', de: 'Unbekannt', es: 'Desconocido' },
  none: {
    en: 'None recently',
    fr: 'Aucun récemment',
    de: 'Keine kürzlich',
    es: 'Ninguno reciente',
  },
  lightOn: { en: 'Light on', fr: 'Allumer', de: 'Licht an', es: 'Encender' },
  lightOff: { en: 'Light off', fr: 'Éteindre', de: 'Licht aus', es: 'Apagar' },
  wake: { en: 'Wake camera', fr: 'Réveiller', de: 'Kamera wecken', es: 'Despertar' },
  sleep: { en: 'Camera to sleep', fr: 'Mettre en veille', de: 'Ruhemodus', es: 'Poner en reposo' },
  done: { en: 'Done', fr: 'C’est fait', de: 'Erledigt', es: 'Hecho' },
};

function text(key, language) {
  return TEXTS[key][language] ?? TEXTS[key].en;
}

/** "5 min ago" in the user's language. */
export function timeAgo(seconds, nowMs, language) {
  const minutes = Math.max(0, Math.round((nowMs / 1000 - seconds) / 60));
  if (minutes < 60) {
    return (
      {
        en: `${minutes} min ago`,
        fr: `il y a ${minutes} min`,
        de: `vor ${minutes} Min.`,
        es: `hace ${minutes} min`,
      }[language] ?? `${minutes} min ago`
    );
  }
  const hours = Math.round(minutes / 60);
  return (
    {
      en: `${hours} h ago`,
      fr: `il y a ${hours} h`,
      de: `vor ${hours} Std.`,
      es: `hace ${hours} h`,
    }[language] ?? `${hours} h ago`
  );
}

function cameraStatus(summary, language) {
  if (summary.online === false) {
    return { value: text('offline', language), color: WIDGET_COLORS.DANGER };
  }
  if (summary.state.sleepMode)
    return { value: text('asleep', language), color: WIDGET_COLORS.WARNING };
  if (summary.online) return { value: text('online', language), color: WIDGET_COLORS.SUCCESS };
  return { value: text('connecting', language), color: WIDGET_COLORS.NEUTRAL };
}

function eventStatus(summary, type, now, language) {
  const time = summary.lastEventTime[type];
  if (time === undefined) return { value: text('none', language), color: WIDGET_COLORS.NEUTRAL };
  return {
    value: timeAgo(time, now, language),
    color: summary.state[type] ? WIDGET_COLORS.WARNING : WIDGET_COLORS.NEUTRAL,
  };
}

function summaryOrNull(hub, externalId) {
  try {
    return hub.cameraSummary(externalId);
  } catch {
    return null;
  }
}

export const WIDGETS = {
  [NURSERY_WIDGET]: {
    async get(hub, { settings, language = 'en' }) {
      const now = hub.now();
      const externalId = settings?.camera;
      const summary = summaryOrNull(hub, externalId);
      if (!summary) {
        return {
          ttl_seconds: 60,
          components: [{ type: 'text', text: text('noCamera', language) }],
        };
      }
      const cameraUid = cameraUidFromExternalId(hub.gladys, externalId);
      const ids = cameraIds(hub.gladys, cameraUid);
      const { state } = summary;
      const nightLightKnown = state.nightLight !== undefined;
      return {
        ttl_seconds: 60,
        components: [
          { type: 'text', variant: 'heading', text: summary.name.slice(0, 40) },
          {
            type: 'value',
            label: text('temperature', language),
            device_feature: ids.feature(FEATURE.TEMPERATURE),
            icon: 'thermometer',
          },
          {
            type: 'value',
            label: text('humidity', language),
            device_feature: ids.feature(FEATURE.HUMIDITY),
            icon: 'droplet',
          },
          {
            type: 'status',
            items: [
              { label: text('camera', language), ...cameraStatus(summary, language) },
              {
                label: text('nightLight', language),
                value: text(
                  !nightLightKnown ? 'unknown' : state.nightLight ? 'on' : 'off',
                  language,
                ),
                color: state.nightLight ? WIDGET_COLORS.INFO : WIDGET_COLORS.NEUTRAL,
              },
              { label: text('motion', language), ...eventStatus(summary, 'motion', now, language) },
              { label: text('sound', language), ...eventStatus(summary, 'sound', now, language) },
            ],
          },
          {
            type: 'button',
            label: text(state.nightLight ? 'lightOff' : 'lightOn', language),
            icon: 'moon',
            style: 'primary',
            action: { key: NURSERY_ACTIONS.NIGHT_LIGHT, params: { on: !state.nightLight } },
          },
          {
            type: 'button',
            label: text(state.sleepMode ? 'wake' : 'sleep', language),
            icon: 'power',
            style: 'secondary',
            action: {
              key: NURSERY_ACTIONS.CAMERA_POWER,
              params: { on: Boolean(state.sleepMode) },
              // Putting the camera to sleep stops the monitoring: ask first.
              confirm: !state.sleepMode,
            },
          },
        ],
      };
    },

    async action(hub, { actionKey, params, settings }) {
      logger.info(`Widget action ${actionKey} <- ${settings?.camera}`);
      if (actionKey === NURSERY_ACTIONS.NIGHT_LIGHT) {
        await hub.setNightLight(settings.camera, Boolean(params?.on));
      } else if (actionKey === NURSERY_ACTIONS.CAMERA_POWER) {
        await hub.setCameraPower(settings.camera, Boolean(params?.on));
      } else {
        throw new Error(`Unknown widget action: ${actionKey}`);
      }
      return TEXTS.done;
    },
  },
};

/** Nudge open dashboards: the status rows changed. Rate-limited core-side. */
export function refreshWidgets(gladys) {
  for (const key of Object.keys(WIDGETS)) gladys.requestWidgetRefresh(key);
}
