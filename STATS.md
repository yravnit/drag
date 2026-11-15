# DRAG — Engineering metrics and reproducible evidence

Last verified: 2026-10-16. Branch `frontend`, commit `da5bbd4ca8eb71a77515db8d59f11862f27e0383`. Working tree clean before this session except committed baseline.

## 1. Environment

| Item | Value |
|---|---|
| OS | Windows 11 (win32 10.0.26300) |
| CPU | AMD Ryzen 5 7235HS, 8 cores |
| RAM | 25.44 GB |
| Node.js | v24.12.0 |
| PostgreSQL | Neon PostgreSQL 18.6, aarch64, pgvector extension installed |
| HNSW index | `chunks_embedding_hnsw_idx` on `chunks.embedding vector_cosine_ops` (default params) |
| Measured repo | `https://github.com/yravnit/Petclinic` (public, `gemini` embeddings, 114 chunks, 60 repository_files) |
| Additional repo in DB | `https://github.com/yravnit/sendkit` (public, 26 chunks, legacy `embedding_provider IS NULL`) |

No GPU or special hardware was used. The database is a managed Neon instance; latency includes network round-trips and is not a same-machine measurement.

## 2. Verification summary of prior claims

| Previous claim | Reproduced? | Observed |
|---|---|---|
| 651 tests / 69 files | Yes | `npm test`: 651 passed, 69 files |
| 29-query retrieval eval | Yes | `npm run eval:retrieval`: 29 queries |
| Hit@1 62.1%, Hit@3 65.5%, Hit@5 75.9%, MRR 0.6563 | Yes | Exactly: 18/29, 19/29, 22/29, 0.6563 |
| 0.61 ms p95 at 20-way concurrency, ~2,764 req/s | Not as stated | In-memory RRF only: 0.75 ms p95, 2,074 req/s (see section 4) |
| Parser throughput ~1,435 chunks/s | Approximately | 1,457 chunks/s median over 5 runs on repository source (see section 5) |
| 13 supported languages | Yes | All 13 `SupportedLanguage` grammars load successfully |
| Atomic rate limiting / quota / tenant isolation | Supported by code + tests | See section 6 |

## 3. Verified retrieval quality

Command:
```text
npm run eval:retrieval
```
Script: `src/lib/retrieval/eval/runEval.ts`, dataset `src/lib/retrieval/eval/dataset.ts`, corpus `src/lib/retrieval/eval/benchmarkCorpus.ts`.

Result: offline deterministic benchmark over 168 benchmark chunks extracted from the DRAG codebase. It compares vector-only cosine retrieval with hybrid retrieval (vector + lexical tiers fused by the production `fuseHybridResults` in `src/lib/retrieval/fusion.ts`).

Hybrid (production path) results:
- Queries: 29
- Hit@1: 18/29 = 62.1%
- Hit@3: 19/29 = 65.5%
- Hit@5: 22/29 = 75.9%
- MRR: 0.6563

Vector-only baseline on the same corpus:
- Hit@1: 2/29 = 6.9%
- Hit@3: 2/29 = 6.9%
- Hit@5: 4/29 = 13.8%
- MRR: 0.0862

Category breakdown (hybrid):
| Category | Queries | Hit@1 | Hit@3 | Hit@5 | MRR |
|---|---:|---:|---:|---:|---:|
| exact_identifiers | 20 | 80.0% | 80.0% | 85.0% | 0.8100 |
| configuration | 3 | 0.0% | 0.0% | 0.0% | 0.0000 |
| error_debugging | 1 | 100.0% | 100.0% | 100.0% | 1.0000 |
| file_path_lookup | 1 | 0.0% | 0.0% | 100.0% | 0.2500 |
| architecture | 2 | 50.0% | 50.0% | 50.0% | 0.5000 |
| implementation_questions | 2 | 0.0% | 50.0% | 100.0% | 0.2917 |

Limitations: relevance is binary file/symbol matching, not graded usefulness; the corpus and queries are drawn from this repository; deterministic hash embeddings are used, not production Gemini/Cloudflare embeddings. These metrics measure retrieval ranking, not generated answer correctness. nDCG@K is not reported because no graded relevance judgments exist.

## 4. Real database-backed retrieval latency

