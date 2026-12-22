import { readFileSync } from "node:fs";

import {
  decodeBase64Url,
  encodeBase64Url,
  openRequestV2,
  readNoiseExchange,
  sealRequestV2,
  startNoiseExchange,
  type EncodedKeyPair,
  type EncryptionPurpose,
  type NoiseCrypto,
  type RequestV2
} from "@difftray/companion-protocol";
import { describe, expect, it } from "vitest";

import { nodeNoiseCrypto } from "./node-noise-crypto.js";

type VectorMessage = { readonly ciphertext: string; readonly payload: string };

type NoiseVector = {
  readonly init_ephemeral: string;
  readonly init_prologue: string;
  readonly init_remote_static: string;
  readonly init_static: string;
  readonly messages: readonly [VectorMessage, VectorMessage, ...VectorMessage[]];
  readonly resp_ephemeral: string;
  readonly resp_prologue: string;
  readonly resp_remote_static: string;
  readonly resp_static: string;
};

const vector = JSON.parse(
  readFileSync(new URL("noise-vector.json", import.meta.url), "utf8")
) as NoiseVector;

describe("Noise_KK_25519_AESGCM_SHA256", () => {
  it("produces and reads the exact bytes of the public vector on both sides", () => {
    const [first, second, ...frames] = vector.messages;
    const phone = startNoiseExchange({
      crypto: withEphemeral(vector.init_ephemeral),
      payload: bytes(first.payload),
      prologue: bytes(vector.init_prologue),
      remotePublicKey: bytes(vector.init_remote_static),
      staticKeyPair: {
        publicKey: bytes(vector.resp_remote_static),
        secretKey: bytes(vector.init_static)
      }
    });
    expect(hex(phone.message)).toBe(first.ciphertext);

    const received = present(
      readNoiseExchange({
        crypto: withEphemeral(vector.resp_ephemeral),
        message: bytes(first.ciphertext),
        prologue: bytes(vector.resp_prologue),
        remotePublicKey: bytes(vector.resp_remote_static),
        staticKeyPair: {
          publicKey: bytes(vector.init_remote_static),
          secretKey: bytes(vector.resp_static)
        }
      })
    );
    expect(hex(received.payload)).toBe(first.payload);

    const desktop = received.reply(bytes(second.payload));
    expect(hex(desktop.message)).toBe(second.ciphertext);

    const reply = present(phone.readReply(bytes(second.ciphertext)));
    expect(hex(reply.payload)).toBe(second.payload);

    expect(frames).toHaveLength(4);
    for (const [index, frame] of frames.entries()) {
      const [sender, receiver] =
        index % 2 === 0
          ? [reply.transport, desktop.transport]
          : [desktop.transport, reply.transport];

      expect(hex(sender.encrypt(bytes(frame.payload)))).toBe(frame.ciphertext);
      expect(hex(present(receiver.decrypt(bytes(frame.ciphertext))))).toBe(frame.payload);
    }
  });
});

describe("encryption version 2 envelopes", () => {
  it("refuses a request with any changed byte", () => {
    const { request } = seal();
    const message = decodeBase64Url(request.m);
    expect(open(request)?.value).toEqual({ ts: "now" });

    for (const index of message.keys()) {
      const changed = Uint8Array.from(message);
      changed[index] = (message[index] ?? 0) ^ 1;

      expect(open({ ...request, m: encodeBase64Url(changed) })).toBeNull();
    }
  });

  it("refuses a pairing message as a request", () => {
    // Every other implementation must use exactly these texts.
    for (const [purpose, prologue] of [
      ["pair", "difftray-companion-v2/pair"],
      ["request", "difftray-companion-v2/request"],
      ["events", "difftray-companion-v2/events"]
    ] as const) {
      const received = readNoiseExchange({
        crypto: nodeNoiseCrypto,
        message: decodeBase64Url(seal({ purpose }).request.m),
        prologue: new TextEncoder().encode(prologue),
        remotePublicKey: decodeBase64Url(phoneKeys.publicKey),
        staticKeyPair: {
          publicKey: decodeBase64Url(desktopKeys.publicKey),
          secretKey: decodeBase64Url(desktopKeys.secretKey)
        }
      });
      expect(new TextDecoder().decode(received?.payload)).toBe('{"ts":"now"}');
    }

    const { request } = seal({ purpose: "pair" });

    expect(open(request, "request")).toBeNull();
    expect(open(request, "pair")).not.toBeNull();
  });

  // With a low-order key, anybody can compute the shared secret: it is always zero.
  // The forged messages below carry a tag that is valid for that secret.
  it.each([
    ["0", "00".repeat(32)],
    ["1", `01${"00".repeat(31)}`],
    ["order 8", "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800"],
    ["order 8", "5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157"],
    ["p - 1", `ec${"ff".repeat(30)}7f`]
  ])("refuses a message forged with the low-order public key %s", (_name, key) => {
    const asDevice = seal({
      crypto: forgingCrypto(),
      device: { publicKey: encodeBase64Url(bytes(key)), secretKey: forgedSecretKey }
    });
    const asEphemeral = seal({ crypto: forgingCrypto(bytes(key)) });

    for (const { request } of [asDevice, asEphemeral]) {
      expect(open(request)).toBeNull();
      expect(open(request, "request", zeroSecretCrypto)).toBeNull();
    }
  });

  it.each([
    ["repeated", [0, 0, 1]],
    ["skipped", [1, 0, 1]],
    ["swapped", [0, 2, 1]]
  ])("ends the channel at a %s frame", (_name, order) => {
    const phone = seal({ purpose: "events" });
    const desktop = present(open(phone.request, "events")).respond({ kind: "hello" });
    const channel = present(phone.openResponse(desktop.response)).channel;
    const frames = [0, 1, 2].map((id) => channel.seal({ id }));
    const wrongAt = order.findIndex((id, index) => id !== index);

    const opened = order.map((id) => desktop.channel.open(frames[id]));

    expect(opened.slice(0, wrongAt)).toEqual(
      order.slice(0, wrongAt).map((id) => ({ value: { id } }))
    );
    expect(opened.slice(wrongAt)).toEqual(order.slice(wrongAt).map(() => null));
    expect(desktop.channel.open(frames[wrongAt])).toBeNull();
  });
});

