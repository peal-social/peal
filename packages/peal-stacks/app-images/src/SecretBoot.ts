const HKDF_SALT = "peal-compose-v1";

/**
 * Zero-dependency container entrypoint (`boot.mjs`) that populates missing
 * Peal secrets deterministically from `PEAL_SECRET_KEY` (via HKDF-SHA256)
 * before loading the bundled Alchemy entry. When `PEAL_SECRET_KEY` is unset,
 * it is a no-op and starts `target` directly.
 */
export const bootScript = (target: "./index.mjs" | "./runner.mjs"): string =>
  `import { createECDH, hkdfSync } from "node:crypto";

const HKDF_SALT = "${HKDF_SALT}";

const deriveHex = (masterKey, purpose) =>
  Buffer.from(hkdfSync("sha256", masterKey, HKDF_SALT, purpose, 32)).toString("hex");

const isUnset = (value) => value === undefined || value.trim() === "";

const supportsBlueskyOAuth = (publicUrl) => {
  if (isUnset(publicUrl)) return false;
  try {
    const parsed = new URL(publicUrl);
    return parsed.protocol === "https:" && parsed.port === "";
  } catch {
    return false;
  }
};

const blueskyClientKeysOf = (hex) => {
  const ecdh = createECDH("prime256v1");
  const scalar = Buffer.from(hex, "hex");
  ecdh.setPrivateKey(scalar);
  const point = ecdh.getPublicKey();
  const jwk = {
    kty: "EC",
    crv: "P-256",
    x: point.subarray(1, 33).toString("base64url"),
    y: point.subarray(33, 65).toString("base64url"),
    d: scalar.toString("base64url"),
  };
  return "stage-1:" + Buffer.from(JSON.stringify(jwk)).toString("base64url");
};

const deriveBlueskyClientKeys = (masterKey) => {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const purpose = attempt === 0 ? "bluesky-client-keys" : "bluesky-client-keys:" + attempt;
    try {
      return blueskyClientKeysOf(deriveHex(masterKey, purpose));
    } catch {
      continue;
    }
  }
  throw new Error("Could not derive a valid P-256 scalar for BLUESKY_CLIENT_KEYS");
};

const masterKey = process.env["PEAL_SECRET_KEY"]?.trim() ?? "";
if (masterKey !== "") {
  const setIfUnset = (name, value) => {
    if (isUnset(process.env[name])) {
      process.env[name] = value();
    }
  };
  setIfUnset("BETTER_AUTH_SECRET", () => deriveHex(masterKey, "better-auth-secret"));
  setIfUnset(
    "PEAL_TOKEN_KEYS",
    () =>
      "stage-1:" +
      Buffer.from(deriveHex(masterKey, "peal-token-keys"), "hex").toString("base64"),
  );
  setIfUnset("PEAL_VISITOR_SALT", () => deriveHex(masterKey, "peal-visitor-salt"));
  setIfUnset("PEAL_INBOX_DIGEST_KEY", () => deriveHex(masterKey, "peal-inbox-digest-key"));
  setIfUnset("PEAL_LEGAL_ROOT_KEY", () => deriveHex(masterKey, "peal-legal-root-key"));
  setIfUnset("PEAL_BILLING_ROOT_KEY", () => deriveHex(masterKey, "peal-billing-root-key"));
  setIfUnset("PEAL_ACCESS_ROOT_KEY", () => deriveHex(masterKey, "peal-access-root-key"));
  setIfUnset("PEAL_RECEIPT_KEY", () => deriveHex(masterKey, "peal-receipt-key"));
  const gatewayToken = () => deriveHex(masterKey, "cluster-gateway-token");
  setIfUnset("CLUSTER_GATEWAY_TOKEN", gatewayToken);
  setIfUnset("CLUSTER_Peal_TOKEN", gatewayToken);
  if (supportsBlueskyOAuth(process.env["PUBLIC_URL"])) {
    setIfUnset("BLUESKY_CLIENT_KEYS", () => deriveBlueskyClientKeys(masterKey));
  }
}

await import("${target}");
`;
