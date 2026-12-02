// -----------------------------------------------------------------------------
// WebSocket session with ONE Nanit camera, through the Nanit cloud relay.
//
//   wss://api.nanit.com/focus/cameras/<camera_uid>/user_connect
//   Authorization: Bearer <access token>
//
// Binary protobuf frames (see protobuf.js). Once connected, the session reads
// the camera state (status, settings, sensors, night light), asks the camera
// to push its sensor data, and then:
//   - answers the camera's pushes (PUT_SENSOR_DATA, PUT_SETTINGS...) with a
//     `state` event carrying the values that changed;
//   - sends a KEEPALIVE every 25 s, and re-reads the sensors every 5 minutes
//     (the light level is not pushed);
//   - reconnects with a growing delay when the connection drops, with a fresh
//     token (`getToken` is called before every connection).
//
// `WebSocket` (Node 22+ global) and the timers are injected for the tests.
// -----------------------------------------------------------------------------

import { EventEmitter } from 'node:events';
import { createLogger } from '@gladysassistant/integration-sdk';
import {
  MESSAGE_TYPE,
  NIGHT_LIGHT,
  REQUEST_TYPE,
  SENSOR_TYPE,
  decodeMessage,
  encodeKeepalive,
  encodeRequest,
} from './protobuf.js';

const logger = createLogger({ name: 'nanit-camera' });

export const KEEPALIVE_INTERVAL_MS = 25_000;
export const SENSOR_REFRESH_INTERVAL_MS = 5 * 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const RECONNECT_BASE_DELAY_MS = 5_000;
const RECONNECT_MAX_DELAY_MS = 5 * 60_000;

// A camera without a reading sends -1000 (the app shows dashes): a value
// outside these bounds is "no reading", never a value.
const TEMPERATURE_RANGE = [-40, 85];
const HUMIDITY_RANGE = [0, 100];

export function cameraSocketUrl(cameraUid) {
  return `wss://api.nanit.com/focus/cameras/${encodeURIComponent(cameraUid)}/user_connect`;
}

function reading(sensor) {
  if (sensor.value_milli) return sensor.value_milli / 1000;
  if (sensor.value) return sensor.value;
  return null;
}

function inRange(value, [low, high]) {
  return value !== null && value >= low && value <= high ? value : null;
}

/**
 * Turn the payload of a response or of a push into the state values it
 * carries. Absent fields are absent from the result (unchanged).
 */
export function parseCameraPayload(payload) {
  const state = {};
  for (const sensor of payload.sensor_data ?? []) {
    switch (sensor.sensor_type) {
      case SENSOR_TYPE.TEMPERATURE: {
        const value = inRange(reading(sensor), TEMPERATURE_RANGE);
        if (value !== null) state.temperature = Math.round(value * 10) / 10;
        break;
      }
      case SENSOR_TYPE.HUMIDITY: {
        const value = inRange(reading(sensor), HUMIDITY_RANGE);
        if (value !== null) state.humidity = Math.round(value * 10) / 10;
        break;
      }
      case SENSOR_TYPE.LIGHT:
        if (Number.isFinite(sensor.value)) state.light = sensor.value;
        break;
      case SENSOR_TYPE.MOTION:
        if (sensor.is_alert !== undefined) state.motionAlert = sensor.is_alert;
        break;
      case SENSOR_TYPE.SOUND:
        if (sensor.is_alert !== undefined) state.soundAlert = sensor.is_alert;
        break;
      case SENSOR_TYPE.NIGHT:
        state.night = Boolean(sensor.value);
        break;
      default:
        break;
    }
  }
  const { settings, control, status } = payload;
  if (settings) {
    if (settings.sleep_mode !== undefined) state.sleepMode = settings.sleep_mode;
    if (settings.night_light_brightness !== undefined) {
      state.nightLightBrightness = Math.max(0, Math.min(100, settings.night_light_brightness));
    }
    if (settings.volume !== undefined) state.volume = Math.max(0, Math.min(100, settings.volume));
  }
  if (control?.night_light !== undefined) {
    state.nightLight = control.night_light === NIGHT_LIGHT.ON;
  }
  if (status) {
    if (status.connection_to_server !== undefined) {
      state.cameraConnected = status.connection_to_server === 1;
    }
    if (status.current_version) state.firmware = status.current_version;
  }
  return state;
}

