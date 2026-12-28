import {
  createHash,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign,
} from "node:crypto";

const UP = 0x01;
const UV = 0x04;
const BACKED_UP = 0x18;
const HAS_KEY = 0x40;

const b64 = (bytes: Buffer) => bytes.toString("base64url");
const sha256 = (data: string | Buffer) =>
  createHash("sha256").update(data).digest();

interface Ceremony {
  origin: string;
  rpId?: string;
  /** False for a device that was only touched, with no fingerprint, face, or PIN */
  verifiesPerson?: boolean;
}

/** Stands in for a phone or laptop, signing with a real key so the server's checks really run */
export class TestAuthenticator {
  readonly id = randomBytes(16);
  readonly #privateKey: KeyObject;
  readonly #x: Buffer;
  readonly #y: Buffer;

  constructor() {
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const { x = "", y = "" } = pair.publicKey.export({ format: "jwk" });
    this.#privateKey = pair.privateKey;
    this.#x = Buffer.from(x, "base64url");
    this.#y = Buffer.from(y, "base64url");
  }

  get credentialId() {
    return b64(this.id);
  }

  #authData(ceremony: Ceremony, extraFlags = 0, extra = Buffer.alloc(0)) {
    const rpId = ceremony.rpId ?? new URL(ceremony.origin).hostname;
    const person = ceremony.verifiesPerson === false ? 0 : UV;
    return Buffer.concat([
      sha256(rpId),
      Buffer.from([UP | person | BACKED_UP | extraFlags]),
      // Synced passkeys always count zero
      Buffer.alloc(4),
      extra,
    ]);
  }

  #clientData(type: string, challenge: string, origin: string) {
    return Buffer.from(
      JSON.stringify({ type, challenge, origin, crossOrigin: false }),
    );
  }

  /** What the browser sends back after making a passkey */
  register(challenge: string, ceremony: Ceremony) {
    // An ES256 public key in COSE, written out by hand since it never changes shape
    const key = Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]),
      this.#x,
      Buffer.from([0x22, 0x58, 0x20]),
      this.#y,
    ]);
    const authData = this.#authData(
      ceremony,
      HAS_KEY,
      Buffer.concat([
        Buffer.alloc(16),
        Buffer.from([0, this.id.length]),
        this.id,
        key,
      ]),
    );
    const text = (value: string) =>
      Buffer.concat([
        Buffer.from([0x60 + value.length]),
        Buffer.from(value, "ascii"),
      ]);
    const attestationObject = Buffer.concat([
      Buffer.from([0xa3]),
      text("fmt"),
      text("none"),
      text("attStmt"),
      Buffer.from([0xa0]),
      text("authData"),
      Buffer.from([0x58, authData.length]),
      authData,
    ]);
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(
          this.#clientData("webauthn.create", challenge, ceremony.origin),
        ),
        attestationObject: b64(attestationObject),
        transports: ["internal", "hybrid"],
      },
    };
  }

  /** What the browser sends back after signing in */
  signIn(challenge: string, ceremony: Ceremony) {
    const authenticatorData = this.#authData(ceremony);
    const clientData = this.#clientData(
      "webauthn.get",
      challenge,
      ceremony.origin,
    );
    const signature = sign(
      "sha256",
      Buffer.concat([authenticatorData, sha256(clientData)]),
      this.#privateKey,
    );
    return {
      id: this.credentialId,
      rawId: this.credentialId,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64(clientData),
        authenticatorData: b64(authenticatorData),
        signature: b64(signature),
      },
    };
  }
}