const phoneKeys = createKeys();
const desktopKeys = createKeys();

function createKeys(): EncodedKeyPair {
  const keys = nodeNoiseCrypto.generateKeyPair();

  return {
    publicKey: encodeBase64Url(keys.publicKey),
    secretKey: encodeBase64Url(keys.secretKey)
  };
}

function seal(
  input: {
    readonly crypto?: NoiseCrypto;
    readonly device?: EncodedKeyPair;
    readonly purpose?: EncryptionPurpose;
  } = {}
) {
  return sealRequestV2({
    crypto: input.crypto ?? nodeNoiseCrypto,
    deviceKeyPair: input.device ?? phoneKeys,
    plaintext: { ts: "now" },
    purpose: input.purpose ?? "request",
    serverPublicKey: desktopKeys.publicKey
  });
}

function open(
  request: RequestV2,
  purpose: EncryptionPurpose = "request",
  crypto = nodeNoiseCrypto
) {
  return openRequestV2({
    crypto,
    purpose,
    request,
    serverKeyPair: desktopKeys
  });
}

const forgedSecretKey = encodeBase64Url(new Uint8Array(32).fill(0x77));
const forgedSecret = new Uint8Array(32).fill(0xff);

function isForgedSecret(data: Uint8Array): boolean {
  return encodeBase64Url(data) === encodeBase64Url(forgedSecret);
}

/** Uses a shared secret of 32 zero bytes wherever the forged secret key is used. */
function forgingCrypto(ephemeralPublicKey?: Uint8Array): NoiseCrypto {
  return {
    ...nodeNoiseCrypto,
    ...(ephemeralPublicKey && {
      generateKeyPair: () => ({
        publicKey: ephemeralPublicKey,
        secretKey: decodeBase64Url(forgedSecretKey)
      })
    }),
    hmacSha256: (key, data) =>
      nodeNoiseCrypto.hmacSha256(key, isForgedSecret(data) ? new Uint8Array(32) : data),
    x25519: (secretKey, publicKey) =>
      encodeBase64Url(secretKey) === forgedSecretKey
        ? forgedSecret
        : nodeNoiseCrypto.x25519(secretKey, publicKey)
  };
}

/** A platform that returns zeros for a low-order key, where Node throws. */
const zeroSecretCrypto: NoiseCrypto = {
  ...nodeNoiseCrypto,
  x25519: (secretKey, publicKey) => {
    try {
      return nodeNoiseCrypto.x25519(secretKey, publicKey);
    } catch {
      return new Uint8Array(32);
    }
  }
};

function withEphemeral(secretKey: string): NoiseCrypto {
  const basePoint = new Uint8Array(32);
  basePoint[0] = 9;

  return {
    ...nodeNoiseCrypto,
    generateKeyPair: () => ({
      publicKey: nodeNoiseCrypto.x25519(bytes(secretKey), basePoint),
      secretKey: bytes(secretKey)
    })
  };
}

function present<T>(value: T | null): T {
  if (value === null) {
    throw new Error("The message was refused");
  }

  return value;
}

function bytes(input: string): Uint8Array {
  return Buffer.from(input, "hex");
}

function hex(input: Uint8Array): string {
  return Buffer.from(input).toString("hex");
}