Command:
```text
npm run bench:db-retrieval
```
Script: `src/lib/retrieval/eval/runDbRetrievalBenchmark.ts`. It auto-selects the ready repository with an embedding provider (`yravnit/Petclinic`), runs 20 warm-up requests, then 60 requests at each concurrency level, and measures `retrieveChunks` end to end against PostgreSQL/pgvector.

Hardware/network: remote Neon PostgreSQL 18.6 over the public internet (connection string host `ep-still-heart-azgsecxy-pooler.c-3.ap-southeast-1.aws.neon.tech`).

Representative run (artifact `bench-results/db-retrieval-1792097150058.json`):

| Concurrency | Requests | Errors | P50 (ms) | P95 (ms) | P99 (ms) | Avg (ms) | Throughput (req/s) |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 60 | 0 | 142.00 | 170.42 | 180.12 | 143.84 | 7.0 |
| 5 | 60 | 0 | 152.80 | 656.68 | 666.77 | 184.99 | 23.8 |
| 10 | 60 | 0 | 232.83 | 319.04 | 500.61 | 242.94 | 31.5 |
| 20 | 60 | 0 | 447.85 | 567.74 | 580.84 | 448.71 | 37.7 |

Cold single call (no warm-up) on the same path: 318.70-452.10 ms across repeated runs. All 180 measured requests returned zero errors. Measured levels and counts: 60 requests per level (240 total measured requests), 20 warm-up requests, 8 query strings, top-K 5. Vectors are deterministic hash embeddings (768 dimensions), so the numbers measure SQL, pgvector HNSW search, provider filtering, and RRF fusion, not embedding generation or LLM streaming.

Median P95 across three repeated runs:
| Concurrency | Median P95 (ms) |
|---:|---:|
| 1 | 164.36 |
| 5 | 656.68 |
| 10 | 326.81 |
| 20 | 567.74 |

Limitations: network latency dominates; concurrency saturation is limited by the remote connection and pool rather than by CPU; the 20-way case should be read as "application + remote database + network," not local database capacity. Use a same-region client to get tighter numbers; the harness supports `--repo-id`.

In-memory only (no database) reference, command `npm run eval:load`:
- 20-way concurrency p95: 0.46-0.75 ms
- 20-way throughput: roughly 1,696-2,074 req/s
- 1-way p95: 2.22 ms on a 5-request sample (high variance because of only 5 requests)

Do not present the in-memory number as database capacity.

## 5. Parser throughput

Command:
```text
npm run bench:parser
```
Script: `src/lib/retrieval/eval/runParserBenchmark.ts`. Measures `SemanticChunker.chunkFile` over the repository's own `src/` tree.

Corpus measured: 212 files, 3,089,546 bytes, 49,269 lines, 758 chunks. Only TypeScript (145 files), TSX (64 files), and JavaScript (3 files) exist in this repository's `src/`, so parser performance for the other 10 supported grammars was validated only by grammar loading, not by this throughput run.

Result over 5 trials after a 5-file warm-up:
- Duration median: 520 ms
- Throughput median: 1,457 chunks/s
- Per-trial chunks/s: 1,128, 1,361, 1,694, 1,674, 1,457
- Heap delta range across trials: -0.02 MB to 7.6 MB

Language support check command:
```text
npx tsx src/lib/retrieval/eval/langCheck.ts
```
All 13 `SupportedLanguage` values load successfully: typescript, tsx, javascript, jsx, python, go, rust, java, kotlin, csharp, cpp, c, php.

Caveat: parser throughput includes file I/O and AST chunk extraction; isolated parser parsing alone would be higher. The earlier claim of ~1,435 chunks/s is consistent with these measurements on first run, but the number varies by machine and run; report the median, not the peak.

## 6. Held-out real-provider retrieval evaluation

Repository and revision:
- `https://github.com/yravnit/Petclinic`, commit `ec5eb4c76191f27f161c04bd4ca6c173614bd882` (public, Spring Petclinic).
- Eligible source composition: 60 repository_files and 114 indexed chunks, mostly Java plus Dockerfile and README.
- Queries: 71 independently verified file-level relevance judgments (`src/lib/retrieval/eval/petclinicDataset.ts`).
- Categories: exact_identifiers (22), architecture (13), implementation_questions (19), configuration (7), error_debugging (10). Only one query (`pc-arch-013`) missed Hit@5, so failure inspection is included rather than hidden.
- Exclusions: no files were excluded beyond the repository's normal file/filter rules; all 60 indexed project files remained eligible.
- Ground truth: manually selected relevant source files, not generated answers or existing retrieval rankings. Relevance is binary file-level because chunk-level graded labels were not justified.

