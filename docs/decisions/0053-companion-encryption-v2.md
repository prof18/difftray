# Decision 0053: Companion Encryption Version 2

## Status

Accepted

## Context

Version 1 of the companion encryption is a NaCl box between two fixed keys. Its cipher,
XSalsa20-Poly1305, is not part of the cryptography that operating systems and Node bring
along, so every side needs a library for it. The format also has three weaknesses:

- One stolen secret key opens all traffic that somebody recorded before.
- A live event can be sent again or in another order without being noticed.
- While a code pairing waits for approval, the answer "denied" is plain text, so anybody
  on the network can fake it.

A new cipher alone, for example AES-256-GCM with the same fixed keys, would remove the
library and keep all three weaknesses.

## Decision

- The desktop accepts a second format, `Noise_KK_25519_AESGCM_SHA256` of the Noise
  Protocol Framework, beside version 1. It is a published protocol with public test
  vectors, and it needs only cryptography that platforms bring along.
- The X25519 key pairs of version 1 stay the identities, so nobody pairs again.
- The Noise steps are in `packages/companion-protocol` and get the cryptography as a
  parameter. The desktop passes the functions of Node. There is no new dependency.
- Every request is one complete exchange. On the events socket, the exchange gives one
  key per direction, and the frame counter makes a repeated, lost or reordered frame
  fail.
- After message 1 decrypts, every answer is encrypted, errors included. An unknown device
  and a message that does not decrypt get the same plain `401`.
- The server refuses a repeated message 1 and a message from before its own start. Paired
  devices, pairing messages and revoked devices have separate memories: anybody can send
  a pairing message, and must not be able to lock out a paired device.
- The start check alone has a gap: a message of a device whose clock is ahead can have a
  time after the next start, and the memory is empty then. So the desktop saves the latest
  such time per paired device before the message has an effect, and refuses everything up
  to it after a start. This goes further than the check of the start time.
- The fingerprint that the user compares stays the one of the device key. A hash of the
  exchange would let an attacker between the two sides search for a match on both.
- The protocol version stays 1 and the version 1 handshake gets no new field, because
  released clients refuse unknown fields. `GET /companion/v2/handshake` tells a client
  that the desktop knows version 2.
- A message can be longer than the 65,535 bytes of the standard, because a diff can be.

[`docs/companion-protocol.md`](../companion-protocol.md) describes the format.

## Consequences

Positive:

- A client needs no cryptography library.
- A stolen key opens no recorded responses or live events.
- Devices with either version work on the same desktop at the same time.

Negative:

- The secret key of the desktop still opens recorded requests. The first message can only
  use the fixed key of the desktop, and one more round trip per request is not worth it.
- A client whose clock is behind is refused for that time after the desktop starts.
- A client whose clock was ahead and is set back around a start of the desktop is refused
  for at most five minutes.
- The repeat check trusts the clock of the desktop. When that clock is set back, a recorded
  message can pass once more, around a restart or after its entry was dropped, and clients
  can be refused until the clock reaches the start time of the server again.
- A client must build a new message for every attempt, because a copy is refused.
- The desktop has two formats to maintain, and version 1 keeps its weaknesses for the
  devices that use it.
