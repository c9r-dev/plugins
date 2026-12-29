import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { text } from "node:stream/consumers";

type Edit = {
  cwd: string;
  tool_name: string;
  tool_input: { file_path?: string; command?: string };
};

/** Map each edited path to its original path in the index, even if a Codex patch edits it again after a move. */
function editedFiles({ cwd, tool_name, tool_input }: Edit): Map<string, string> {
  const files = new Map<string, string>();
  if (tool_input.file_path) {
    const file = resolve(cwd, tool_input.file_path);
    files.set(file, file);
  }
  if (tool_name !== "apply_patch" || !tool_input.command) {
    return files;
  }

  const lines = tool_input.command.split(/\r?\n/u);
  for (const [index, line] of lines.entries()) {
    const file = /^\*\*\* (?:Add|Update) File: (.+)$/u.exec(line)?.[1];
    if (file) {
      const destination = /^\*\*\* Move to: (.+)$/u.exec(lines[index + 1] ?? "")?.[1];
      const path = resolve(cwd, file);
      const original = files.get(path) ?? path;
      if (destination) {
        files.delete(path);
      }
      files.set(resolve(cwd, destination ?? file), original);
    }
  }
  return files;
}

/* A PostToolUse invocation can return only one JSON object, even when several files have findings. */
const contexts: string[] = [];
for (const [file, original] of editedFiles(JSON.parse(await text(process.stdin)))) {
  const { stdout, error } = spawnSync(join(import.meta.dirname, "check-file.sh"), [file, original], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (error) {
    console.error(`soft-lint: could not check ${file}: ${error.message}`);
    continue;
  }
  if (stdout) {
    contexts.push(JSON.parse(stdout).hookSpecificOutput.additionalContext);
  }
}
if (contexts.length) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: contexts.join("\n") } }));
}
