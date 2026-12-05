#!/usr/bin/env node
/**
 * Makes the job runner's Ed25519 key pair (4 Dec 2026 autonomy plan, step 1).
 *
 *   node tools/autonomy/runner/ops/make-key.mjs <private key file> <public key file>
 *
 * Writes the private key (PKCS#8 PEM) and the public key (SPKI PEM). It never overwrites either file: an existing key
 * stays as it is and the command stops. Run it from an admin window (setup-runner-account.ps1), which then locks the private key to wodx-runner and SYSTEM
 * (BEN-RUN-THESE.md); the public key file is committed at registry/keys/runner-ed25519.pub so anyone can check what
 * the runner signs. Prints the key id (first 16 hex of the public key's sha256), never the private key.
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {newKeyPair, keyIdOf} from "../bundle.mjs";

export function makeKey(privFile, pubFile) {
  for ( const f of [privFile, pubFile] ) if ( fs.existsSync(f) ) throw new Error(`${f} already exists; a runner key is never overwritten`);
  const {priv, pub} = newKeyPair();
  fs.mkdirSync(path.dirname(privFile), {recursive: true});
  fs.mkdirSync(path.dirname(pubFile), {recursive: true});
  fs.writeFileSync(privFile, priv, {flag: "wx", mode: 0o600});
  fs.writeFileSync(pubFile, pub, {flag: "wx"});
  return keyIdOf(pub);
}

if ( process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) ) {
  const [privFile, pubFile] = process.argv.slice(2);
  if ( !privFile || !pubFile ) { console.error("usage: make-key.mjs <private key file> <public key file>"); process.exit(2); }
  try { console.log(`runner key made, key id ${makeKey(privFile, pubFile)}; public key at ${pubFile}`); }
  catch (e) { console.error(e.message); process.exit(1); }
}
