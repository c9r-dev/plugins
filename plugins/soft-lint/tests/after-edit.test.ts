import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const hook = join(import.meta.dirname, "..", "hooks", "after-edit.ts");
const fake = new URL("./fake-classifier.ts", import.meta.url);

test("one Codex patch returns one advisory response and logs each edited file once", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "soft-lint-patch-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd });
  writeFileSync(join(cwd, ".soft-lint.json"), JSON.stringify({
    rules: [{ id: "swallowed", question: "Swallowed?", cutoff: 0.8, files: ["**/*.ts"] }],
  }));
  writeFileSync(join(cwd, ".gitignore"), "local.ts\n");
  writeFileSync(join(cwd, "local.ts"), "privateSettings();\n");
  writeFileSync(join(cwd, "a.ts"), "run();\n");
  writeFileSync(join(cwd, "old.ts"), "start();\nrun();\n");
  execFileSync("git", ["add", "a.ts", "old.ts"], { cwd });
  writeFileSync(join(cwd, "a.ts"), "run();\ntry { next(); } catch {}\n");
  writeFileSync(join(cwd, "new file.ts"), "try { run(); } catch {}\n");
  renameSync(join(cwd, "old.ts"), join(cwd, "moved.ts"));
  writeFileSync(join(cwd, "moved.ts"), "start();\ntry { run(); } catch {}\n");
  writeFileSync(join(cwd, "unrelated.ts"), "try { run(); } catch {}\n");

  const command = `*** Begin Patch
*** Update File: a.ts
@@
 run();
+try { next(); } catch {}
*** Add File: new file.ts
+try { run(); } catch {}
*** Add File: local.ts
+privateSettings();
*** Update File: old.ts
*** Move to: moved.ts
@@
 start();
-run();
+try { run(); } catch {}
*** Delete File: removed.ts
*** End Patch`;
  const env = {
    PATH: process.env.PATH,
    NODE_OPTIONS: `--import=${fake.href}`,
    TYPESAFE_API_KEY: "key",
    FAKE_CLASSIFIER_NOUL: "0.9",
    CLAUDE_PLUGIN_DATA: cwd,
  };
  const output = execFileSync(process.execPath, [hook], {
    input: JSON.stringify({ cwd, tool_name: "apply_patch", tool_input: { command } }),
    encoding: "utf8",
    env,
  });
  const { hookSpecificOutput } = JSON.parse(output);
  assert.equal(hookSpecificOutput.hookEventName, "PostToolUse");
  assert.match(hookSpecificOutput.additionalContext, /a\.ts:2:1: \[swallowed\]/u);
  assert.match(hookSpecificOutput.additionalContext, /new file\.ts:1:1: \[swallowed\]/u);
  assert.match(hookSpecificOutput.additionalContext, /moved\.ts:2:1: \[swallowed\]/u);
  const entries = readFileSync(join(cwd, "runs.jsonl"), "utf8").trimEnd().split("\n");
  assert.deepStrictEqual(entries.map((entry) => JSON.parse(entry).file), ["a.ts", "new file.ts", "moved.ts"]);
});
