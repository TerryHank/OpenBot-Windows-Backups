import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Effect } from "effect";
import { app, safeStorage } from "electron";
import { CustomProviderStore } from "../src/main/custom-provider-store";

const report = resolve(process.argv[2]);
mkdirSync(dirname(report), { recursive: true });
const root = mkdtempSync(join(dirname(report), "storage-"));
app.setPath("userData", root);
async function check() {
  await app.whenReady();
  assert.ok(safeStorage.isEncryptionAvailable());
  const key = "sk-fixture-original/Token:with+punctuation";
  const path = join(root, "custom-providers.json");
  const options = {
    path,
    cipher: {
      encrypt: (value) => safeStorage.encryptString(value),
      decrypt: (bytes) => safeStorage.decryptString(bytes),
      canPersist: () => true,
    },
  };
  const source = new CustomProviderStore(options);
  await Effect.runPromise(
    source.save({
      id: "fixture",
      name: "Test",
      baseUrl: "http://127.0.0.1:9/v1",
      apiKey: key,
      models: [{ id: "model", name: "Model" }],
      headers: [],
    }),
  );
  const loaded = new CustomProviderStore(options);
  await Effect.runPromise(loaded.load());
  assert.equal(loaded.configs()[0].apiKey, key);
  assert.ok(!readFileSync(path, "utf8").includes(key));
  writeFileSync(
    report,
    JSON.stringify({ roundTrip: true, plaintextStored: false, readValueMatchesOriginal: true }, null, 2),
  );
}
check().then(
  () => app.exit(0),
  (error) => {
    console.error(error.name);
    app.exit(1);
  },
);
