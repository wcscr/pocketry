#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeLibraryFolder } from "../project-library/node-folder";
import { ConnectedLibrary } from "../../shared/project-library/library";
import { LibraryError } from "../../shared/project-library/format";
import { AutomationService, commandFailure, CommandError } from "./service";
import { nodeArtifacts, nodeCompute } from "./node-artifacts";
import { nodeProjectEditLocks } from "./project-locks";
import { readCliInput, serveMcp } from "./stdio";

function readPackageVersion(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const rel of ["../package.json", "../../package.json"]) {
    try {
      const pkg = JSON.parse(readFileSync(resolve(here, rel), "utf8")) as { version?: string };
      if (typeof pkg.version === "string" && pkg.version) return pkg.version;
    } catch {
      // Try next relative package.json candidate.
    }
  }
  return "unknown";
}

const USAGE = "Usage: pocketry-mcp --library ABSOLUTE_FOLDER COMMAND|mcp";

const [, , option, root, command, ...extra] = process.argv;
if (option === "--version" || option === "-v") {
  console.log(readPackageVersion());
  process.exit(0);
}
if (option === "--help" || option === "-h") {
  console.log([
    USAGE,
    "",
    "Run Pocketry's local automation CLI or stdio MCP server against a connected pocketry-library folder.",
    "",
    "Examples:",
    "  pocketry-mcp --library /abs/path/to/pocketry-library mcp",
    "  echo '{}' | pocketry-mcp --library /abs/path/to/pocketry-library capabilities",
    "",
    "Options:",
    "  --library PATH   Absolute path to the pocketry-library folder",
    "  -v, --version    Print version",
    "  -h, --help       Show this help",
  ].join("\n"));
  process.exit(0);
}
try {
  if (option !== "--library" || !root || !command || extra.length) {
    throw new CommandError("invalid-command", USAGE);
  }
  if (command === "begin_edit" || command === "end_edit") {
    throw new CommandError("invalid-command", "Edit sessions need a persistent MCP connection. The CLI locks each mutation while it runs.");
  }
  const folder = await NodeLibraryFolder.connect(root);
  const service = new AutomationService(
    new ConnectedLibrary(folder),
    nodeArtifacts(folder),
    nodeProjectEditLocks(folder),
    folder,
    nodeCompute(),
  );
  try {
    if (command === "mcp") await serveMcp(service, process.stdin, process.stdout);
    else {
      const input = await readCliInput(process.stdin);
      if (
        (command === "inspect_photo" || command === "trace_photo" || command === "edit_trace_outline") &&
        input && typeof input === "object" && "includeOverlayImage" in input &&
        (input as { includeOverlayImage?: unknown }).includeOverlayImage === true
      ) {
        throw new LibraryError(
          "validation",
          "includeOverlayImage is only supported over MCP stdio. Use the returned overlayArtifact.path file from the CLI.",
        );
      }
      const result = await service.execute(command, input);
      console.log(JSON.stringify({ ok: true, result }));
    }
  } finally {
    service.close();
  }
} catch (cause) {
  const output = commandFailure(cause);
  if (command === "mcp") console.error(JSON.stringify(output));
  else console.log(JSON.stringify(output));
  process.exitCode = 1;
}
