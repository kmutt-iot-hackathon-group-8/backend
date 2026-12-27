import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const hasCompiler = spawnSync("g++", ["--version"]).status === 0;

test("a touch on the box's screen lands on the part of Mod that's drawn there", { skip: !hasCompiler && "needs g++" }, () => {
  const folder = mkdtempSync(join(tmpdir(), "mod-parts-"));
  try {
    const program = join(folder, "mod-parts");
    const built = spawnSync("g++", ["-std=c++17", "-Wall", "-o", program, join(import.meta.dirname, "mod-parts.cpp")], { encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    const run = spawnSync(program, { encoding: "utf8" });
    assert.equal(run.status, 0, run.stdout);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
