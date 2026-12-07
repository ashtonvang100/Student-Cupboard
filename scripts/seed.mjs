import fs from "node:fs";
import path from "node:path";
import { local, root, run } from "./common.mjs";

const ifEmpty = process.argv.includes("--if-empty");
run(
  process.execPath,
  [
    "--import",
    "tsx",
    "scripts/seed-demo.ts",
    ...(ifEmpty ? ["--if-empty"] : []),
  ],
  {
    cwd: path.join(root, "backend"),
    env: { ...process.env, DATABASE_ALLOW_REMOTE: "false" },
  },
);
if (ifEmpty) {
  fs.writeFileSync(
    path.join(local, "sample-data-seeded"),
    new Date().toISOString(),
  );
}
