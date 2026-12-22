/**
 * Noise_KK_25519_AESGCM_SHA256 from the Noise Protocol Framework, revision 34
 * (https://noiseprotocol.org/noise.html). The caller passes the cryptography of its
 * platform. The only difference from the standard: a message can be longer than
 * 65,535 bytes.
 */

export type NoiseKeyPair = {
  readonly publicKey: Uint8Array;
  readonly secretKey: Uint8Array;
};

export type AesGcmEncryptInput = {
  readonly associatedData: Uint8Array;
  readonly key: Uint8Array;
  readonly nonce: Uint8Array;
  readonly plaintext: Uint8Array;
};

export type AesGcmDecryptInput = {
  readonly associatedData: Uint8Array;
  /** Ends with the 16-byte tag. */
  readonly ciphertext: Uint8Array;
  readonly key: Uint8Array;
  readonly nonce: Uint8Array;
};

export type NoiseCrypto = {
  /** Throws or returns null when the tag does not match. */
  readonly aesGcmDecrypt: (input: AesGcmDecryptInput) => Uint8Array | null;
  /** The result ends with the 16-byte tag. */
  readonly aesGcmEncrypt: (input: AesGcmEncryptInput) => Uint8Array;
  readonly generateKeyPair: () => NoiseKeyPair;
  readonly hmacSha256: (key: Uint8Array, data: Uint8Array) => Uint8Array;
  readonly sha256: (data: Uint8Array) => Uint8Array;
  /** Can throw for a low-order public key. */
  readonly x25519: (secretKey: Uint8Array, publicKey: Uint8Array) => Uint8Array;
};

export type NoiseTransport = {
  /** Null when the message is not the next one of the other side; then for good. */
  readonly decrypt: (message: Uint8Array) => Uint8Array | null;
  readonly encrypt: (payload: Uint8Array) => Uint8Array;
};

type NoiseIdentityInput = {
  readonly crypto: NoiseCrypto;
  readonly prologue: Uint8Array;
  readonly remotePublicKey: Uint8Array;
  readonly staticKeyPair: NoiseKeyPair;
};

export type StartedNoiseExchange = {
  readonly message: Uint8Array;
  /** Null when the reply does not decrypt; the exchange is then over. */
  readonly readReply: (
    message: Uint8Array
  ) => { readonly payload: Uint8Array; readonly transport: NoiseTransport } | null;
};

export type ReceivedNoiseExchange = {
  readonly ephemeralPublicKey: Uint8Array;
  readonly payload: Uint8Array;
  /** Works once: a second reply would use a key and a nonce again. */
  readonly reply: (payload: Uint8Array) => {
    readonly message: Uint8Array;
    readonly transport: NoiseTransport;
  };
};

const protocolName = "Noise_KK_25519_AESGCM_SHA256";
const keyLength = 32;
const tagLength = 16;
const empty = new Uint8Array(0);

/** The initiator: writes message 1 and reads message 2. */
export function startNoiseExchange(
  input: NoiseIdentityInput & { readonly payload: Uint8Array }
): StartedNoiseExchange {
  const { crypto, remotePublicKey, staticKeyPair } = input;
  const handshake = createHandshake(crypto, [
    input.prologue,
    staticKeyPair.publicKey,
    remotePublicKey
  ]);
  const ephemeral = crypto.generateKeyPair();

  handshake.mixHash(ephemeral.publicKey);
  handshake.mixKey(sharedSecret(crypto, ephemeral.secretKey, remotePublicKey));
  handshake.mixKey(sharedSecret(crypto, staticKeyPair.secretKey, remotePublicKey));

  return {
    message: concat([ephemeral.publicKey, handshake.encryptAndHash(input.payload)]),
    readReply: (message) => {
      if (message.length < keyLength + tagLength) {
        return null;
      }

      try {
        const remoteEphemeral = message.slice(0, keyLength);

        handshake.mixHash(remoteEphemeral);
        handshake.mixKey(sharedSecret(crypto, ephemeral.secretKey, remoteEphemeral));
        handshake.mixKey(sharedSecret(crypto, staticKeyPair.secretKey, remoteEphemeral));

        const payload = handshake.decryptAndHash(message.slice(keyLength));
        const keys = handshake.split();

        return {
          payload,
          transport: createTransport(crypto, {
            receiveKey: keys.fromResponder,
            sendKey: keys.fromInitiator
          })
        };
      } catch {
        return null;
      }
    }
  };
}