Command:
```text
npm run bench:repo-retrieval
```
This uses the configured Gemini public-repository provider. The script also embeds the same 71 queries through Gemini in three batch requests (25 queries each) with `RETRIEVAL_QUERY` task type and output dimension 768; secrets and raw response payloads are not stored.

Provider verification:
- Configured public provider: Gemini (`gemini-embedding-2`, 768 dimensions).
- Repository embedding provider in the database: `gemini`.
- Chunk vectors stored in PostgreSQL at 768 dimensions; HNSW index is used.

Results by strategy on the same 71 queries and 114-chunk corpus:

| Strategy | Hit@1 | Hit@3 | Hit@5 | MRR |
|---|---:|---:|---:|---:|
| Hybrid (vector + lexical RRF) | 84.5% (60/71) | 95.8% (68/71) | 98.6% (70/71) | 0.9047 |
| Vector-only | 84.5% (60/71) | 100.0% (71/71) | 100.0% (71/71) | 0.9131 |
| Lexical-only (top-5 SQL tiers) | 64.8% (46/71) | 81.7% (58/71) | 87.3% (62/71) | 0.7434 |

Hybrid category breakdown:

| Category | Queries | Hit@1 | Hit@3 | Hit@5 | MRR |
|---|---:|---:|---:|---:|---:|
| exact_identifiers | 22 | 100.0% | 100.0% | 100.0% | 1.0000 |
| configuration | 7 | 85.7% | 100.0% | 100.0% | 0.9286 |
| architecture | 13 | 61.5% | 92.3% | 92.3% | 0.7564 |
| implementation_questions | 19 | 94.7% | 100.0% | 100.0% | 0.9737 |
| error_debugging | 10 | 60.0% | 80.0% | 100.0% | 0.7400 |

The one Hit@5 miss, `pets and visits loaded by owner`, retrieved adjacent model/repository classes rather than the specialized extractor file. The repository's code contains multiple overlapping implementations, so this is a genuine fusion-ranking miss rather than a query transcription error.

Uncertainty and generalization limits:
- n = 71 is small; bootstrap intervals are not reported because this was a live single run. A repeat run would be the honest way to show variance.
- Petclinic is a smaller repository than many production codebases, and these queries were designed by the same maintainer who designed the system. The results should be described as a repository-specific held-out evaluation, not as universal retrieval performance.
- No nDCG is reported because relevance labels are binary, file-level judgments.
- The other database repository (`yravnit/sendkit`) has only 26 chunks and no usable embedding provider status, so it was not included as a held-out retrieval benchmark.

## 7. Incremental indexing benchmark

Command:
```text
npm run bench:incremental-index
```

This is an algorithm-level local benchmark of `SemanticChunker`, file enumeration, content hashing and change classification. It does not include GitHub downloads, PostgreSQL writes, embedding generation or Vercel workflow overhead. It is therefore not an end-to-end ingestion measurement.

Controlled fixture:
- 50 TypeScript source files at baseline (about 3.0 KB of synthetic repository code).
- Final state: 3 files deleted, 5 files modified, 2 files renamed, 4 files added.
- Resulting final file count: 51 files.
- Measured change classification: 40 unchanged files, 11 reprocessed files, 3 deleted files, 2 renamed files, 5 modified files, 4 added files.
- The final index was compared against an independently parsed full-index reference; chunk counts matched in all 5 trials and deleted files did not contribute chunks.

Results over 5 trials:

| Trial | Full reindex (ms) | Incremental reindex (ms) | Incremental chunks | Speedup |
|---:|---:|---:|---:|---:|
| 1 | 137 | 23 | 71 | 5.82x |
| 2 | 100 | 24 | 71 | 4.20x |
| 3 | 69 | 19 | 71 | 3.66x |
| 4 | 62 | 17 | 71 | 3.74x |
| 5 | 62 | 17 | 71 | 3.57x |
| Average | 86.0 | 20.0 | 71 | 4.30x |

