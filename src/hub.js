// -----------------------------------------------------------------------------
// NanitHub: the Nanit account, as seen from Gladys.
//
// Owns everything that talks to Nanit and turns it into Gladys calls:
//   - the session: sign-in with the verification code Nanit sends, token
//     refresh, tokens stored in the integration config (keys outside the
//     config_schema, never shown in the UI) so a restart needs no new code;
//   - the discovery: one Gladys device per camera of the account;
//   - one CameraSocket per camera: its pushed values become device states;
//   - the cloud events poll (every 30 s): motion and sound, as device states
//     ("on" for 5 minutes after the last event, as in the Home Assistant
//     integration) and as scene triggers;
//   - the commands of the features, scene actions and widget buttons.
//
// The Gladys client, the Nanit REST client, the WebSocket class and the clock
// are injected: the tests drive it all without network.
// -----------------------------------------------------------------------------

import { createLogger, DEVICE_TRANSPORTS } from '@gladysassistant/integration-sdk';
import { NanitApi, NanitAuthError, NanitMfaRequiredError, tokenExpiry } from './nanit/api.js';
import { CameraSocket } from './nanit/cameraSocket.js';
import {
  FEATURE,
  buildCameraDevice,
  cameraIds,
  cameraStates,
  cameraUidFromExternalId,
  featureKeyFromExternalId,
} from './devices/camera.js';
import { SESSION_KEYS, hasCredentials } from './config.js';

const logger = createLogger({ name: 'nanit' });

export const EVENTS_POLL_INTERVAL_MS = 30_000;
// A motion or sound event keeps its feature "on" this long (Home Assistant
// integration: CLOUD_EVENT_WINDOW).
export const EVENT_WINDOW_MS = 5 * 60_000;
// A camera unreachable this long is reported offline (a token refresh or a
// relay hiccup reconnects in seconds and must not fire the trigger).
export const OFFLINE_GRACE_MS = 2 * 60_000;
// Refresh the access token this long before it expires.
const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;
// Validity assumed for a token whose expiry cannot be read.
const DEFAULT_TOKEN_TTL_MS = 60 * 60_000;
// Re-read the list of cameras this often (a camera added in the app).
const BABIES_REFRESH_INTERVAL_MS = 30 * 60_000;

// Scene trigger keys, as declared in the manifest `scene_triggers`.
export const TRIGGERS = {
  MOTION: 'motion_detected',
  SOUND: 'sound_detected',
  CONNECTION: 'camera_connection_changed',
};

const EVENT_TYPES = { MOTION: 'motion', SOUND: 'sound' };

export const MESSAGES = {
  notSignedIn: {
    en: 'Not signed in: fill in your Nanit e-mail and password, save, then click "Send a verification code".',
    fr: "Non connecté : renseignez l'e-mail et le mot de passe Nanit, enregistrez, puis cliquez sur « Envoyer un code de vérification ».",
    de: 'Nicht angemeldet: Nanit-E-Mail und Passwort eingeben, speichern und dann auf „Bestätigungscode senden“ klicken.',
    es: 'Sin sesión: introduzca el correo y la contraseña de Nanit, guarde y pulse «Enviar un código de verificación».',
  },
  codeSent: {
    en: 'Nanit sent you a verification code (SMS or e-mail): enter it in "Validate the verification code".',
    fr: 'Nanit vous a envoyé un code de vérification (SMS ou e-mail) : saisissez-le dans « Valider le code de vérification ».',
    de: 'Nanit hat Ihnen einen Bestätigungscode gesendet (SMS oder E-Mail): Geben Sie ihn unter „Bestätigungscode prüfen“ ein.',
    es: 'Nanit le ha enviado un código de verificación (SMS o correo): introdúzcalo en «Validar el código de verificación».',
  },
  noPendingCode: {
    en: 'Click "Send a verification code" first, then enter the code you receive.',
    fr: "Cliquez d'abord sur « Envoyer un code de vérification », puis saisissez le code reçu.",
    de: 'Klicken Sie zuerst auf „Bestätigungscode senden“ und geben Sie dann den erhaltenen Code ein.',
    es: 'Pulse primero «Enviar un código de verificación» y luego introduzca el código recibido.',
  },
  missingCredentials: {
    en: 'Fill in your Nanit e-mail and password and save the configuration first.',
    fr: "Renseignez d'abord l'e-mail et le mot de passe Nanit, puis enregistrez la configuration.",
    de: 'Geben Sie zuerst Ihre Nanit-E-Mail und Ihr Passwort ein und speichern Sie die Konfiguration.',
    es: 'Introduzca primero el correo y la contraseña de Nanit y guarde la configuración.',
  },
  badCredentials: {
    en: 'Nanit refused the e-mail or the password.',
    fr: "Nanit a refusé l'e-mail ou le mot de passe.",
    de: 'Nanit hat die E-Mail oder das Passwort abgelehnt.',
    es: 'Nanit ha rechazado el correo o la contraseña.',
  },
  badCode: {
    en: 'Nanit refused the code: it may have expired. Ask for a new one.',
    fr: 'Nanit a refusé le code : il a peut-être expiré. Demandez-en un nouveau.',
    de: 'Nanit hat den Code abgelehnt: Er ist vielleicht abgelaufen. Fordern Sie einen neuen an.',
    es: 'Nanit ha rechazado el código: puede haber caducado. Solicite uno nuevo.',
  },
  sessionExpired: {
    en: 'The Nanit session expired: click "Send a verification code" to sign in again.',
    fr: 'La session Nanit a expiré : cliquez sur « Envoyer un code de vérification » pour vous reconnecter.',
    de: 'Die Nanit-Sitzung ist abgelaufen: Klicken Sie auf „Bestätigungscode senden“, um sich erneut anzumelden.',
    es: 'La sesión de Nanit ha caducado: pulse «Enviar un código de verificación» para volver a conectarse.',
  },
  unreachable: {
    en: 'Nanit cannot be reached right now: the integration retries on its own.',
    fr: "Nanit est injoignable pour le moment : l'intégration réessaie toute seule.",
    de: 'Nanit ist gerade nicht erreichbar: Die Integration versucht es selbst erneut.',
    es: 'Nanit no está disponible ahora mismo: la integración lo reintenta sola.',
  },
};