/** The responder: reads message 1 and writes message 2. */
export function readNoiseExchange(
  input: NoiseIdentityInput & { readonly message: Uint8Array }
): ReceivedNoiseExchange | null {
  const { crypto, message, remotePublicKey, staticKeyPair } = input;

  if (message.length < keyLength + tagLength) {
    return null;
  }

  const remoteEphemeral = message.slice(0, keyLength);
  let handshake: Handshake;
  let payload: Uint8Array;

  try {
    handshake = createHandshake(crypto, [
      input.prologue,
      remotePublicKey,
      staticKeyPair.publicKey
    ]);
    handshake.mixHash(remoteEphemeral);
    handshake.mixKey(sharedSecret(crypto, staticKeyPair.secretKey, remoteEphemeral));
    handshake.mixKey(sharedSecret(crypto, staticKeyPair.secretKey, remotePublicKey));
    payload = handshake.decryptAndHash(message.slice(keyLength));
  } catch {
    return null;
  }

  let replied = false;

  return {
    ephemeralPublicKey: remoteEphemeral,
    payload,
    reply: (replyPayload) => {
      if (replied) {
        throw new Error("The exchange already has a reply");
      }
      replied = true;

      const ephemeral = crypto.generateKeyPair();

      handshake.mixHash(ephemeral.publicKey);
      handshake.mixKey(sharedSecret(crypto, ephemeral.secretKey, remoteEphemeral));
      handshake.mixKey(sharedSecret(crypto, ephemeral.secretKey, remotePublicKey));

      const reply = concat([ephemeral.publicKey, handshake.encryptAndHash(replyPayload)]);
      const keys = handshake.split();

      return {
        message: reply,
        transport: createTransport(crypto, {
          receiveKey: keys.fromInitiator,
          sendKey: keys.fromResponder
        })
      };
    }
  };
}

type Handshake = {
  readonly decryptAndHash: (ciphertext: Uint8Array) => Uint8Array;
  readonly encryptAndHash: (plaintext: Uint8Array) => Uint8Array;
  readonly mixHash: (data: Uint8Array) => void;
  readonly mixKey: (inputKeyMaterial: Uint8Array) => void;
  readonly split: () => {
    readonly fromInitiator: Uint8Array;
    readonly fromResponder: Uint8Array;
  };
};

function createHandshake(
  crypto: NoiseCrypto,
  hashedFirst: readonly Uint8Array[]
): Handshake {
  // The name is shorter than a hash, so the first hash is the name and zeros.
  const name = new Uint8Array(32);
  name.set(Array.from(protocolName, (char) => char.charCodeAt(0)));

  let chainingKey: Uint8Array = name;
  let hash: Uint8Array = name;
  let key: Uint8Array = empty;
  const mixHash = (data: Uint8Array): void => {
    hash = crypto.sha256(concat([hash, data]));
  };
  hashedFirst.forEach(mixHash);

  // Every payload of KK follows a new key, so its nonce is always 0.
  return {
    decryptAndHash: (ciphertext) => {
      const plaintext = crypto.aesGcmDecrypt({
        associatedData: hash,
        ciphertext,
        key,
        nonce: nonceFor(0n)
      });

      if (!plaintext) {
        throw new Error("Decryption failed");
      }

      mixHash(ciphertext);

      return plaintext;
    },
    encryptAndHash: (plaintext) => {
      const ciphertext = crypto.aesGcmEncrypt({
        associatedData: hash,
        key,
        nonce: nonceFor(0n),
        plaintext
      });

      mixHash(ciphertext);

      return ciphertext;
    },
    mixHash,
    mixKey: (inputKeyMaterial) => {
      [chainingKey, key] = deriveTwoKeys(crypto, chainingKey, inputKeyMaterial);
    },
    split: () => {
      const [fromInitiator, fromResponder] = deriveTwoKeys(crypto, chainingKey, empty);

      return { fromInitiator, fromResponder };
    }
  };
}

function createTransport(
  crypto: NoiseCrypto,
  keys: { readonly receiveKey: Uint8Array; readonly sendKey: Uint8Array }
): NoiseTransport {
  let received = 0n;
  let sent = 0n;
  let failed = false;

  return {
    decrypt: (message) => {
      if (failed || message.length < tagLength) {
        failed = true;
        return null;
      }

      let payload: Uint8Array | null;

      try {
        payload = crypto.aesGcmDecrypt({
          associatedData: empty,
          ciphertext: message,
          key: keys.receiveKey,
          nonce: nonceFor(received)
        });
      } catch {
        payload = null;
      }

      if (payload) {
        received += 1n;
      } else {
        failed = true;
      }

      return payload;
    },
    encrypt: (payload) => {
      const message = crypto.aesGcmEncrypt({
        associatedData: empty,
        key: keys.sendKey,
        nonce: nonceFor(sent),
        plaintext: payload
      });
      sent += 1n;

      return message;
    }
  };
}

/** HKDF-SHA-256 with the chaining key as salt, an empty info and two outputs. */
function deriveTwoKeys(
  crypto: NoiseCrypto,
  chainingKey: Uint8Array,
  inputKeyMaterial: Uint8Array
): [Uint8Array, Uint8Array] {
  const temporaryKey = crypto.hmacSha256(chainingKey, inputKeyMaterial);
  const first = crypto.hmacSha256(temporaryKey, new Uint8Array([1]));
  const second = crypto.hmacSha256(temporaryKey, concat([first, new Uint8Array([2])]));

  return [first, second];
}

function sharedSecret(
  crypto: NoiseCrypto,
  secretKey: Uint8Array,
  publicKey: Uint8Array
): Uint8Array {
  if (secretKey.length !== keyLength || publicKey.length !== keyLength) {
    throw new Error("Invalid key length");
  }

  const secret = crypto.x25519(secretKey, publicKey);

  if (secret.every((byte) => byte === 0)) {
    throw new Error("Invalid public key");
  }

  return secret;
}

/** Four zero bytes and the counter as 8 bytes, big-endian. */
function nonceFor(counter: bigint): Uint8Array {
  const nonce = new Uint8Array(12);
  new DataView(nonce.buffer).setBigUint64(4, counter);

  return nonce;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const output = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let offset = 0;

  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }

  return output;
}
