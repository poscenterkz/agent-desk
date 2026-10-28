const fs = require("fs");
const path = require("path");
const dir = "turbopack_chunks";
const terms = ["буфер", "задержк", "разбиен", "Green API", "WABA", "Wazzup", "таймаут", "оператор", "вмешательств"];
terms.forEach(term => {
  console.log(`\n=== Term: ${term} ===`);
  const found = new Set();
  fs.readdirSync(dir).forEach(f => {
    const content = fs.readFileSync(path.join(dir, f), "utf8");
    const re = new RegExp(`["\'][^"\']{0,60}${term}[^"\']{0,60}["\']`, "gi");
    let m;
    while ((m = re.exec(content)) !== null) {
      found.add(m[0]);
      if (found.size >= 8) break;
    }
  });
  console.log(Array.from(found));
});
