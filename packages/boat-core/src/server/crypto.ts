import crypto from "node:crypto";

export class Secret<T extends string = string> {
  readonly #value: T;

  constructor(value: T) {
    this.#value = value;
  }

  expose(): T {
    return this.#value;
  }

  toJSON(): string {
    return "[redacted]";
  }

  toString(): string {
    return "[redacted]";
  }

  [Symbol.for("nodejs.util.inspect.custom")](): string {
    return "Secret([redacted])";
  }
}

export function sha256Buffer(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

export function randomBase64Url(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export interface PkcePair {
  verifier: string;
  challenge: string;
  method: "S256";
}

export function generatePkcePair(): PkcePair {
  const verifier = crypto.randomBytes(48).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier, "ascii")
    .digest("base64url");
  return { verifier, challenge, method: "S256" };
}

export function deriveEncryptionKey(envHex?: string, fallbackSalt = "boat-dev-key"): Buffer {
  if (envHex && /^[0-9a-fA-F]{64}$/.test(envHex.trim())) {
    return Buffer.from(envHex.trim(), "hex");
  }
  if (process.env.NODE_ENV === "production" && process.env.BOAT_ALLOW_DEV_ENC_KEY !== "1") {
    throw new Error(
      "BOAT_TOKEN_ENC_KEY must be set to a 64-character hex string in production (generate with: openssl rand -hex 32)"
    );
  }
  return crypto.createHash("sha256").update(`dev-only-key:${fallbackSalt}`, "utf8").digest();
}

export function encryptSecret(plaintext: string, key: Buffer, aad: string): Buffer {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]);
}

export function decryptSecret(blob: Uint8Array | Buffer, key: Buffer, aad: string): string {
  const buf = Buffer.from(blob);
  if (buf.length < 28) {
    throw new Error("Encrypted payload is malformed");
  }
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ciphertext = buf.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}
