// -----------------------------------------------------------------------------
// Minimal Protocol Buffers codec for the Nanit camera WebSocket.
//
// The camera speaks protobuf (proto2) over its WebSocket. Pulling a protobuf
// library for the handful of messages used here would add a runtime
// dependency to an image whose only one is the Gladys SDK: the wire format is
// small enough to write by hand (varints, length-delimited fields).
//
// The message layouts below mirror `nanit.proto` of the Home Assistant Nanit
// integration (reverse-engineered from the Nanit app), restricted to the
// fields this integration reads or writes. Unknown fields are skipped on
// decode, like any protobuf decoder does.
// -----------------------------------------------------------------------------

// Wire types.
const VARINT = 0;
const FIXED64 = 1;
const LENGTH_DELIMITED = 2;
const FIXED32 = 5;

export const MESSAGE_TYPE = { KEEPALIVE: 0, REQUEST: 1, RESPONSE: 2 };

export const REQUEST_TYPE = {
  GET_SETTINGS: 4,
  PUT_SETTINGS: 5,
  GET_CONTROL: 6,
  PUT_CONTROL: 7,
  GET_STATUS: 8,
  PUT_STATUS: 9,
  PUT_SENSOR_DATA: 11,
  GET_SENSOR_DATA: 12,
};

export const SENSOR_TYPE = { SOUND: 0, MOTION: 1, TEMPERATURE: 2, HUMIDITY: 3, LIGHT: 4, NIGHT: 5 };

export const NIGHT_LIGHT = { OFF: 0, ON: 1 };

// --- Schemas -----------------------------------------------------------------
// field number -> [name, kind, sub-schema?, repeated?]
// kinds: 'uint' (uint/enum), 'int32' (signed, two's complement), 'bool',
// 'string', 'message'.

const ALL_FLAG = { 1: ['all', 'bool'] };

const SENSOR_DATA = {
  1: ['sensor_type', 'uint'],
  3: ['value', 'int32'],
  4: ['is_alert', 'bool'],
  5: ['timestamp', 'int32'],
  6: ['value_milli', 'int32'],
};

const SENSOR_DATA_TRANSFER = {
  1: ['sound', 'bool'],
  2: ['motion', 'bool'],
  3: ['temperature', 'bool'],
  4: ['humidity', 'bool'],
  5: ['light', 'bool'],
  6: ['night', 'bool'],
};

const CONTROL = {
  3: ['night_light', 'uint'],
  4: ['sensor_data_transfer', 'message', SENSOR_DATA_TRANSFER],
  5: ['force_connect_to_server', 'bool'],
  6: ['night_light_timeout', 'int32'],
};

const GET_CONTROL = {
  1: ['ptz', 'bool'],
  2: ['night_light', 'bool'],
  3: ['night_light_timeout', 'bool'],
  4: ['sensor_data_transfer_en', 'bool'],
};

const SETTINGS = {
  2: ['night_vision', 'bool'],
  9: ['volume', 'int32'],
  11: ['sleep_mode', 'bool'],
  12: ['status_light_on', 'bool'],
  20: ['mic_mute_on', 'bool'],
  24: ['night_light_brightness', 'int32'],
};

const STATUS = {
  2: ['connection_to_server', 'uint'],
  3: ['current_version', 'string'],
  7: ['hardware_version', 'string'],
};

const REQUEST = {
  1: ['id', 'int32'],
  2: ['type', 'uint'],
  5: ['settings', 'message', SETTINGS],
  6: ['get_settings', 'message', ALL_FLAG],
  7: ['status', 'message', STATUS],
  8: ['get_status', 'message', ALL_FLAG],
  12: ['get_sensor_data', 'message', ALL_FLAG],
  13: ['sensor_data', 'message', SENSOR_DATA, true],
  15: ['control', 'message', CONTROL],
  17: ['get_control', 'message', GET_CONTROL],
};

const RESPONSE = {
  1: ['request_id', 'int32'],
  2: ['request_type', 'uint'],
  3: ['status_code', 'int32'],
  4: ['status_message', 'string'],
  5: ['status', 'message', STATUS],
  6: ['settings', 'message', SETTINGS],
  9: ['sensor_data', 'message', SENSOR_DATA, true],
  13: ['control', 'message', CONTROL],
};

const MESSAGE = {
  1: ['type', 'uint'],
  2: ['request', 'message', REQUEST],
  3: ['response', 'message', RESPONSE],
};

// --- Encoding ----------------------------------------------------------------

