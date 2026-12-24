import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { AppError } from "../../utils/app-error.js";
import 'dotenv/config'
function encryptionKey() {
  const encoded = process.env.INTEGRATION_ENCRYPTION_KEY || "jqQdTa+8/IWJrT94iemoHMBQGR8YTBhsjD2HzPDB+Qo=";
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) {
    throw new AppError(503, "INTEGRATION_ENCRYPTION_NOT_CONFIGURED", "INTEGRATION_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
  }
  return key;
}

export function encryptCredential(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(".");
}

export function decryptCredential(encryptedValue) {
  try {
    const [version, encodedIv, encodedTag, encodedCiphertext] = encryptedValue.split(".");
    if (version !== "v1" || !encodedIv || !encodedTag || !encodedCiphertext) throw new Error("Unsupported credential format");
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(encodedIv, "base64"));
    decipher.setAuthTag(Buffer.from(encodedTag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(encodedCiphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
    return JSON.parse(plaintext);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(500, "INTEGRATION_CREDENTIAL_UNAVAILABLE", "The saved integration credential could not be decrypted");
  }
}
