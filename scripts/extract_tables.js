const fs = require("fs");
const path = require("path");

const dir = "turbopack_chunks";
const tables = new Set();
fs.readdirSync(dir).forEach(f => {
  const content = fs.readFileSync(path.join(dir, f), "utf8");
  const re = /\.from\((?:'|")([a-zA-Z0-9_\-]+)(?:'|")\)/g;
  let m;
  while ((m = re.exec(content)) !== null) {
    tables.add(m[1]);
  }
});

console.log("Supabase / PostgreSQL tables discovered (" + tables.size + "):");
Array.from(tables).sort().forEach(t => console.log(" - " + t));