function connectedMessage(count) {
  return {
    en: `Signed in, ${count} camera(s) found.`,
    fr: `Connecté, ${count} caméra(s) trouvée(s).`,
    de: `Angemeldet, ${count} Kamera(s) gefunden.`,
    es: `Conectado, ${count} cámara(s) encontrada(s).`,
  };
}

export class NanitHub {
  /**
   * @param {import('@gladysassistant/integration-sdk').GladysIntegration} gladys
   * @param {object} [options]
   * @param {NanitApi} [options.api]
   * @param {typeof WebSocket} [options.WebSocket]
   * @param {object} [options.timers] setTimeout/clearTimeout/setInterval/clearInterval
   * @param {() => number} [options.now]
   * @param {() => void} [options.onChange]
   */
  constructor(
    gladys,
    { api = new NanitApi(), WebSocket, timers = globalThis, now = Date.now, onChange } = {},
  ) {
    this.gladys = gladys;
    // Called when what the dashboard widget shows changes (status rows).
    this.onChange = onChange ?? (() => {});
    this.api = api;
    this.WebSocket = WebSocket;
    this.timers = timers;
    this.now = now;
    this.config = {};
    this.session = null; // { accessToken, refreshToken, expiresAt, email }
    this.mfaToken = null;
    this.refreshing = null;
    this.babies = [];
    // cameraUid -> { baby, socket, state, online, offlineTimer, lastEventTime }
    this.cameras = new Map();
    this.intervals = [];
    this.running = false;
    this.babiesLoaded = false;
  }

  // --- Lifecycle --------------------------------------------------------------

  /** (Re)start from a configuration: on every connection to Gladys. */
  async start(config) {
    this.stop();
    this.config = config;
    this.session = this.sessionFromConfig(config);
    if (!this.session) {
      await this.reportStatus(false, MESSAGES.notSignedIn);
      return;
    }
    await this.startSession();
  }

  /** Stop every timer and camera connection (the session stays in memory). */
  stop() {
    this.running = false;
    this.babiesLoaded = false;
    for (const interval of this.intervals) this.timers.clearInterval(interval);
    this.intervals = [];
    for (const camera of this.cameras.values()) {
      camera.socket.stop();
      this.timers.clearTimeout(camera.offlineTimer);
    }
    this.cameras.clear();
  }

  /**
   * The user saved the configuration (or the integration stored its tokens).
   * New credentials end the session; anything else keeps it running.
   */
  async applyConfig(config) {
    const previous = this.config;
    this.config = config;
    if (config.email === previous.email && config.password === previous.password) return;
    logger.info('Nanit credentials changed: signing out');
    this.stop();
    this.session = null;
    this.mfaToken = null;
    // Forget the stored tokens too: a new password on the same e-mail must not
    // bring the old session back at the next restart.
    if (config[SESSION_KEYS.ACCESS_TOKEN] || config[SESSION_KEYS.REFRESH_TOKEN]) {
      await this.persistSession();
    }
    await this.reportStatus(false, MESSAGES.notSignedIn);
  }

