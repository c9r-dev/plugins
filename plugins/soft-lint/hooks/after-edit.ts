import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { text } from "node:stream/consumers";

type Edit = {
  cwd: string;
  tool_name: string;
  tool_input: { file_path?: string; command?: string };
};

/** Claude names one file. A Codex patch can change several, with moves naming the destination on the next line. */
function editedFiles({ cwd, tool_name, tool_input }: Edit): string[] {
  if (tool_input.file_path) {
    return [resolve(cwd, tool_input.file_path)];
  }
  if (tool_name !== "apply_patch" || !tool_input.command) {
    return [];
  }

  const files = new Set<string>();
  const lines = tool_input.command.split(/\r?\n/u);
  for (const [index, line] of lines.entries()) {
    const file = /^\*\*\* (?:Add|Update) File: (.+)$/u.exec(line)?.[1];
    if (file) {
      const destination = /^\*\*\* Move to: (.+)$/u.exec(lines[index + 1] ?? "")?.[1];
      files.add(resolve(cwd, destination ?? file));
    }
  }
  return [...files];
}

/* A PostToolUse invocation can return only one JSON object, even when several files have findings. */
const contexts: string[] = [];
for (const file of editedFiles(JSON.parse(await text(process.stdin)))) {
  const { stdout } = spawnSync(join(import.meta.dirname, "check-file.sh"), [file], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (stdout) {
    contexts.push(JSON.parse(stdout).hookSpecificOutput.additionalContext);
  }
}
if (contexts.length) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: contexts.join("\n") } }));
}
