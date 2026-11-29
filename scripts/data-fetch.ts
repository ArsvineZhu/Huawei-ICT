import { createHash } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import corpus from "../data/corpus.json";
import type { Corpus } from "../src/contracts";

const root = resolve(import.meta.dir, "..");
const pdfDirectory = resolve(root, "data/pdfs");
const verifyOnly = process.argv.includes("--verify");
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const provided = (corpus as Corpus).documents.filter((document) => document.localPath && document.sha256);

const results = await Promise.allSettled(provided.map(async ({ id, url, localPath, sha256 }) => {
  const path = resolve(root, localPath!);
  if (!path.startsWith(pdfDirectory + sep)) throw new Error(`${id}: PDF path outside data/pdfs`);
  const local = Bun.file(path);
  if (await local.exists() && digest(await local.bytes()) === sha256) return `${id} verified`;
  if (verifyOnly) throw new Error(`${id}: file missing or SHA-256 differs`);
  const response = await fetch(url, { signal: AbortSignal.timeout(75_000) });
  if (!response.ok) throw new Error(`${id}: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (digest(bytes) !== sha256) throw new Error(`${id}: downloaded content does not match the corpus SHA-256`);
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${crypto.randomUUID()}.download`;
  try {
    await writeFile(temporary, bytes);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
  return `${id} retrieved and verified`;
}));

for (const result of results) {
  if (result.status === "fulfilled") console.log(result.value);
  else {
    console.error(result.reason instanceof Error ? result.reason.message : result.reason);
    process.exitCode = 1;
  }
}
