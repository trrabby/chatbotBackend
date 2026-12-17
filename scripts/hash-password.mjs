#!/usr/bin/env node
// Usage:  npm run hash-password -- "your password"   (or no argument to be prompted)
//         npm run dev:hash-password                  (old name, kept as alias)
// Prints the DEV_PASSWORD_HASH line to paste into the backend env.
// The password itself is never stored anywhere.
//
// WHY COLONS: Dokploy / docker-compose interpolate $variables in env
// values, so a classic scrypt$<salt>$<hash> value gets its $salt/$hash
// parts eaten and NO password can ever match (login 401 forever). The
// colon form scrypt:<salt>:<hash> contains no $ and pastes safely
// everywhere. If you must use the $ form in Dokploy/compose, escape
// every $ as $$.
import { randomBytes, scryptSync } from "node:crypto";
import readline from "node:readline";
const make = (pw) => {
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, 64).toString("hex");
  return { colon: `scrypt:${salt.toString("hex")}:${hash}`, dollar: `scrypt$${salt.toString("hex")}$${hash}` };
};
const done = (pw) => {
  if (!pw || pw.length < 10) { console.error("Use a password of at least 10 characters."); process.exit(1); }
  const { colon, dollar } = make(pw);
  console.log("\nSimplest first login (temporary, then switch to the hash):\n");
  console.log("DEV_USERNAME=developer");
  console.log("DEV_PASSWORD=<the password you just typed>");
  console.log("\nPreferred — paste into Dokploy / .env exactly as shown (colon form, no $):\n");
  console.log("DEV_USERNAME=developer");
  console.log(`DEV_PASSWORD_HASH=${colon}`);
  console.log("\nOnly if you insist on the $ form in Dokploy/compose, escape every $ as $$:");
  console.log(`DEV_PASSWORD_HASH=${dollar.replaceAll("$", "$$")}`);
  console.log("\nThen REDEPLOY the backend — env changes do nothing until redeploy.");
  console.log("(Optional) DEV_TOKEN_SECRET=<long-random-secret>\n");
};
const arg = process.argv.slice(2).join(" ");
if (arg) done(arg);
else { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question("Developer password (min 10 chars): ", (p) => { rl.close(); done(p); }); }
