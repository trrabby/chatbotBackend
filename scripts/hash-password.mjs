#!/usr/bin/env node
// Usage:  npm run dev:hash-password -- "your password"      (or run it with no argument to be prompted)
// Prints the DEV_PASSWORD_HASH line to paste into .env. The password itself is never stored anywhere.
import { randomBytes, scryptSync } from "node:crypto";
import readline from "node:readline";
const make = (pw) => { const salt = randomBytes(16); return `scrypt$${salt.toString("hex")}$${scryptSync(pw, salt, 64).toString("hex")}`; };
const done = (pw) => {
  if (!pw || pw.length < 10) { console.error("Use a password of at least 10 characters."); process.exit(1); }
  console.log("\nAdd these to your .env (keep the quotes off, one per line):\n");
  console.log("DEV_USERNAME=developer");
  console.log(`DEV_PASSWORD_HASH=${make(pw)}`);
  console.log("\n(Optional) DEV_TOKEN_SECRET=<any long random string> and DEV_TOKEN_TTL_HOURS=8\n");
};
const arg = process.argv.slice(2).join(" ");
if (arg) done(arg);
else { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question("Developer password (min 10 chars): ", (p) => { rl.close(); done(p); }); }
