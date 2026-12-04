/**
 * Runner bundles (4 Dec 2026 autonomy plan, step 1): proof bundles of schema 2 written by the job runner, not by
 * Claude, and signed with HMAC-SHA256 under the runner's key. The signature covers every other field of the bundle
 * (canonical JSON, keys sorted). tools/autonomy/proof.mjs checks it: a bundle for a class the runner owns passes only
 * when it says writtenBy "runner" and its signature verifies with the runner's key.
 * The key file's path comes from tools/autonomy/runner/config.json (keyFile) or WODX_RUNNER_KEY. Once Ben has made the
 * wodxrun account, only that account can read the key, so a session running as Ben cannot sign a bundle.
 */
import crypto from "node:crypto";
import {hmacOf} from "../read.mjs";

export const ALG = "HMAC-SHA256";
export const keyIdOf = key => crypto.createHash("sha256").update(String(key)).digest("hex").slice(0, 16);

export function signBundle(bundle, key) {
  const {signature, ...fields} = bundle;
  return {...fields, signature: {alg: ALG, keyId: keyIdOf(key), hmac: hmacOf(key, fields)}};
}

/** Problems with a runner bundle's signature (an empty list when it verifies). */
export function signatureProblems(bundle, key) {
  const {signature, ...fields} = bundle ?? {};
  if ( !signature ) return ["the bundle carries no runner signature"];
  if ( signature.alg !== ALG ) return [`the signature's alg is "${signature.alg}", not ${ALG}`];
  if ( !key ) return ["the runner's key is not readable here, so the runner signature cannot be checked"];
  if ( signature.keyId !== keyIdOf(key) ) return ["the bundle was signed with a different runner key"];
  if ( signature.hmac !== hmacOf(key, fields) ) return ["the runner signature does not verify: the bundle was changed after the runner wrote it"];
  return [];
}
