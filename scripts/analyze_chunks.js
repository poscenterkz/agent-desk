const fs = require("fs");
const path = require("path");

const dir = "turbopack_chunks";
const files = fs.readdirSync(dir);

function search(regex, label, limit = 25) {
  console.log(`\n=================== ${label} ===================`);
  const found = new Set();
  for (const f of files) {
    const content = fs.readFileSync(path.join(dir, f), "utf8");
    let match;
    while ((match = regex.exec(content)) !== null) {
      found.add(match[0].trim());
      if (found.size >= limit) break;
    }
    if (found.size >= limit) break;
  }
  for (const item of found) {
    console.log(" -", item);
  }
}

search(/gpt-[0-9a-zA-Z\.\-]+|claude-[0-9a-zA-Z\.\-]+/g, "AI Models");
search(/(?:temperature|delay|buffer|timeout|max_tokens|maxTokens)[":\s]+[0-9a-zA-Z\.\-_]+/gi, "Parameters");
search(/\/api\/[a-zA-Z0-9_\-\/]+/g, "API Endpoints in chunks");
search(/(?:GreenApi|Waba|Wazzup|WhatsApp|Telegram|Instagram)[a-zA-Z0-9_\-]*/gi, "Integrations & Services");
