import { config } from "dotenv";
config();

import fs from "fs";
import path from "path";

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

function stats(latencies: number[], errors: number, durationMs: number, requests: number) {
  const sorted = [...latencies].sort((a, b) => a - b);
  return {
    requests,
    errors,
    errorRate: requests ? errors / requests : 0,
    durationMs: Math.round(durationMs),
    p50Ms: Math.round(percentile(sorted, 0.5) * 100) / 100,
    p95Ms: Math.round(percentile(sorted, 0.95) * 100) / 100,
    p99Ms: Math.round(percentile(sorted, 0.99) * 100) / 100,
    avgMs: latencies.length ? Math.round((latencies.reduce((a, b) => a + b, 0) / latencies.length) * 100) / 100 : 0,
    minMs: sorted.length ? Math.round(sorted[0] * 100) / 100 : 0,
    maxMs: sorted.length ? Math.round(sorted[sorted.length - 1] * 100) / 100 : 0,
    throughputReqPerSec: durationMs > 0 ? Math.round((requests / (durationMs / 1000)) * 10) / 10 : 0,
  };
}

function deterministicEmbedding(text: string, dims = 768): number[] {
  const vec = Array.from({ length: dims }, () => 0);
  const normalized = text.toLowerCase().replace(/[^a-z0-9_]/g, " ");
  const tokens = normalized.split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    let h = 0x811c9dc5;
    for (let c = 0; c < token.length; c++) {
      h ^= token.charCodeAt(c);
      h = Math.imul(h, 0x01000193);
    }
    const idx = Math.abs(h) % dims;
    const sign = (h & 1) === 0 ? 1 : -1;
    vec[idx] += sign * (1 + 1 / (token.length + 1));
    if (i < tokens.length - 1) {
      const bigram = token + "_" + tokens[i + 1];
      let bh = 0x811c9dc5;
      for (let bc = 0; bc < bigram.length; bc++) {
        bh ^= bigram.charCodeAt(bc);
        bh = Math.imul(bh, 0x01000193);
      }
      vec[Math.abs(bh) % dims] += 1.5;
    }
  }
  let norm = 0;
  for (let d = 0; d < dims; d++) norm += vec[d] * vec[d];
  norm = Math.sqrt(norm);
  if (norm > 0) for (let d = 0; d < dims; d++) vec[d] /= norm;
  return vec;
}

async function main() {
  const repoIdArg = process.argv.includes("--repo-id")
    ? process.argv[process.argv.indexOf("--repo-id") + 1]
    : undefined;

  const { db } = await import("@/db/db");
  const { retrieveChunks } = await import("@/lib/retrieval/retriever");
  const { repositories, chunks } = await import("@/db/schema");
  const { eq, count } = await import("drizzle-orm");

  // pick repo
  let repoId = repoIdArg;
  let repoInfo: { id: string; url: string | null; embeddingProvider: string | null } | undefined;
  if (!repoId) {
    const ready = await db
      .select()
      .from(repositories)
      .where(eq(repositories.embeddingStatus, "ready"));
    const chosen = ready.find((r) => Boolean(r.embeddingProvider)) ?? ready[0];
    if (!chosen) throw new Error("No ready repository found");
    repoId = chosen.id;
    repoInfo = {
      id: chosen.id,
      url: chosen.url,
      embeddingProvider: chosen.embeddingProvider,
    };
  } else {
    const [r] = await db.select().from(repositories).where(eq(repositories.id, repoId));
    repoInfo = r
      ? { id: r.id, url: r.url, embeddingProvider: r.embeddingProvider }
      : undefined;
  }

  const [cc] = await db.select({ n: count() }).from(chunks).where(eq(chunks.repositoryId, repoId));
  const chunkCount = cc?.n ?? 0;

  const queries = [
    "repository access verification",
    "claim sync batch lease",
    "rate limiter consume counter",
    "parser manager tree-sitter",
    "semantic chunker",
    "embedding provider router",
    "conversation answer",
    "retrieve chunks hybrid",
  ];
  const vectors = new Map(queries.map((q) => [q, deterministicEmbedding(q, 768)]));

  const concurrencyLevels = [1, 5, 10, 20];
  const requestsPerLevel = 60;
  const warmupRequests = 20;
  const results: Array<ReturnType<typeof stats> & { concurrency: number; warmupRequests: number }> = [];

  console.log(`Repository: ${repoId} (${repoInfo?.url ?? "n/a"})`);
  console.log(`embeddingProvider=${repoInfo?.embeddingProvider} chunks=${chunkCount}`);
  console.log(`PostgreSQL version info available via separate probe; see STATS.md.`);

  // cold call
  const coldStart = performance.now();
  await retrieveChunks(repoId, vectors.get(queries[0])!, 5, db, queries[0]);
  const coldMs = performance.now() - coldStart;
  console.log(`Cold single call: ${coldMs.toFixed(2)} ms`);

  // warmup
  for (let i = 0; i < warmupRequests; i++) {
    const q = queries[i % queries.length];
    await retrieveChunks(repoId, vectors.get(q)!, 5, db, q);
  }

  for (const c of concurrencyLevels) {
    const latencies: number[] = [];
    let errors = 0;
    const totalStart = performance.now();
    const totalRequests = requestsPerLevel;
    const waves = Math.ceil(totalRequests / c);
    let completed = 0;
    for (let w = 0; w < waves; w++) {
      const batchSize = Math.min(c, totalRequests - completed);
      const batch = Array.from({ length: batchSize }, async (_, i) => {
        const idx = completed + i;
        const q = queries[idx % queries.length];
        const t0 = performance.now();
        try {
          await retrieveChunks(repoId, vectors.get(q)!, 5, db, q);
          latencies.push(performance.now() - t0);
        } catch {
          errors++;
        }
      });
      completed += batchSize;
      await Promise.all(batch);
    }
    const dur = performance.now() - totalStart;
    const s = stats(latencies, errors, dur, totalRequests);
    const entry = { ...s, concurrency: c, warmupRequests };
    results.push(entry);
  }

  console.log("\nConc | Reqs | Errs | P50    | P95    | P99    | Avg    | Throughput");
  for (const r of results) {
    console.log(
      `${String(r.concurrency).padStart(4)} | ${String(r.requests).padStart(4)} | ${String(r.errors).padStart(4)} | ${r.p50Ms.toFixed(2).padStart(6)} | ${r.p95Ms.toFixed(2).padStart(6)} | ${r.p99Ms.toFixed(2).padStart(6)} | ${r.avgMs.toFixed(2).padStart(6)} | ${r.throughputReqPerSec.toFixed(1).padStart(10)}`,
    );
  }

  const artifactDir = path.resolve(process.cwd(), "bench-results");
  fs.mkdirSync(artifactDir, { recursive: true });
  const artifact = {
    kind: "db-backed-retrieval-latency",
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    coldSingleCallMs: Math.round(coldMs * 100) / 100,
    repository: { id: repoId, url: repoInfo?.url, embeddingProvider: repoInfo?.embeddingProvider, chunkCount },
    queries,
    warmupRequests,
    requestsPerLevel,
    concurrencyLevels,
    results,
    notes: "Vectors are deterministic hash embeddings; DB provider filter and HNSW index exercised. Measures application-level retrieval incl. SQL + fusion, not embedding computation or LLM.",
  };
  const outPath = path.join(artifactDir, `db-retrieval-${Date.now()}.json`);
  fs.writeFileSync(outPath, JSON.stringify(artifact, null, 2));
  console.log(`\nArtifact written: ${outPath}`);
}

main().catch((e) => {
  console.error("DB retrieval benchmark failed:", e);
  process.exit(1);
});