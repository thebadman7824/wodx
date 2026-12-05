/**
 * Runner signatures (4 Dec 2026 autonomy plan, step 1). Everything the job runner vouches for (its proof bundles,
 * ledger lines, the ledger's anchor and cached verdicts) is signed with one Ed25519 key pair:
 *   - the private key (config keyFile) is readable only by the wodx-runner account (and SYSTEM), so only the runner can sign;
 *   - the public key is committed at registry/keys/runner-ed25519.pub, so anyone (any account, CI) can check, and
 *     checking needs no secret.
 * Each kind of record is signed under its own domain ("wodx-runner-bundle\n" + canonical JSON, and so on), so a
 * signature made for one kind can never pass as another.
 *
 * Bundles: schema 2, writtenBy "runner", signature {alg: "Ed25519", keyId, sig}; keyId is the first 16 hex of the
 * public key's sha256. A bundle signed the earlier way (alg HMAC-SHA256, made only by tests before 4 Dec 19:00Z) is
 * refused with that reason, never checked against a secret.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import {canon} from "../read.mjs";

export const ALG = "Ed25519";
export const DOMAINS = {bundle: "wodx-runner-bundle", ledger: "wodx-runner-ledger", anchor: "wodx-runner-anchor", verdict: "wodx-runner-verdict"};

/** A new key pair as PEM strings (tests; ops/make-key.mjs for the real one). */
export function newKeyPair() {
  const {privateKey, publicKey} = crypto.generateKeyPairSync("ed25519");
  return {priv: privateKey.export({type: "pkcs8", format: "pem"}), pub: publicKey.export({type: "spki", format: "pem"})};
}
/** The public key that belongs to a private key. */
export const publicOf = priv => crypto.createPublicKey(priv).export({type: "spki", format: "pem"});
/** A key file's PEM text, or null when it is missing or unreadable (never created here). */
export function readKey(file) { try { return file && fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null; } catch { return null; } }
/** The runner's keys from a private key file: {priv, pub}, or null. */
export function loadKeys(privFile) {
  const priv = readKey(privFile);
  if ( !priv ) return null;
  try { return {priv, pub: publicOf(priv)}; } catch { return null; }
}
export const keyIdOf = pub => crypto.createHash("sha256").update(String(pub).trim()).digest("hex").slice(0, 16);

const message = (domain, fields) => Buffer.from(`${DOMAINS[domain]}\n${canon(fields)}`);
export function signFields(priv, domain, fields) {
  if ( !DOMAINS[domain] ) throw new Error(`unknown signing domain ${domain}`);
  return crypto.sign(null, message(domain, fields), priv).toString("base64");
}
export function verifyFields(pub, domain, fields, sig) {
  if ( !pub || typeof sig !== "string" || !DOMAINS[domain] ) return false;
  try { return crypto.verify(null, message(domain, fields), pub, Buffer.from(sig, "base64")); } catch { return false; }
}

export function signBundle(bundle, keys) {
  const {signature, ...fields} = bundle;
  return {...fields, signature: {alg: ALG, keyId: keyIdOf(keys.pub), sig: signFields(keys.priv, "bundle", fields)}};
}

/** Problems with a runner bundle's signature against the public key (an empty list when it verifies). */
export function signatureProblems(bundle, pub) {
  const {signature, ...fields} = bundle ?? {};
  if ( !signature ) return ["the bundle carries no runner signature"];
  if ( signature.alg !== ALG ) return [`the signature's alg is "${signature.alg}"; runner bundles are signed with ${ALG} (HMAC bundles from before 4 Dec 19:00Z are no longer accepted)`];
  if ( !pub ) return ["the runner's public key (registry/keys/runner-ed25519.pub) is not here, so the runner signature cannot be checked"];
  if ( signature.keyId !== keyIdOf(pub) ) return ["the bundle was signed with a different runner key"];
  if ( !verifyFields(pub, "bundle", fields, signature.sig) ) return ["the runner signature does not verify: the bundle was changed after the runner wrote it"];
  return [];
}
