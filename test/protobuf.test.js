import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MESSAGE_TYPE,
  REQUEST_TYPE,
  decodeMessage,
  encodeKeepalive,
  encodeRequest,
} from '../src/nanit/protobuf.js';
import { parseCameraPayload } from '../src/nanit/cameraSocket.js';

const hex = (bytes) => Buffer.from(bytes).toString('hex');

// Frames produced by Google's protobuf runtime from the `nanit.proto` of the
// Home Assistant Nanit integration: the hand-written codec must read and
// write the very same bytes.
const PROTOBUF_RESPONSE =
  '08021a490807100c18c8012a0910011a05312e322e3332143a0d080220fbffffffffffffffff015801c001284a06' +
  '0802309aa8014a0d08033098f8ffffffffffffff014a040804180c6a021801';
const PROTOBUF_ENABLE_PUSH = '08011214080110077a0e220c080110011801200128013001';

test('the keepalive is the bare KEEPALIVE message', () => {
  assert.equal(hex(encodeKeepalive()), '0800');
});

test('a request is encoded byte for byte like the protobuf runtime does', () => {
  const bytes = encodeRequest({
    id: 1,
    type: REQUEST_TYPE.PUT_CONTROL,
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
  });
  assert.equal(hex(bytes), PROTOBUF_ENABLE_PUSH);
});

test('a response of the protobuf runtime is decoded, negative values and unknown fields included', () => {
  const message = decodeMessage(Buffer.from(PROTOBUF_RESPONSE, 'hex'));
  assert.equal(message.type, MESSAGE_TYPE.RESPONSE);
  const { response } = message;
  assert.equal(response.request_id, 7);
  assert.equal(response.request_type, REQUEST_TYPE.GET_SENSOR_DATA);
  assert.equal(response.status_code, 200);
  assert.deepEqual(response.sensor_data, [
    { sensor_type: 2, value_milli: 21530 },
    { sensor_type: 3, value_milli: -1000 },
    { sensor_type: 4, value: 12 },
  ]);
  // `settings.sensors` (field 7) is not mapped: skipped, not an error.
  assert.deepEqual(response.settings, { sleep_mode: true, night_light_brightness: 40 });
  assert.deepEqual(response.control, { night_light: 1 });
  assert.deepEqual(response.status, { connection_to_server: 1, current_version: '1.2.3' });
});

test('round trip of a request with a negative number', () => {
  const bytes = encodeRequest({
    id: 42,
    type: REQUEST_TYPE.PUT_SETTINGS,
    settings: { volume: -3 },
  });
  assert.deepEqual(decodeMessage(bytes).request, {
    id: 42,
    type: REQUEST_TYPE.PUT_SETTINGS,
    settings: { volume: -3 },
  });
});

test('a truncated frame is refused', () => {
  assert.throws(() => decodeMessage(Buffer.from('08021a49', 'hex')), /Truncated/);
});

test('the camera payload becomes state values, the -1000 "no reading" dropped', () => {
  const { response } = decodeMessage(Buffer.from(PROTOBUF_RESPONSE, 'hex'));
  assert.deepEqual(parseCameraPayload(response), {
    temperature: 21.5,
    light: 12,
    sleepMode: true,
    nightLightBrightness: 40,
    nightLight: true,
    cameraConnected: true,
    firmware: '1.2.3',
  });
});
