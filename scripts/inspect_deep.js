const fs = require("fs");
const path = require("path");

const dir = "turbopack_chunks";
const files = fs.readdirSync(dir);

console.log("=== CHECKING FOR BACKEND / DB CLIENTS ===");
const dbKeywords = ["supabase", "firebase", "prisma", "pocketbase", "hasura", "appwrite", "axios", "react-query", "swr", "zustand", "redux"];
for (const kw of dbKeywords) {
  let count = 0;
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    if (new RegExp(kw, "i").test(text)) count++;
  }
  console.log(`- ${kw}: found in ${count} chunks`);
}

console.log("\n=== CHECKING AGENT FIELDS & SETTINGS ===");
const agentTerms = ["system_prompt", "systemPrompt", "temperature", "max_tokens", "model", "buffer", "delay", "delay_time", "answer_delay", "pause", "operator", "is_active", "isActive", "working_hours", "stop_words"];
for (const term of agentTerms) {
  const matches = new Set();
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    const re = new RegExp(`["\']?[a-zA-Z0-9_]*${term}[a-zA-Z0-9_]*["\']?\\s*[:=]\\s*[^,\\};]{1,50}`, "gi");
    let m;
    while ((m = re.exec(text)) !== null) {
      matches.add(m[0].trim());
      if (matches.size >= 5) break;
    }
    if (matches.size >= 5) break;
  }
  console.log(`Term: ${term}:`, Array.from(matches));
}

console.log("\n=== CHECKING WHATSAPP / GREEN-API STATUSES ===");
const waTerms = ["authorized", "notAuthorized", "blocked", "sleepMode", "qrCode", "qr_code", "instanceState", "stateInstance"];
for (const term of waTerms) {
  const matches = new Set();
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    const re = new RegExp(`["\']?[a-zA-Z0-9_]*${term}[a-zA-Z0-9_]*["\']?`, "gi");
    let m;
    while ((m = re.exec(text)) !== null) {
      matches.add(m[0].trim());
      if (matches.size >= 5) break;
    }
  }
  console.log(`WA Term: ${term}:`, Array.from(matches));
}
