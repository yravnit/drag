import { config } from "dotenv";
config();

import fs from "fs";
import path from "path";
import { PETCLINIC_RETRIEVAL_DATASET } from "./petclinicDataset";
import { evaluateRetrieval } from "./evaluator";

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
  const repoIdArg =
    process.argv.includes("--repo-id") ? process.argv[process.argv.indexOf("--repo-id") + 1] : "e4caf344-a49d-4568-a18b-314b1d7bbcd8";
  const provider = process.argv.includes("--provider") ? process.argv[process.argv.indexOf("--provider") + 1] : "gemini";

  const [{ db }, { retrieveChunks, retrieveChunksVector, retrieveChunksLexical }, { repositories, chunks }, { eq, count }] =
    await Promise.all([
      import("@/db/db"),
      import("@/lib/retrieval/retriever"),
      import("@/db/schema"),
      import("drizzle-orm"),
    ]);

  // Independent reads: overlap them instead of paying both round trips in sequence.
  const [[repo], [cc]] = await Promise.all([
    db.select().from(repositories).where(eq(repositories.id, repoIdArg)),
    db.select({ n: count() }).from(chunks).where(eq(chunks.repositoryId, repoIdArg)),
  ]);
  if (!repo) throw new Error(`Repository not found: ${repoIdArg}`);


  const queries = PETCLINIC_RETRIEVAL_DATASET;
  let queryVectors: Map<string, number[]>;
  let embeddingMeta: Record<string, unknown>;

  if (provider === "gemini") {
    const { GeminiEmbeddingProvider } = await import("@/lib/embeddings/geminiEmbeddingProvider");
    const gemini = new GeminiEmbeddingProvider(process.env.GEMINI_API_KEY);
    const qTexts = queries.map((q) => q.query);
    const result = await gemini.generateEmbeddings({ input: qTexts, inputType: "query", dimensions: 768 });
    queryVectors = new Map(queries.map((q, i) => [q.id, result.embeddings[i]]));
    embeddingMeta = { provider: "gemini", model: result.model, dimensions: result.dimensions, requestCount: Math.ceil(qTexts.length / 25) };
    console.log(`Embedded ${qTexts.length} queries with Gemini in ${embeddingMeta.requestCount} batch requests.`);
  } else {
    queryVectors = new Map(queries.map((q) => [q.id, deterministicEmbedding(q.query, 768)]));
    embeddingMeta = { provider: "deterministic-hash", model: "none", dimensions: 768, requestCount: 0 };
  }

  const hybridResults = new Map<string, Awaited<ReturnType<typeof retrieveChunks>>>();
  const vectorResults = new Map<string, Awaited<ReturnType<typeof retrieveChunksVector>>>();
  const lexicalResults = new Map<string, Awaited<ReturnType<typeof retrieveChunksLexical>>>();
  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    const vec = queryVectors.get(q.id)!;
    // Three independent retrieval paths for the same query; overlap their round trips.
    const [hybrid, vector, lexical] = await Promise.all([
      retrieveChunks(repoIdArg, vec, 5, db, q.query),
      retrieveChunksVector(repoIdArg, vec, 5, db),
      retrieveChunksLexical(repoIdArg, q.query, 5, db),
    ]);
    hybridResults.set(q.id, hybrid);
    vectorResults.set(q.id, vector);
    lexicalResults.set(q.id, lexical);
    if (i % 10 === 0) console.log(`retrieved ${i + 1}/${queries.length}`);
  }

  const hybridMetrics = evaluateRetrieval(queries, hybridResults);
  const vectorMetrics = evaluateRetrieval(queries, vectorResults);
  const lexicalMetrics = evaluateRetrieval(queries, lexicalResults);

  console.log("\n============================================================");
  console.log(` Repo retrieval quality: ${repo.url}`);
  console.log(` Provider: ${provider}  Queries: ${hybridMetrics.totalQueries}  Chunks: ${cc.n}`);
  console.log("============================================================");
  console.log(" Hybrid:");
  console.log(`   Hit@1: ${hybridMetrics.hitAt1Count}/${hybridMetrics.totalQueries} = ${(hybridMetrics.hitAt1 * 100).toFixed(1)}%`);
  console.log(`   Hit@3: ${hybridMetrics.hitAt3Count}/${hybridMetrics.totalQueries} = ${(hybridMetrics.hitAt3 * 100).toFixed(1)}%`);
  console.log(`   Hit@5: ${hybridMetrics.hitAt5Count}/${hybridMetrics.totalQueries} = ${(hybridMetrics.hitAt5 * 100).toFixed(1)}%`);
  console.log(`   MRR:   ${hybridMetrics.mrr.toFixed(4)}`);
  console.log(" Vector-only:");
  console.log(`   Hit@1: ${vectorMetrics.hitAt1Count}/${vectorMetrics.totalQueries} = ${(vectorMetrics.hitAt1 * 100).toFixed(1)}%`);
  console.log(`   Hit@3: ${vectorMetrics.hitAt3Count}/${vectorMetrics.totalQueries} = ${(vectorMetrics.hitAt3 * 100).toFixed(1)}%`);
  console.log(`   Hit@5: ${vectorMetrics.hitAt5Count}/${vectorMetrics.totalQueries} = ${(vectorMetrics.hitAt5 * 100).toFixed(1)}%`);
  console.log(`   MRR:   ${vectorMetrics.mrr.toFixed(4)}`);
  console.log(" Lexical-only (top-5 SQL tiers):");
  console.log(`   Hit@1: ${lexicalMetrics.hitAt1Count}/${lexicalMetrics.totalQueries} = ${(lexicalMetrics.hitAt1 * 100).toFixed(1)}%`);
  console.log(`   Hit@3: ${lexicalMetrics.hitAt3Count}/${lexicalMetrics.totalQueries} = ${(lexicalMetrics.hitAt3 * 100).toFixed(1)}%`);
  console.log(`   Hit@5: ${lexicalMetrics.hitAt5Count}/${lexicalMetrics.totalQueries} = ${(lexicalMetrics.hitAt5 * 100).toFixed(1)}%`);
  console.log(`   MRR:   ${lexicalMetrics.mrr.toFixed(4)}`);

  console.log("\nHybrid category breakdown:");
  for (const c of hybridMetrics.categoryMetrics) {
    console.log(` ${c.category.padEnd(22)} n=${c.totalQueries} H@1=${(c.hitAt1*100).toFixed(1)}% H@3=${(c.hitAt3*100).toFixed(1)}% H@5=${(c.hitAt5*100).toFixed(1)}% MRR=${c.mrr.toFixed(4)}`);
  }

  // Failed queries
  console.log("\nMissed queries (Hit@5 false):");
  for (const r of hybridMetrics.results.filter((r) => !r.hitAt5)) {
    console.log(` - ${r.queryId}: ${r.query}`);
    console.log(`   retrieved: ${r.retrieved.map((x) => x.filePath.split("/").pop()).join(", ")}`);
  }

  const artifactDir = path.resolve(process.cwd(), "bench-results");
  fs.mkdirSync(artifactDir, { recursive: true });
  const artifact = {
    kind: "repo-retrieval-quality",
    generatedAt: new Date().toISOString(),
    repository: { id: repoIdArg, url: repo.url, embeddingProvider: repo.embeddingProvider, chunkCount: cc.n },
    provider: embeddingMeta.provider,
    embeddingModel: embeddingMeta.model,
    embeddingDimensions: embeddingMeta.dimensions,
    embeddingBatchRequests: embeddingMeta.requestCount,
    queryCount: hybridMetrics.totalQueries,
    strategies: {
      hybrid: { hitAt1: hybridMetrics.hitAt1, hitAt3: hybridMetrics.hitAt3, hitAt5: hybridMetrics.hitAt5, mrr: hybridMetrics.mrr, hitAt1Count: hybridMetrics.hitAt1Count, hitAt3Count: hybridMetrics.hitAt3Count, hitAt5Count: hybridMetrics.hitAt5Count },
      vector: { hitAt1: vectorMetrics.hitAt1, hitAt3: vectorMetrics.hitAt3, hitAt5: vectorMetrics.hitAt5, mrr: vectorMetrics.mrr, hitAt1Count: vectorMetrics.hitAt1Count, hitAt3Count: vectorMetrics.hitAt3Count, hitAt5Count: vectorMetrics.hitAt5Count },
      lexical: { hitAt1: lexicalMetrics.hitAt1, hitAt3: lexicalMetrics.hitAt3, hitAt5: lexicalMetrics.hitAt5, mrr: lexicalMetrics.mrr, hitAt1Count: lexicalMetrics.hitAt1Count, hitAt3Count: lexicalMetrics.hitAt3Count, hitAt5Count: lexicalMetrics.hitAt5Count },
    },
    hybridCategoryMetrics: hybridMetrics.categoryMetrics,
    vectorCategoryMetrics: vectorMetrics.categoryMetrics,
    lexicalCategoryMetrics: lexicalMetrics.categoryMetrics,
    queries: hybridMetrics.results,
    limitations: "File-level binary relevance on Petclinic repository; expected files are manually verified source files. Measures production embedding + retrieval path; does not measure LLM answer correctness.",
  };
  const out = path.join(artifactDir, `repo-retrieval-${provider}-${Date.now()}.json`);
  fs.writeFileSync(out, JSON.stringify(artifact, null, 2));
  console.log(`\nArtifact: ${out}`);
}

main().catch((e) => { console.error("Repo retrieval eval failed:", e); process.exit(1); });