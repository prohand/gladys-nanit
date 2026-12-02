// -----------------------------------------------------------------------------
// Test doubles of the Nanit side: the cloud REST API, the camera WebSocket and
// a clock. Gladys' side is the SDK's own fake (createFakeGladys). No network.
// -----------------------------------------------------------------------------

import { NanitAuthError, NanitMfaRequiredError } from '../src/nanit/api.js';
import { REQUEST_TYPE, decodeMessage, encodeResponse } from '../src/nanit/protobuf.js';

/** A JWT-shaped token expiring `expiresInMs` after `nowMs`. */
export function makeToken(name, nowMs, expiresInMs = 60 * 60_000) {
  const payload = Buffer.from(JSON.stringify({ sub: name, exp: (nowMs + expiresInMs) / 1000 }));
  return `eyJhbGciOiJIUzI1NiJ9.${payload.toString('base64url')}.${name}`;
}

/** Timers and clock under the test's control. */
export class FakeClock {
  constructor(start = Date.UTC(2026, 11, 2, 9, 0, 0)) {
    this.time = start;
    this.nextId = 1;
    this.tasks = new Map();
    this.now = () => this.time;
  }

  setTimeout = (fn, ms) => this.schedule(fn, ms, null);
  setInterval = (fn, ms) => this.schedule(fn, ms, ms);
  clearTimeout = (id) => this.tasks.delete(id);
  clearInterval = (id) => this.tasks.delete(id);

  schedule(fn, ms, every) {
    const id = this.nextId;
    this.nextId += 1;
    this.tasks.set(id, { fn, at: this.time + ms, every });
    return id;
  }

  /** Advance the clock, running every due task (and their async follow-ups). */
  async tick(ms) {
    const end = this.time + ms;
    for (;;) {
      const due = [...this.tasks.entries()]
        .filter(([, task]) => task.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, task] = due;
      this.time = task.at;
      if (task.every) task.at += task.every;
      else this.tasks.delete(id);
      task.fn();
      await flush();
    }
    this.time = end;
    await flush();
  }
}

/** Let the pending promise chains settle. */
export async function flush() {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

export const BABY = { uid: 'baby-1', name: 'Léa', cameraUid: 'CAM123', cameraConnected: true };

/** The Nanit cloud, as the NanitApi methods see it. */
export class FakeNanitApi {
  constructor(clock) {
    this.clock = clock;
    this.calls = [];
    this.babies = [BABY];
    this.events = {}; // babyUid -> [{ type, time }]
    this.mfaRequired = true;
    this.password = 'secret';
    this.validCode = '123456';
    this.refreshError = null;
    this.tokenCount = 0;
  }

  tokens() {
    this.tokenCount += 1;
    return {
      accessToken: makeToken(`access${this.tokenCount}`, this.clock.now()),
      refreshToken: `refresh${this.tokenCount}`,
    };
  }

  async login(email, password, { mfaToken, mfaCode } = {}) {
    this.calls.push(['login', email, mfaToken ?? null, mfaCode ?? null]);
    if (password !== this.password) throw new NanitAuthError('Invalid e-mail or password');
    if (this.mfaRequired && !mfaToken) throw new NanitMfaRequiredError('mfa-token-1');
    if (mfaToken && mfaCode !== this.validCode) throw new NanitAuthError('invalid code');
    return this.tokens();
  }

  async refresh(accessToken, refreshToken) {
    this.calls.push(['refresh', refreshToken]);
    if (this.refreshError) throw this.refreshError;
    return this.tokens();
  }

  async getBabies(token) {
    this.calls.push(['getBabies', token]);
    return this.babies;
  }

  async getEvents(token, babyUid) {
    this.calls.push(['getEvents', babyUid]);
    return this.events[babyUid] ?? [];
  }
}

/**
 * The camera end of the WebSocket. Every instance is recorded; by default it
 * answers each request with `status_code: 200` plus `camera.reply(request)`.
 */
export function createFakeWebSocket(camera = {}) {
  const instances = [];
  class FakeWebSocket {
    constructor(url, init) {
      this.url = url;
      this.headers = init?.headers ?? {};
      this.sent = [];
      this.listeners = {};
      this.readyState = 0;
      instances.push(this);
      if (camera.autoOpen !== false) setImmediate(() => this.open());
    }

    addEventListener(type, listener) {
      (this.listeners[type] ??= []).push(listener);
    }

    emit(type, event = {}) {
      for (const listener of this.listeners[type] ?? []) listener(event);
    }

    open() {
      this.readyState = 1;
      this.emit('open');
    }

    send(bytes) {
      const message = decodeMessage(bytes);
      this.sent.push(message);
      if (message.request && camera.silent !== true) {
        const { request } = message;
        const extra = camera.reply?.(request) ?? {};
        setImmediate(() =>
          this.receive(
            encodeResponse({
              request_id: request.id,
              request_type: request.type,
              status_code: 200,
              ...extra,
            }),
          ),
        );
      }
    }

    /** A binary frame from the camera. */
    receive(bytes) {
      const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      this.emit('message', { data });
    }

    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.emit('close');
    }

    requests(type) {
      return this.sent.filter((m) => m.request?.type === type).map((m) => m.request);
    }
  }
  FakeWebSocket.instances = instances;
  return FakeWebSocket;
}

/** What a real camera answers to the initial reads. */
export function cameraReply(request) {
  switch (request.type) {
    case REQUEST_TYPE.GET_SENSOR_DATA:
      return {
        sensor_data: [
          { sensor_type: 2, value_milli: 21530 },
          { sensor_type: 3, value_milli: 48200 },
          { sensor_type: 4, value: 12 },
        ],
      };
    case REQUEST_TYPE.GET_SETTINGS:
      return { settings: { sleep_mode: false, night_light_brightness: 40 } };
    case REQUEST_TYPE.GET_CONTROL:
      return { control: { night_light: 0 } };
    case REQUEST_TYPE.GET_STATUS:
      return { status: { connection_to_server: 1, current_version: '1.2.3' } };
    default:
      return {};
  }
}
