const fs = require("fs");
const path = require("path");

const dir = "doc_cache";
const files = fs.readdirSync(dir);

function cleanHtml(html) {
  // Extract text inside <main> or article if possible
  let body = html;
  const m = html.match(/<main[^>]*>([\s\S]*?)<\/main>/i) || html.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  if (m) body = m[1];
  
  // Remove script, style, svg
  body = body.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
             .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
             .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, "");
  
  // Replace headings, paragraphs, list items
  body = body.replace(/<h[1-6][^>]*>(.*?)<\/h[1-6]>/gi, "\n\n### $1\n")
             .replace(/<p[^>]*>(.*?)<\/p>/gi, "\n$1\n")
             .replace(/<li[^>]*>(.*?)<\/li>/gi, "\n- $1")
             .replace(/<br\s*\/?>/gi, "\n")
             .replace(/<[^>]+>/g, " ")
             .replace(/&nbsp;/g, " ")
             .replace(/&quot;/g, "\"")
             .replace(/&lt;/g, "<")
             .replace(/&gt;/g, ">")
             .replace(/&amp;/g, "&");
             
  return body.split("\n").map(l => l.trim()).filter(Boolean).join("\n");
}

files.forEach(f => {
  if (!f.endsWith(".html")) return;
  const raw = fs.readFileSync(path.join(dir, f), "utf8");
  const txt = cleanHtml(raw);
  const outPath = path.join(dir, f.replace(".html", ".txt"));
  fs.writeFileSync(outPath, txt);
  console.log("Processed:", f, "->", outPath, "lines:", txt.split("\n").length);
});
