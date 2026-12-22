import { decodeBase64Url, encodeBase64Url, utf8Decode, utf8Encode } from "./envelope.js";
import {
  readNoiseExchange,
  startNoiseExchange,
  type NoiseCrypto,
  type NoiseKeyPair,
  type NoiseTransport
} from "./noise.js";

/** A message of one purpose does not decrypt as a message of another one. */
export type EncryptionPurpose = "events" | "pair" | "request";

/** 32 bytes in base64url without padding. */
export const ENCODED_PUBLIC_KEY_LENGTH = 43;

/** Carries message 1 of the exchange, always from the phone. */
export type RequestV2 = {
  readonly devicePk: string;
  readonly m: string;
  readonly v: 2;
};

/** Carries message 2, and on the events socket every frame after it. */
export type ResponseV2 = {
  readonly m: string;
  readonly v: 2;
};

export type EncodedKeyPair = {
  readonly publicKey: string;
  readonly secretKey: string;
};

/** The frames of the events socket after message 2. */
export type FrameChannelV2 = {
  /** Null when the frame is not the next one of the other side; then for good. */
  readonly open: (frame: unknown) => { readonly value: unknown } | null;
  readonly seal: (value: unknown) => ResponseV2;
};

export type SealedRequestV2 = {
  readonly openResponse: (
    response: unknown
  ) => { readonly channel: FrameChannelV2; readonly value: unknown } | null;
  readonly request: RequestV2;
};

export type OpenedRequestV2 = {
  /** The one base64url text of the key, whatever text the request used. */
  readonly devicePublicKey: string;
  readonly ephemeralPublicKey: Uint8Array;
  /** Works once. */
  readonly respond: (value: unknown) => {
    readonly channel: FrameChannelV2;
    readonly response: ResponseV2;
  };
  /** Undefined when the decrypted message is not JSON. */
  readonly value: unknown;
};

export function isRequestV2(input: unknown): input is RequestV2 {
  return (
    isResponseV2(input) && typeof (input as Partial<RequestV2>).devicePk === "string"
  );
}

/** The phone side: seals message 1 and opens message 2. */
export function sealRequestV2(input: {
  readonly crypto: NoiseCrypto;
  readonly deviceKeyPair: EncodedKeyPair;
  readonly plaintext: unknown;
  readonly purpose: EncryptionPurpose;
  readonly serverPublicKey: string;
}): SealedRequestV2 {
  const exchange = startNoiseExchange({
    crypto: input.crypto,
    payload: encodeJson(input.plaintext),
    prologue: prologueFor(input.purpose),
    remotePublicKey: decodeBase64Url(input.serverPublicKey),
    staticKeyPair: decodeKeyPair(input.deviceKeyPair)
  });

  return {
    openResponse: (response) => {
      const message = readMessage(response);
      const reply = message && exchange.readReply(message);

      return reply
        ? { channel: createChannel(reply.transport), value: decodeJson(reply.payload) }
        : null;
    },
    request: {
      devicePk: input.deviceKeyPair.publicKey,
      m: encodeBase64Url(exchange.message),
      v: 2
    }
  };
}

/** The desktop side: opens message 1 and seals message 2. */
export function openRequestV2(input: {
  readonly crypto: NoiseCrypto;
  readonly purpose: EncryptionPurpose;
  readonly request: RequestV2;
  readonly serverKeyPair: EncodedKeyPair;
}): OpenedRequestV2 | null {
  // Before any decoding: anybody can send a text of any length.
  if (input.request.devicePk.length !== ENCODED_PUBLIC_KEY_LENGTH) {
    return null;
  }

  const message = readMessage(input.request);
  const devicePublicKey = readBytes(input.request.devicePk);

  if (!message || !devicePublicKey) {
    return null;
  }

  const exchange = readNoiseExchange({
    crypto: input.crypto,
    message,
    prologue: prologueFor(input.purpose),
    remotePublicKey: devicePublicKey,
    staticKeyPair: decodeKeyPair(input.serverKeyPair)
  });

  return (
    exchange && {
      devicePublicKey: encodeBase64Url(devicePublicKey),
      ephemeralPublicKey: exchange.ephemeralPublicKey,
      respond: (value) => {
        const reply = exchange.reply(encodeJson(value));

        return {
          channel: createChannel(reply.transport),
          response: { m: encodeBase64Url(reply.message), v: 2 }
        };
      },
      value: decodeJson(exchange.payload)
    }
  );
}

function createChannel(transport: NoiseTransport): FrameChannelV2 {
  return {
    open: (frame) => {
      // A frame without a message counts as a failed one, so it ends the channel too.
      const payload = transport.decrypt(readMessage(frame) ?? new Uint8Array(0));

      return payload && { value: decodeJson(payload) };
    },
    seal: (value) => ({
      m: encodeBase64Url(transport.encrypt(encodeJson(value))),
      v: 2
    })
  };
}

function isResponseV2(input: unknown): input is ResponseV2 {
  if (typeof input !== "object" || input === null) {
    return false;
  }

  const record = input as Partial<ResponseV2>;

  return record.v === 2 && typeof record.m === "string";
}

function readMessage(input: unknown): Uint8Array | null {
  return isResponseV2(input) ? readBytes(input.m) : null;
}

function readBytes(input: string): Uint8Array | null {
  try {
    return decodeBase64Url(input);
  } catch {
    return null;
  }
}

function decodeKeyPair(keyPair: EncodedKeyPair): NoiseKeyPair {
  return {
    publicKey: decodeBase64Url(keyPair.publicKey),
    secretKey: decodeBase64Url(keyPair.secretKey)
  };
}

function prologueFor(purpose: EncryptionPurpose): Uint8Array {
  return utf8Encode(`difftray-companion-v2/${purpose}`);
}

function encodeJson(value: unknown): Uint8Array {
  return utf8Encode(JSON.stringify(value));
}

function decodeJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(utf8Decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
}
