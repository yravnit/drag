import { TreeSitterParserManager, type SupportedLanguage } from "../../ingestion/parserManager";

const langs: SupportedLanguage[] = [
  "typescript","tsx","javascript","jsx","python","go","rust","java","kotlin","csharp","cpp","c","php",
];

async function main() {
  const pm = new TreeSitterParserManager();
  for (const l of langs) {
    try {
      await pm.getLanguage(l);
      console.log(`${l}: OK`);
    } catch (e) {
      console.log(`${l}: FAIL - ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  pm.dispose();
}
main().catch((e) => { console.error(e); process.exit(1); });