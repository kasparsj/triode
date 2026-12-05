import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..", "..");

const collectFiles = async (dir, predicate) => {
  const files = [];
  const queue = [dir];

  while (queue.length > 0) {
    const current = queue.shift();
    const entries = await fs.readdir(current, { withFileTypes: true });

    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const absolutePath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(absolutePath);
        continue;
      }
      if (entry.isFile() && predicate(absolutePath, entry.name)) {
        files.push(absolutePath);
      }
    }
  }

  return files.sort((left, right) => left.localeCompare(right));
};

const parseAsScript = (code, filename) => {
  new vm.Script(code, { filename });
};

const validateExampleSources = async () => {
  const exampleDir = path.join(rootDir, "examples");
  const files = await collectFiles(exampleDir, (absolutePath, name) => {
    return name.endsWith(".js") && !absolutePath.endsWith("README.md");
  });

  assert.ok(
    files.length > 0,
    "Expected at least one source example in /examples",
  );

  for (let index = 0; index < files.length; index += 1) {
    const absolutePath = files[index];
    const code = await fs.readFile(absolutePath, "utf8");
    const relativePath = path.relative(rootDir, absolutePath);
    parseAsScript(code, relativePath);
  }

  return files.map((absolutePath) => path.relative(rootDir, absolutePath));
};

const examples = await validateExampleSources();
console.log(`examples integrity smoke passed (${examples.length} source examples)`);