  sessionFromConfig(config) {
    const accessToken = config[SESSION_KEYS.ACCESS_TOKEN];
    const refreshToken = config[SESSION_KEYS.REFRESH_TOKEN];
    // Tokens belong to the account they were issued for.
    if (!accessToken || !refreshToken || config[SESSION_KEYS.EMAIL] !== config.email) return null;
    return {
      accessToken,
      refreshToken,
      expiresAt: tokenExpiry(accessToken) ?? 0,
      email: config.email,
    };
  }

  async startSession() {
    try {
      await this.refreshBabies();
    } catch (err) {
      if (err instanceof NanitAuthError) {
        await this.signOut();
        return;
      }
      logger.warn(`Nanit unreachable at start: ${err.message}`);
      await this.reportStatus(false, MESSAGES.unreachable);
    }
    this.running = true;
    this.intervals.push(
      this.timers.setInterval(() => this.pollEvents(), EVENTS_POLL_INTERVAL_MS),
      this.timers.setInterval(() => {
        this.refreshBabies().catch((err) =>
          logger.warn(`Camera list refresh failed: ${err.message}`),
        );
      }, BABIES_REFRESH_INTERVAL_MS),
    );
    await this.pollEvents();
  }

  // --- Session ----------------------------------------------------------------

  /** Manifest action: sign in, which makes Nanit send a verification code. */
  async requestCode() {
    if (!hasCredentials(this.config)) return MESSAGES.missingCredentials;
    try {
      const tokens = await this.api.login(this.config.email, this.config.password);
      // An account without two-step verification is signed in at once.
      await this.saveSession(tokens);
      return connectedMessage(this.babies.length);
    } catch (err) {
      if (err instanceof NanitMfaRequiredError) {
        this.mfaToken = err.mfaToken;
        return MESSAGES.codeSent;
      }
      if (err instanceof NanitAuthError) return MESSAGES.badCredentials;
      throw err;
    }
  }

  /** Manifest action: finish the sign-in with the code Nanit sent. */
  async verifyCode(code) {
    if (!hasCredentials(this.config)) return MESSAGES.missingCredentials;
    if (!this.mfaToken) return MESSAGES.noPendingCode;
    const mfaCode = String(code ?? '').trim();
    try {
      const tokens = await this.api.login(this.config.email, this.config.password, {
        mfaToken: this.mfaToken,
        mfaCode,
      });
      this.mfaToken = null;
      await this.saveSession(tokens);
      return connectedMessage(this.babies.length);
    } catch (err) {
      if (err instanceof NanitAuthError || err instanceof NanitMfaRequiredError) {
        return MESSAGES.badCode;
      }
      throw err;
    }
  }

  async saveSession({ accessToken, refreshToken }) {
    this.session = {
      accessToken,
      refreshToken,
      expiresAt: tokenExpiry(accessToken) ?? this.now() + DEFAULT_TOKEN_TTL_MS,
      email: this.config.email,
    };
    await this.persistSession();
    this.stop();
    await this.startSession();
  }

  async persistSession() {
    // Keys outside the config_schema: internal storage, never shown in the UI.
    const stored = {
      [SESSION_KEYS.ACCESS_TOKEN]: this.session?.accessToken ?? '',
      [SESSION_KEYS.REFRESH_TOKEN]: this.session?.refreshToken ?? '',
      [SESSION_KEYS.EMAIL]: this.session?.email ?? '',
    };
    Object.assign(this.config, stored);
    try {
      await this.gladys.setConfig(stored);
    } catch (err) {
      // The session still works until the next restart.
      logger.warn(`Could not store the Nanit session: ${err.message}`);
    }
  }

  /**
   * Never throws: called from timers nobody awaits, where a Gladys that is
   * restarting would otherwise stop the container.
   */
  async reportStatus(connected, message) {
    try {
      await this.gladys.setConnectionStatus(connected, message);
    } catch (err) {
      logger.warn(`Could not report the connection status: ${err.message}`);
    }
  }

  async signOut() {
    logger.warn('Nanit refused the session: sign in again');
    this.stop();
    this.session = null;
    await this.persistSession();
    await this.reportStatus(false, MESSAGES.sessionExpired);
  }

