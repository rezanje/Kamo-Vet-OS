import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Vercel menolak SEMUA deployment bila vercel.json tidak lolos skema (9 Des 2026:
// ignoreCommand 300+ karakter memblokir rilis). Jaga batas yang pernah terlanggar.
it("vercel.json: ignoreCommand muat batas 256 karakter dan memanggil skrip yang ada", () => {
  const config = JSON.parse(readFileSync("vercel.json", "utf8")) as { ignoreCommand?: string };
  expect(config.ignoreCommand).toBe("sh scripts/vercel-ignore-build.sh");
  expect(config.ignoreCommand!.length).toBeLessThanOrEqual(256);
  expect(readFileSync("scripts/vercel-ignore-build.sh", "utf8")).toContain('git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD');
});