function writeVarint(bytes, value) {
  // BigInt keeps negative int32 values exact: protobuf sends them as 10-byte
  // two's complement varints.
  let v = BigInt.asUintN(64, BigInt(value));
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v !== 0n) byte |= 0x80;
    bytes.push(byte);
  } while (v !== 0n);
}

function encodeFields(schema, object, bytes) {
  for (const [fieldNumber, [name, kind, sub, repeated]] of Object.entries(schema)) {
    const raw = object[name];
    if (raw === undefined || raw === null) continue;
    const values = repeated ? raw : [raw];
    for (const value of values) {
      const number = Number(fieldNumber);
      if (kind === 'message' || kind === 'string') {
        const payload =
          kind === 'message' ? encode(sub, value) : Array.from(Buffer.from(String(value), 'utf8'));
        writeVarint(bytes, (number << 3) | LENGTH_DELIMITED);
        writeVarint(bytes, payload.length);
        for (const byte of payload) bytes.push(byte);
      } else {
        writeVarint(bytes, (number << 3) | VARINT);
        writeVarint(bytes, kind === 'bool' ? (value ? 1 : 0) : Math.trunc(Number(value)));
      }
    }
  }
  return bytes;
}

function encode(schema, object) {
  return encodeFields(schema, object, []);
}

// --- Decoding ----------------------------------------------------------------

function readVarint(buffer, state) {
  let result = 0n;
  let shift = 0n;
  for (;;) {
    if (state.pos >= buffer.length) throw new Error('Truncated protobuf varint');
    const byte = buffer[state.pos];
    state.pos += 1;
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return result;
    shift += 7n;
    if (shift > 63n) throw new Error('Protobuf varint too long');
  }
}

function decode(schema, buffer) {
  const object = {};
  const state = { pos: 0 };
  while (state.pos < buffer.length) {
    const key = Number(readVarint(buffer, state));
    const fieldNumber = key >>> 3;
    const wireType = key & 0x7;
    const field = schema[fieldNumber];
    let value;
    if (wireType === VARINT) {
      value = readVarint(buffer, state);
    } else if (wireType === LENGTH_DELIMITED) {
      const length = Number(readVarint(buffer, state));
      if (state.pos + length > buffer.length) throw new Error('Truncated protobuf field');
      value = buffer.subarray(state.pos, state.pos + length);
      state.pos += length;
    } else if (wireType === FIXED64) {
      state.pos += 8;
      continue;
    } else if (wireType === FIXED32) {
      state.pos += 4;
      continue;
    } else {
      throw new Error(`Unsupported protobuf wire type ${wireType}`);
    }
    if (!field) continue;
    const [name, kind, sub, repeated] = field;
    let decoded;
    if (kind === 'message') {
      if (wireType !== LENGTH_DELIMITED) continue;
      decoded = decode(sub, value);
    } else if (kind === 'string') {
      if (wireType !== LENGTH_DELIMITED) continue;
      decoded = Buffer.from(value).toString('utf8');
    } else {
      if (wireType !== VARINT) continue;
      if (kind === 'bool') decoded = value !== 0n;
      else if (kind === 'int32') decoded = Number(BigInt.asIntN(32, value));
      else decoded = Number(BigInt.asUintN(32, value));
    }
    if (repeated) {
      (object[name] ??= []).push(decoded);
    } else {
      object[name] = decoded;
    }
  }
  return object;
}

// --- Public helpers ----------------------------------------------------------

/** Serialized KEEPALIVE message (sent every 25 s, like the Nanit app). */
export function encodeKeepalive() {
  return Uint8Array.from(encode(MESSAGE, { type: MESSAGE_TYPE.KEEPALIVE }));
}

/** Serialized REQUEST message: `{ id, type, ...payload }`. */
export function encodeRequest(request) {
  return Uint8Array.from(encode(MESSAGE, { type: MESSAGE_TYPE.REQUEST, request }));
}

/** Serialized RESPONSE message (used by the tests to play the camera). */
export function encodeResponse(response) {
  return Uint8Array.from(encode(MESSAGE, { type: MESSAGE_TYPE.RESPONSE, response }));
}

/** Serialized camera-initiated REQUEST (push), for the tests too. */
export function encodePush(request) {
  return encodeRequest(request);
}

/**
 * Decode a binary frame into `{ type, request?, response? }`.
 * @param {ArrayBuffer | Uint8Array | Buffer} data
 */
export function decodeMessage(data) {
  const buffer = data instanceof Uint8Array ? data : new Uint8Array(data);
  return decode(MESSAGE, buffer);
}
