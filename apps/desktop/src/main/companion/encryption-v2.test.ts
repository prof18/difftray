import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  encodeBase64Url,
  sealRequestV2,
  type EncodedKeyPair,
  type EncryptionPurpose,
  type RequestV2
} from "@difftray/companion-protocol";
import { openStorage, type DifftrayStorage } from "@difftray/storage";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getOrCreateCompanionServerIdentity } from "./auth.js";
import {
  createCompanionEncryptionV2,
  type CompanionEncryptionV2
} from "./encryption-v2.js";
import { nodeNoiseCrypto } from "./node-noise-crypto.js";

const minuteMs = 60_000;
const startMs = Date.parse("2026-07-02T12:00:00.000Z");
const phone = createKeys();

describe("companion encryption version 2 checks", () => {
  let directory: string;
  let nowMs: number;
  let storage: DifftrayStorage;

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "difftray-encryption-v2-"));
    storage = openStorage(path.join(directory, "difftray.sqlite"));
    nowMs = startMs;
    pair(phone, "phone");
  });

  afterEach(() => {
    storage.close();
    rmSync(directory, { force: true, recursive: true });
  });

  it("refuses the same message twice, whatever its base64url text", () => {
    const encryption = create();
    const request = seal();

    expect(encryption.open(request, "request")?.refusal).toBeNull();
    expect(encryption.open(request, "request")?.refusal).toBe("repeated");
    expect(encryption.open(otherText(request), "request")?.refusal).toBe("repeated");
  });

  it("remembers a message as long as its clock check can pass", () => {
    const encryption = create();
    const request = seal({ sentAt: startMs + 5 * minuteMs });

    expect(encryption.open(request, "request")?.refusal).toBeNull();
    nowMs += 10 * minuteMs;
    encryption.open(seal({ sentAt: nowMs }), "request");
    expect(encryption.open(request, "request")?.refusal).toBe("repeated");
    nowMs += 1;
    expect(encryption.open(request, "request")?.refusal).toBe("clock");
  });

  it("refuses a message from before its start", () => {
    const encryption = create();

    expect(encryption.open(seal({ sentAt: startMs - 1 }), "request")?.refusal).toBe(
      "clock"
    );
    expect(encryption.open(seal({ sentAt: startMs }), "request")?.refusal).toBeNull();
  });

  it("does not remember a message that fails its clock check", () => {
    const encryption = create();
    const early = seal({ sentAt: startMs + 6 * minuteMs });

    expect(encryption.open(early, "request")?.refusal).toBe("clock");
    nowMs += 2 * minuteMs;
    expect(encryption.open(early, "request")?.refusal).toBeNull();
  });

  it("refuses new messages while its memory is full and drops no valid entry", () => {
    const encryption = create({ memoryLimit: 2 });
    const oldest = seal();
    encryption.open(oldest, "request");
    encryption.open(seal(), "request");

    expect(encryption.open(seal(), "request")?.refusal).toBe("memory_full");
    expect(encryption.open(oldest, "request")?.refusal).toBe("repeated");

    nowMs += 10 * minuteMs + 1;
    expect(encryption.open(seal({ sentAt: nowMs }), "request")?.refusal).toBeNull();
  });

  it("keeps a paired phone working while the pairing memory is full", () => {
    const encryption = create({ memoryLimit: 1 });
    encryption.open(seal({ device: createKeys(), purpose: "pair" }), "pair");
    const refused = seal({ device: createKeys(), purpose: "pair" });

    expect(encryption.open(refused, "pair")?.refusal).toBe("memory_full");
    expect(encryption.open(seal(), "request")?.refusal).toBeNull();
  });

  it("keeps pairing possible while a revoked phone fills its memory", () => {
    const encryption = create({ memoryLimit: 1 });
    storage.revokeCompanionDevice("phone");

    expect(encryption.open(seal(), "request")?.refusal).toBe("revoked");
    expect(encryption.open(seal(), "request")?.refusal).toBe("memory_full");
    expect(
      encryption.open(seal({ device: createKeys(), purpose: "pair" }), "pair")?.refusal
    ).toBeNull();
  });

  it("still refuses a message of a revoked phone after the phone pairs again", () => {
    const encryption = create();
    const request = seal();
    storage.revokeCompanionDevice("phone");
    encryption.open(request, "request");
    pair(phone, "phone");

    expect(encryption.open(request, "request")?.refusal).toBe("repeated");
  });

  it("refuses an old message for a whole run, also when its saved time is dropped", () => {
    const tablet = createKeys();
    pair(tablet, "tablet");
    const latest = seal({ sentAt: startMs + 3 * minuteMs });
    const earlier = seal({ sentAt: startMs + 2 * minuteMs });
    accept(create(), latest, earlier);
    nowMs += minuteMs / 2;
    const encryption = create();
    const ofTablet = { device: tablet, sentAt: startMs + 2 * minuteMs };
    expect(encryption.open(seal(ofTablet), "request")?.refusal).toBeNull();

    nowMs = startMs + 3 * minuteMs + 1;
    accept(encryption, seal({ device: tablet, sentAt: nowMs + minuteMs }));

    expect(storage.getCompanionFutureMessageTimes()).toEqual({
      tablet: nowMs + minuteMs
    });
    expect(encryption.open(latest, "request")?.refusal).toBe("clock");
    expect(encryption.open(earlier, "request")?.refusal).toBe("clock");
    expect(encryption.open(seal({ sentAt: nowMs }), "request")?.refusal).toBeNull();
  });

  it("does not open a message of an unknown phone", () => {
    expect(create().open(seal({ device: createKeys() }), "request")).toBeNull();
  });

  function create(options: { readonly memoryLimit?: number } = {}) {
    return createCompanionEncryptionV2({
      ...options,
      now: () => new Date(nowMs),
      storage
    });
  }

  function accept(encryption: CompanionEncryptionV2, ...requests: RequestV2[]): void {
    for (const request of requests) {
      const exchange = encryption.open(request, "request");
      expect(exchange?.refusal).toBeNull();
      if (exchange) {
        encryption.accept(exchange);
      }
    }
  }

  function pair(keys: EncodedKeyPair, id: string): void {
    storage.upsertCompanionDevice({
      id,
      name: id,
      platform: "ios",
      publicKey: keys.publicKey
    });
  }

  function seal(
    input: {
      readonly device?: EncodedKeyPair;
      readonly purpose?: EncryptionPurpose;
      readonly sentAt?: number;
    } = {}
  ): RequestV2 {
    return sealRequestV2({
      crypto: nodeNoiseCrypto,
      deviceKeyPair: input.device ?? phone,
      plaintext: { kind: "test", ts: new Date(input.sentAt ?? startMs).toISOString() },
      purpose: input.purpose ?? "request",
      serverPublicKey: getOrCreateCompanionServerIdentity({ appVersion: "test", storage })
        .serverPublicKey
    }).request;
  }
});

function createKeys(): EncodedKeyPair {
  const keys = nodeNoiseCrypto.generateKeyPair();

  return {
    publicKey: encodeBase64Url(keys.publicKey),
    secretKey: encodeBase64Url(keys.secretKey)
  };
}

/** Changes the unused bits at the end of both texts, which decode to the same bytes. */
function otherText(request: RequestV2): RequestV2 {
  return {
    ...request,
    devicePk: nextLastChar(request.devicePk),
    m: nextLastChar(request.m)
  };
}

function nextLastChar(text: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const last = alphabet.charAt(alphabet.indexOf(text.slice(-1)) + 1);
  const changed = `${text.slice(0, -1)}${last}`;

  expect(Buffer.from(changed, "base64url")).toEqual(Buffer.from(text, "base64url"));

  return changed;
}
