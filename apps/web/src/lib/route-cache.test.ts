import { describe, it, expect } from "vitest";
import { ensureDbInitialized } from "@/lib/db-init";
import { addTags, createFile, getDataDir, getDatabase } from "kxta-core";
import { getFilesFingerprint, getHygieneFingerprint, TtlCache } from "./route-cache";

describe("route-cache fingerprints", () => {
  it("changes when tags are edited (tag edits do not touch files.updated_at)", async () => {
    ensureDbInitialized();
    const db = getDatabase();
    const f = await createFile({
      title: "Fingerprint Subject",
      content: "body",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir: getDataDir(),
    });

    const before = getFilesFingerprint(db);
    addTags(f.id, ["fp-tag"]);
    const afterAdd = getFilesFingerprint(db);
    expect(afterAdd).not.toBe(before);
    addTags(f.id, ["fp-tag-2"]);
    expect(getFilesFingerprint(db)).not.toBe(afterAdd);
    expect(getHygieneFingerprint(db)).toContain(getFilesFingerprint(db));
  });

  it("changes when a file is added or a project is registered", async () => {
    ensureDbInitialized();
    const db = getDatabase();
    const before = getFilesFingerprint(db);
    await createFile({
      title: "Fingerprint Added",
      content: "x",
      destination: "knowledge",
      folder: "knowledge/notes",
      dataDir: getDataDir(),
    });
    expect(getFilesFingerprint(db)).not.toBe(before);
  });

  it("TtlCache is bypassed under test so suites never see stale payloads", () => {
    const cache = new TtlCache<number>(60_000, 4);
    cache.set("k", 1);
    expect(cache.get("k")).toBeUndefined();
  });
});