  /** A valid access token, refreshed when it is about to expire. */
  async getAccessToken() {
    if (!this.session) throw new NanitAuthError('Not signed in to Nanit');
    if (this.session.expiresAt - this.now() > TOKEN_REFRESH_MARGIN_MS) {
      return this.session.accessToken;
    }
    // One refresh at a time: the cameras and the poll ask together.
    this.refreshing ??= this.refreshToken().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  async refreshToken() {
    const { accessToken, refreshToken } = this.session;
    try {
      const tokens = await this.api.refresh(accessToken, refreshToken);
      this.session = {
        ...this.session,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokenExpiry(tokens.accessToken) ?? this.now() + DEFAULT_TOKEN_TTL_MS,
      };
      await this.persistSession();
      return this.session.accessToken;
    } catch (err) {
      if (err instanceof NanitAuthError) {
        await this.signOut();
        throw err;
      }
      // Nanit unreachable: the current token may still be valid.
      if (this.session && this.session.expiresAt > this.now()) return this.session.accessToken;
      throw err;
    }
  }

  // --- Cameras ----------------------------------------------------------------

  async refreshBabies() {
    const token = await this.getAccessToken();
    const babies = (await this.api.getBabies(token)).filter((baby) => baby.cameraUid);
    this.babies = babies;
    await this.gladys.publishDiscoveredDevices(this.buildDevices());
    for (const baby of babies) {
      const camera = this.cameras.get(baby.cameraUid);
      if (camera) {
        camera.baby = baby;
      } else {
        this.startCamera(baby);
      }
    }
    for (const [cameraUid, camera] of this.cameras) {
      if (!babies.some((baby) => baby.cameraUid === cameraUid)) {
        camera.socket.stop();
        this.timers.clearTimeout(camera.offlineTimer);
        this.cameras.delete(cameraUid);
      }
    }
    this.babiesLoaded = true;
    await this.reportStatus(true, connectedMessage(babies.length));
  }

  buildDevices() {
    return this.babies.map((baby) => buildCameraDevice(this.gladys, baby));
  }

  startCamera(baby) {
    const socket = new CameraSocket({
      cameraUid: baby.cameraUid,
      getToken: () => this.getAccessToken(),
      WebSocket: this.WebSocket,
      timers: this.timers,
    });
    const camera = {
      baby,
      socket,
      state: {},
      online: null,
      offlineTimer: null,
      // type -> time (s) of the newest event seen; null until the first poll.
      lastEventTime: null,
    };
    this.cameras.set(baby.cameraUid, camera);
    socket.on('state', (values) => this.onCameraState(camera, values));
    socket.on('connected', () => this.updateOnline(camera));
    socket.on('disconnected', () => this.updateOnline(camera));
    socket.start();
  }

  onCameraState(camera, values) {
    Object.assign(camera.state, values);
    this.publishStates(camera).catch((err) =>
      logger.warn(`State publication failed: ${err.message}`),
    );
    if ('cameraConnected' in values) this.updateOnline(camera);
    if ('nightLight' in values || 'sleepMode' in values) this.onChange();
  }

  publishStates(camera) {
    return this.gladys.publishChangedStates(
      cameraStates(this.gladys, camera.baby.cameraUid, camera.state),
    );
  }

  isReachable(camera) {
    return camera.socket.connected && camera.state.cameraConnected !== false;
  }

  /** Track the camera reachability: transport badge and trigger. */
  updateOnline(camera) {
    const reachable = this.isReachable(camera);
    if (reachable) {
      this.timers.clearTimeout(camera.offlineTimer);
      camera.offlineTimer = null;
      this.setOnline(camera, true);
    } else if (camera.online !== false && !camera.offlineTimer) {
      camera.offlineTimer = this.timers.setTimeout(() => {
        camera.offlineTimer = null;
        if (!this.isReachable(camera)) this.setOnline(camera, false);
      }, OFFLINE_GRACE_MS);
    }
  }

  setOnline(camera, online) {
    if (camera.online === online) return;
    const first = camera.online === null;
    camera.online = online;
    this.onChange();
    const { device } = cameraIds(this.gladys, camera.baby.cameraUid);
    const transport = online ? DEVICE_TRANSPORTS.CLOUD : DEVICE_TRANSPORTS.UNREACHABLE;
    const tasks = [this.gladys.publishTransports([{ external_id: device, transport }])];
    // The first value is the starting point, not a change.
    if (!first || !online) {
      tasks.push(
        this.gladys.publishSceneEvent(TRIGGERS.CONNECTION, {
          camera: device,
          state: online ? 'online' : 'offline',
        }),
      );
    }
    Promise.all(tasks).catch((err) =>
      logger.warn(`Connection change publication failed: ${err.message}`),
    );
  }

  // --- Cloud events -----------------------------------------------------------

  /** Read the latest motion and sound events of every camera. */
  async pollEvents() {
    if (!this.running) return;
    if (!this.babiesLoaded) {
      // Nanit was unreachable at start: retry the camera list first.
      try {
        await this.refreshBabies();
      } catch (err) {
        if (err instanceof NanitAuthError) {
          await this.signOut();
        } else {
          logger.debug(`Camera list still unavailable: ${err.message}`);
        }
        return;
      }
    }
    let token;
    try {
      token = await this.getAccessToken();
    } catch (err) {
      logger.debug(`Events poll skipped: ${err.message}`);
      return;
    }
    for (const camera of [...this.cameras.values()]) {
      try {
        const events = await this.api.getEvents(token, camera.baby.uid);
        await this.applyEvents(camera, events);
      } catch (err) {
        if (err instanceof NanitAuthError) {
          await this.signOut();
          return;
        }
        logger.debug(`Events of ${camera.baby.cameraUid} unavailable: ${err.message}`);
      }
    }
  }

  async applyEvents(camera, events) {
    const nowSeconds = this.now() / 1000;
    const newest = {};
    for (const event of events) {
      const type =
        event.type === 'MOTION'
          ? EVENT_TYPES.MOTION
          : event.type === 'SOUND'
            ? EVENT_TYPES.SOUND
            : null;
      if (type && event.time > (newest[type] ?? -Infinity)) newest[type] = event.time;
    }
    const firstPoll = camera.lastEventTime === null;
    const previous = camera.lastEventTime ?? {};
    camera.lastEventTime = { ...previous };
    const { device } = cameraIds(this.gladys, camera.baby.cameraUid);
    for (const type of Object.values(EVENT_TYPES)) {
      const time = newest[type];
      if (time === undefined) continue;
      if (time > (previous[type] ?? -Infinity)) camera.lastEventTime[type] = time;
      // Events already there at start are history, not news. One scene event
      // per poll and type: the newest one.
      if (!firstPoll && time > (previous[type] ?? -Infinity)) {
        await this.gladys
          .publishSceneEvent(type === EVENT_TYPES.MOTION ? TRIGGERS.MOTION : TRIGGERS.SOUND, {
            camera: device,
            time: new Date(time * 1000).toISOString(),
          })
          .catch((err) => logger.warn(`Scene event failed: ${err.message}`));
      }
    }
    let changed = false;
    for (const type of Object.values(EVENT_TYPES)) {
      const last = camera.lastEventTime[type];
      const active = last !== undefined && nowSeconds - last < EVENT_WINDOW_MS / 1000;
      changed ||= camera.state[type] !== active || last !== previous[type];
      camera.state[type] = active;
    }
    await this.publishStates(camera);
    if (changed) this.onChange();
  }

  // --- Commands ---------------------------------------------------------------

  /** The camera behind a device external id, or an error the user can read. */
  cameraByExternalId(externalId) {
    const cameraUid = cameraUidFromExternalId(this.gladys, externalId);
    const camera = cameraUid ? this.cameras.get(cameraUid) : undefined;
    if (!camera) throw new Error(`Unknown Nanit camera: ${externalId}`);
    return camera;
  }

  /** onSetValue: a command on a controllable feature. */
  async setValue(device, feature, value) {
    const camera = this.cameraByExternalId(device.external_id);
    const key = featureKeyFromExternalId(device.external_id, feature.external_id);
    switch (key) {
      case FEATURE.NIGHT_LIGHT:
        return camera.socket.setNightLight(Number(value) === 1);
      case FEATURE.NIGHT_LIGHT_BRIGHTNESS:
        return camera.socket.setNightLightBrightness(Number(value));
      case FEATURE.CAMERA_POWER:
        return camera.socket.setSleepMode(Number(value) !== 1);
      default:
        throw new Error(`Feature ${feature.external_id} cannot be controlled`);
    }
  }

  async setNightLight(externalId, on, brightness) {
    const camera = this.cameraByExternalId(externalId);
    if (on && Number.isFinite(brightness)) await camera.socket.setNightLightBrightness(brightness);
    await camera.socket.setNightLight(on);
    return camera.state;
  }

  async setCameraPower(externalId, on) {
    const camera = this.cameraByExternalId(externalId);
    await camera.socket.setSleepMode(!on);
    return camera.state;
  }

  /** Ask the camera for fresh readings (temperature, humidity, light). */
  async refreshReadings(externalId) {
    const camera = this.cameraByExternalId(externalId);
    await camera.socket.refreshSensors();
    return camera.state;
  }

  /** What the widget shows for one camera. */
  cameraSummary(externalId) {
    const camera = this.cameraByExternalId(externalId);
    return {
      name: camera.baby.name,
      online: camera.online,
      state: { ...camera.state },
      lastEventTime: { ...(camera.lastEventTime ?? {}) },
    };
  }
}