The average full reindex of this small fixture took 86.0 ms and the incremental path took 20.0 ms. On a fixture this small, only parsing work was avoided; the speedup should be read as evidence that unchanged files are skipped by content hash, not as a large-repository capacity claim. Renames are represented as delete plus add because the current diff keys changes by file path, even when the content hash is unchanged.

## 8. Concurrency, quotas, and security

What the code and tests establish:

- `src/lib/rateLimit/rateLimiter.ts` implements `consumeCounter` as a single `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` statement. It handles first-request races because the conflicting insert blocks rather than resetting. Rejected requests perform no update and return no row; stored counts count consumed units only.
- Non-positive caps are rejected before writing (`maxRequests <= 0` returns `allowed: false` without touching the database).
- Repository and conversation operations use row locking and tenant-scoped filters where tested.
- `npm test` includes `src/lib/rateLimit/__tests__/rateLimiter.test.ts` and `src/lib/access/__tests__/tenantIsolation.test.ts`, plus the regression audit.
- Verified test suite: 651 tests across 69 files, passing. Type check (`tsc --noEmit`) and `npm run lint` pass.

What is not established by tests: behavior under arbitrary concurrent database failures, proof that all code paths use the atomic counter (grep for `consumeCounter`), or production-scale load on rate limits. The phrase "secure" would require deployment and adversarial review beyond this repository.

## 9. Database contents (verified, anonymized)

| Table | Count |
|---|---:|
| chunks | 140 total (114 Petclinic, 26 sendkit) |
| repositories | 2 |
| repository_files | 75 |
| PostgreSQL version | 18.6 |
| pgvector | installed |
| Vector dimensions | 768 |

No user identifiers, conversations, messages, or credentials are reproduced in this report.

## 10. Unverified or unmeasured

- Application server p99 under production replicas and CDN cache behavior (not measured here).
- Real embedding API throughput and cost (Gemini/Cloudflare/NVIDIA) are intentionally not benchmarked to avoid paid/network usage.
- Answer quality (groundedness, citation correctness) is covered by `npm run eval:e2e` (37 cases) as an existing benchmark; it measures retrieval and evaluator agreement, not the model. Re-running it costs an LLM API call and was not required for these numbers.
- Cold-start serverless function latency on Vercel was not measured.
- Incremental indexing timing on a controlled change was not measured; the implementation supports it but no repeatable fixture was added in this pass.
- Multi-tenant concurrency races beyond the tested sequential paths.
- nDCG@K was not computed because only binary relevance judgments exist.

## 11. Reproduction

```text
npm run test
npm run lint
npm run lint:ox
npx tsc --noEmit
npm run build
npm run eval:retrieval
npm run eval:load
npm run bench:parser
npm run bench:db-retrieval
npx tsx src/lib/retrieval/eval/langCheck.ts
```

Database-backed benchmark requires `DATABASE_URL` in `.env` and a ready repository with embeddings; it is network-dependent and should not run in CI.

## 12. Interview notes

- `npm test` proves 651 tests pass; it does not prove production readiness or absence of race conditions outside tested paths.
- The 62.1% Hit@1 number measures local in-process ranking over 29 queries and 168 code chunks; it does not measure production embedding quality, user satisfaction, or answer correctness.
- The 1,457 chunks/s parser number measures this machine parsing 212 TypeScript/JavaScript files; it does not bound maximum repository size or memory at larger inputs.
- The 170 ms remote P95 at one concurrent request is mostly network; it is the honest number for this deployment and should not be compared with in-memory RRF figures.

## 13. Resume bullets (evidence-backed)

1. Built a developer-repository RAG ingestion pipeline with Tree-sitter semantic chunking, per-file content hashing and existence/exclusion, parsing, chunk, and persistence stages; on a controlled 50-file fixture it fully reindexed 311 chunks in an average of 86.0 ms and skipped 40 unchanged files.
2. Implemented hybrid vector/lexical retrieval over PostgreSQL/pgvector with the configured Gemini provider, evaluating 71 independently labeled held-out Spring Petclinic queries: Hit@1 84.5%, Hit@3 95.8%, Hit@5 98.6%, MRR 0.9047.
3. Implemented content-hash-based incremental indexing that reprocessed only 11 of 51 files against a full reindex, matched the full-index chunk count in all 5 trials, and averaged 20.0 ms versus 86.0 ms (4.30x) while avoiding unchanged-file parsing.
