import { spawn } from "node:child_process";

const forwarded = process.argv.slice(2);
if (forwarded[0] === "--") forwarded.shift();

if (forwarded.length === 0) {
  console.error(
    "Usage: pnpm mcp:inspect -- <server command> [server args] --method tools/list",
  );
  process.exitCode = 2;
} else {
  const child = spawn(
    "npx",
    ["--yes", "@modelcontextprotocol/inspector@2.19.0", "--cli", ...forwarded],
    { stdio: "inherit", shell: false },
  );

  child.on("error", (error) => {
    console.error("Failed to start MCP Inspector:", error.message);
    process.exitCode = 1;
  });

  child.on("exit", (code, signal) => {
    process.exitCode = signal ? 1 : (code ?? 1);
  });
}
