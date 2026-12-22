import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync
} from "node:crypto";

import type { NoiseCrypto } from "@difftray/companion-protocol";

// Node takes X25519 keys only in a container. These bytes come before the raw key.
const pkcs8Prefix = Buffer.from("302e020100300506032b656e04220420", "hex");
const spkiPrefix = Buffer.from("302a300506032b656e032100", "hex");
const tagLength = 16;

/** The cryptography of Node and Electron for the companion's Noise exchange. */
export const nodeNoiseCrypto: NoiseCrypto = {
  aesGcmDecrypt: ({ associatedData, ciphertext, key, nonce }) => {
    const tagStart = ciphertext.length - tagLength;
    const decipher = createDecipheriv("aes-256-gcm", key, nonce, {
      authTagLength: tagLength
    });
    decipher.setAAD(associatedData);
    decipher.setAuthTag(ciphertext.subarray(tagStart));

    return Buffer.concat([
      decipher.update(ciphertext.subarray(0, tagStart)),
      decipher.final()
    ]);
  },
  aesGcmEncrypt: ({ associatedData, key, nonce, plaintext }) => {
    const cipher = createCipheriv("aes-256-gcm", key, nonce, {
      authTagLength: tagLength
    });
    cipher.setAAD(associatedData);

    return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
  },
  generateKeyPair: () => {
    const { privateKey, publicKey } = generateKeyPairSync("x25519");

    return {
      publicKey: publicKey
        .export({ format: "der", type: "spki" })
        .subarray(spkiPrefix.length),
      secretKey: privateKey
        .export({ format: "der", type: "pkcs8" })
        .subarray(pkcs8Prefix.length)
    };
  },
  hmacSha256: (key, data) => createHmac("sha256", key).update(data).digest(),
  sha256: (data) => createHash("sha256").update(data).digest(),
  x25519: (secretKey, publicKey) =>
    diffieHellman({
      privateKey: createPrivateKey({
        format: "der",
        key: Buffer.concat([pkcs8Prefix, secretKey]),
        type: "pkcs8"
      }),
      publicKey: createPublicKey({
        format: "der",
        key: Buffer.concat([spkiPrefix, publicKey]),
        type: "spki"
      })
    })
};