export class CameraSocket extends EventEmitter {
  /**
   * @param {object} options
   * @param {string} options.cameraUid
   * @param {() => Promise<string>} options.getToken fresh access token
   * @param {typeof WebSocket} [options.WebSocket]
   * @param {{ setTimeout: Function, clearTimeout: Function, setInterval: Function, clearInterval: Function }} [options.timers]
   */
  constructor({ cameraUid, getToken, WebSocket: WebSocketImpl, timers = globalThis }) {
    super();
    this.cameraUid = cameraUid;
    this.getToken = getToken;
    this.WebSocket = WebSocketImpl ?? globalThis.WebSocket;
    this.timers = timers;
    this.ws = null;
    this.connected = false;
    this.stopped = true;
    this.nextRequestId = 1;
    this.pending = new Map();
    this.intervals = [];
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    this.timers.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.teardown(new Error('Camera session stopped'));
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close();
      } catch {
        // Already closed.
      }
    }
  }

  async connect() {
    let token;
    try {
      token = await this.getToken();
    } catch (err) {
      logger.warn(`No token for camera ${this.cameraUid}: ${err.message}`);
      this.scheduleReconnect();
      return;
    }
    if (this.stopped) return;
    let ws;
    try {
      // Node's WebSocket (undici) accepts the headers in its init object.
      ws = new this.WebSocket(cameraSocketUrl(this.cameraUid), {
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch (err) {
      logger.warn(`Camera ${this.cameraUid}: cannot open the WebSocket: ${err.message}`);
      this.scheduleReconnect();
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.addEventListener('open', () => this.onOpen(ws));
    ws.addEventListener('message', (event) => this.onMessage(event.data));
    ws.addEventListener('error', (event) => {
      logger.debug(`Camera ${this.cameraUid} WebSocket error: ${event?.message ?? 'unknown'}`);
    });
    ws.addEventListener('close', () => this.onClose(ws));
  }

  async onOpen(ws) {
    if (ws !== this.ws) return;
    logger.info(`Connected to camera ${this.cameraUid}`);
    this.connected = true;
    this.reconnectAttempts = 0;
    this.intervals.push(
      this.timers.setInterval(() => this.sendRaw(encodeKeepalive()), KEEPALIVE_INTERVAL_MS),
      this.timers.setInterval(() => {
        this.refreshSensors().catch((err) =>
          logger.debug(`Sensor refresh of ${this.cameraUid} failed: ${err.message}`),
        );
      }, SENSOR_REFRESH_INTERVAL_MS),
    );
    this.emit('connected');
    await this.readInitialState();
  }

  onClose(ws) {
    if (ws !== this.ws) return;
    this.ws = null;
    const wasConnected = this.connected;
    this.teardown(new Error('Camera connection closed'));
    if (wasConnected) {
      logger.warn(`Connection to camera ${this.cameraUid} lost`);
      this.emit('disconnected');
    }
    this.scheduleReconnect();
  }

  teardown(error) {
    this.connected = false;
    for (const interval of this.intervals) this.timers.clearInterval(interval);
    this.intervals = [];
    for (const { reject, timer } of this.pending.values()) {
      this.timers.clearTimeout(timer);
      reject(error);
    }
    this.pending.clear();
  }

  scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    const delay = Math.min(
      RECONNECT_BASE_DELAY_MS * 2 ** this.reconnectAttempts,
      RECONNECT_MAX_DELAY_MS,
    );
    this.reconnectAttempts += 1;
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  // Each read is independent: a camera that ignores one still answers the
  // others (the Home Assistant integration does the same).
  async readInitialState() {
    const reads = [
      [REQUEST_TYPE.GET_STATUS, { get_status: { all: true } }],
      [REQUEST_TYPE.GET_SETTINGS, { get_settings: { all: true } }],
      [REQUEST_TYPE.GET_SENSOR_DATA, { get_sensor_data: { all: true } }],
      [REQUEST_TYPE.GET_CONTROL, { get_control: { night_light: true } }],
      [
        REQUEST_TYPE.PUT_CONTROL,
        {
          control: {
            sensor_data_transfer: {
              sound: true,
              motion: true,
              temperature: true,
              humidity: true,
              light: true,
              night: true,
            },
          },
        },
      ],
    ];
    for (const [type, payload] of reads) {
      try {
        await this.request(type, payload);
      } catch (err) {
        logger.debug(`Initial request ${type} to ${this.cameraUid} failed: ${err.message}`);
      }
    }
  }

  onMessage(data) {
    let message;
    try {
      message = decodeMessage(data);
    } catch (err) {
      logger.debug(`Undecodable frame from ${this.cameraUid}: ${err.message}`);
      return;
    }
    if (message.type === MESSAGE_TYPE.RESPONSE && message.response) {
      const { response } = message;
      this.publishPayload(response);
      const entry = this.pending.get(response.request_id);
      if (entry) {
        this.pending.delete(response.request_id);
        this.timers.clearTimeout(entry.timer);
        if (response.status_code >= 400) {
          entry.reject(
            new Error(
              `Camera refused the request (${response.status_code}${
                response.status_message ? ` ${response.status_message}` : ''
              })`,
            ),
          );
        } else {
          entry.resolve(response);
        }
      }
    } else if (message.type === MESSAGE_TYPE.REQUEST && message.request) {
      // A push from the camera: same payload fields as a response.
      this.publishPayload(message.request);
    }
  }

  publishPayload(payload) {
    const state = parseCameraPayload(payload);
    if (Object.keys(state).length > 0) this.emit('state', state);
  }

  sendRaw(bytes) {
    if (!this.ws || !this.connected) return false;
    try {
      this.ws.send(bytes);
      return true;
    } catch (err) {
      logger.debug(`Send to ${this.cameraUid} failed: ${err.message}`);
      return false;
    }
  }

  /**
   * Send a request and resolve the camera's response.
   * @param {number} type REQUEST_TYPE
   * @param {object} payload request fields (settings, control...)
   */
  request(type, payload = {}) {
    if (!this.connected) {
      return Promise.reject(new Error('The camera is not connected'));
    }
    const id = this.nextRequestId;
    this.nextRequestId = (this.nextRequestId % 1_000_000) + 1;
    return new Promise((resolve, reject) => {
      const timer = this.timers.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('The camera did not answer in time'));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      if (!this.sendRaw(encodeRequest({ id, type, ...payload }))) {
        this.pending.delete(id);
        this.timers.clearTimeout(timer);
        reject(new Error('The camera is not connected'));
      }
    });
  }

  refreshSensors() {
    return this.request(REQUEST_TYPE.GET_SENSOR_DATA, { get_sensor_data: { all: true } });
  }

  async setNightLight(on) {
    await this.request(REQUEST_TYPE.PUT_CONTROL, {
      control: { night_light: on ? NIGHT_LIGHT.ON : NIGHT_LIGHT.OFF },
    });
    // The camera does not always echo the control back: apply it.
    this.emit('state', { nightLight: Boolean(on) });
  }

  async setNightLightBrightness(percent) {
    const value = Math.max(0, Math.min(100, Math.round(percent)));
    await this.request(REQUEST_TYPE.PUT_SETTINGS, { settings: { night_light_brightness: value } });
    this.emit('state', { nightLightBrightness: value });
  }

  async setSleepMode(sleeping) {
    await this.request(REQUEST_TYPE.PUT_SETTINGS, { settings: { sleep_mode: Boolean(sleeping) } });
    this.emit('state', { sleepMode: Boolean(sleeping) });
  }
}
