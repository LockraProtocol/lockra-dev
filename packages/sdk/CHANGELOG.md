# Changelog

## 1.1.0

- Quantum Shield: `seal(message, { shield: true })` adds a post-quantum inner layer (HKDF-SHA-256 + AES-256-GCM under a 256-bit key) and returns `shieldKey`. `open(link, { shieldKey })` removes it. Same format as lockra.buzz.
- New error code `BAD_SHIELD_KEY`.

## 1.0.2

- First release published from GitHub Actions with npm Trusted Publishing.

## 1.0.1

- Docs: npm and CI badges, link to the source repository.
- Releases are now published with npm Trusted Publishing.

## 1.0.0

First public release.

- `seal`, `open` (with optional `wait`), `inspect`.
- Sealed files: `sealFile`, `openFile` (byte-compatible `.lockra` format).
- Optional EIP-191 wallet signatures: `walletMessage`, `attachSignature`.
- Beacon signatures verified against the drand public key; untrusted relays are skipped.
- Full TypeScript definitions.
- Interoperable with links and files created on lockra.buzz.
