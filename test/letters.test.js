import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const hasCompiler = spawnSync("g++", ["--version"]).status === 0;

test("the box writes Latin and Thai names, with a shape in every size for each letter it accepts", { skip: !hasCompiler && "needs g++" }, () => {
  const folder = mkdtempSync(join(tmpdir(), "letters-"));
  try {
    const program = join(folder, "letters");
    const fakeBoard = join(import.meta.dirname, "fake-arduino");
    const built = spawnSync("g++", ["-std=c++17", "-Wall", "-I", fakeBoard, "-o", program, join(import.meta.dirname, "letters.cpp")], { encoding: "utf8" });
    assert.equal(built.status, 0, built.stderr);
    const run = spawnSync(program, { encoding: "utf8" });
    assert.equal(run.status, 0, run.stdout);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
