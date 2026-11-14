import fs from "fs";
import path from "path";

import { TreeSitterParserManager } from "../../ingestion/parserManager";
import { SemanticChunker } from "../../ingestion/semanticChunker";
import type { DiscoveredFile } from "../../ingestion/fileFilter";

const extLang: Record<string, string> = {
  ".ts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".jsx": "jsx",
  ".py": "python",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".kt": "kotlin",
  ".cs": "csharp",
  ".cpp": "cpp",
  ".cc": "cpp",
  ".c": "c",
  ".php": "php",
};

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

async function runOnce(files: string[]) {
  const pm = new TreeSitterParserManager();
  const sc = new SemanticChunker(pm);

  let bytes = 0;
  let lines = 0;
  let chunks = 0;
  let filesParsed = 0;
  const byLang: Record<string, { files: number; chunks: number }> = {};

  if (typeof (global as { gc?: () => void }).gc === "function") (global as { gc?: () => void }).gc!();
  const mem0 = process.memoryUsage().heapUsed;
  const start = performance.now();

  for (const f of files) {
    const content = fs.readFileSync(f, "utf8");
    const rel = f.replace(/\\/g, "/");
    const language = extLang[path.extname(f)] as DiscoveredFile["language"];
    const lf: DiscoveredFile = {
      relativePath: rel,
      absolutePath: path.resolve(f),
      category: "source",
      language,
    };
    const c = await sc.chunkFile(lf, content);
    filesParsed++;
    chunks += c.length;
    bytes += Buffer.byteLength(content, "utf8");
    lines += content.split("\n").length;
    byLang[language] = byLang[language] || { files: 0, chunks: 0 };
    byLang[language].files++;
    byLang[language].chunks += c.length;
  }

  const dur = performance.now() - start;
  const mem1 = process.memoryUsage().heapUsed;
  pm.dispose();

  return {
    files: files.length,
    filesParsed,
    chunks,
    bytes,
    lines,
    durationMs: Math.round(dur),
    chunksPerSec: Math.round((chunks / (dur / 1000)) * 10) / 10,
    filesPerSec: Math.round((filesParsed / (dur / 1000)) * 10) / 10,
    heapDeltaMb: Math.round(((mem1 - mem0) / 1024 / 1024) * 100) / 100,
    byLanguage: byLang,
  };
}

async function main() {
  const trials = 5;
  const files = walk("src").filter((f) => extLang[path.extname(f)]);

  // warmup once (not recorded)
  await runOnce(files.slice(0, 5));

  const runs: Array<Awaited<ReturnType<typeof runOnce>>> = [];
  for (let t = 0; t < trials; t++) {
    runs.push(await runOnce(files));
  }

  const throughputs = runs.map((r) => r.chunksPerSec).sort((a, b) => a - b);
  const durations = runs.map((r) => r.durationMs).sort((a, b) => a - b);
  const r0 = runs[0];

  console.log("Parser benchmark (SemanticChunker over repository 'src')");
  console.log(`Files: ${r0.files}  Chunks: ${r0.chunks}  Bytes: ${r0.bytes}  Lines: ${r0.lines}`);
  console.log(`Trials: ${trials} (plus warm-up of 5 files, not recorded)`);
  console.log(`Duration ms (median of ${trials}): ${percentile(durations, 0.5)}`);
  console.log(`Chunks/sec (median of ${trials}): ${percentile(throughputs, 0.5)}`);
  console.log("Per trial chunks/sec:", runs.map((r) => r.chunksPerSec).join(", "));
  console.log("\nPer language (last trial):");
  for (const [lang, d] of Object.entries(r0.byLanguage).sort()) {
    console.log(`  ${lang.padEnd(14)} files=${d.files} chunks=${d.chunks}`);
  }

  const artifactDir = path.resolve(process.cwd(), "bench-results");
  fs.mkdirSync(artifactDir, { recursive: true });
  const artifact = {
    kind: "parser-throughput",
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    corpus: "src/ (TypeScript/TSX + other supported extensions present in repo)",
    files: r0.files,
    chunks: r0.chunks,
    bytes: r0.bytes,
    lines: r0.lines,
    trials,
    durationsMs: runs.map((r) => r.durationMs),
    chunksPerSec: runs.map((r) => r.chunksPerSec),
    medianDurationMs: percentile(durations, 0.5),
    medianChunksPerSec: percentile(throughputs, 0.5),
    perLanguage: r0.byLanguage,
    heapDeltaMbRange: [Math.min(...runs.map((r) => r.heapDeltaMb)), Math.max(...runs.map((r) => r.heapDeltaMb))],
  };
  const outPath = path.join(artifactDir, `parser-${Date.now()}.json`);
  fs.writeFileSync(outPath, JSON.stringify(artifact, null, 2));
  console.log(`\nArtifact written: ${outPath}`);
}

main().catch((e) => {
  console.error("Parser benchmark failed:", e);
  process.exit(1);
});