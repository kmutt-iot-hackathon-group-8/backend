import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const hasCompiler = spawnSync("g++", ["--version"]).status === 0;

test("a page turn on the box paints every dot of the screen once, from wherever Mod stands", { skip: !hasCompiler && "needs g++" }, () => {
  const folder = mkdtempSync(join(tmpdir(), "page-turn-"));
  try {
    const program = join(folder, "page-turn");
    const built = spawnSync("g++", ["-std=c++17", "-Wall", "-o", program, join(import.meta.dirname, "page-turn.cpp")], { encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    const run = spawnSync(program, { encoding: "utf8" });
    assert.equal(run.status, 0, run.stdout);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
