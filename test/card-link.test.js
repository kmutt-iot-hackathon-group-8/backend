import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const hasCompiler = spawnSync("g++", ["--version"]).status === 0;

test("the box writes a link only on an empty card that's set up for one, and a card pulled away half-way stays empty", { skip: !hasCompiler && "needs g++" }, () => {
  const folder = mkdtempSync(join(tmpdir(), "card-link-"));
  try {
    const program = join(folder, "card-link");
    const built = spawnSync("g++", ["-std=c++17", "-Wall", "-o", program, join(import.meta.dirname, "card-link.cpp")], { encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    const run = spawnSync(program, { encoding: "utf8" });
    assert.equal(run.status, 0, run.stdout);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
