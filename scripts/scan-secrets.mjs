import { execSync } from "node:child_process";

const out = execSync('git log --all -p -- . ":!package-lock.json"', {
  maxBuffer: 25 * 1024 * 1024,
  encoding: "utf8",
});

const patterns = [
  { name: "groq_key", re: /gsk_[A-Za-z0-9]{20,}/g },
  { name: "openai_key", re: /sk-[A-Za-z0-9]{20,}/g },
  { name: "gemini_key", re: /AIza[0-9A-Za-z_-]{30,}/g },
  { name: "private_key", re: /BEGIN [A-Z ]*PRIVATE KEY/g },
  { name: "postgres_cred", re: /postgres(?:ql)?:\/\/[^:\s]+:[^@\s]{8,}@[^\s'"<>]+/g },
  { name: "redis_cred", re: /rediss?:\/\/[^:\s]*:[^@\s]{8,}@[^\s'"<>]+/g },
];

const PLACEHOLDER_TOKENS = [
  "CHANGE_ME",
  "local_dev",
  "secret@",
  "my_secret",
  "supersecret",
  "topsecret",
  "secret_token",
  "<password>",
  "<PASSWORD>",
  ":pw@",
  ":tok@",
];

let commit = "";
let file = "";
const findings = new Set();

for (const line of out.split(/\r?\n/)) {
  if (line.startsWith("commit ")) {
    commit = line.slice(7, 14);
  } else if (line.startsWith("+++ b/")) {
    file = line.slice(6);
  } else if (line.startsWith("+") && !line.startsWith("+++")) {
    for (const p of patterns) {
      p.re.lastIndex = 0;
      if (p.re.test(line)) {
        if (!PLACEHOLDER_TOKENS.some((tok) => line.includes(tok))) {
          findings.add(`${commit} | ${file} | ${p.name}`);
        }
      }
    }
  }
}

if (findings.size === 0) {
  console.log("[ok] Git history secret scan complete: 0 potential secrets found.");
} else {
  console.log(`[warn] Potential secret hits (${findings.size}):`);
  for (const hit of findings) console.log(`  - ${hit}`);
}
