import { readFile, rename, writeFile } from "node:fs/promises";

import { applyBundleCsp } from "./bundle-csp.mjs";

const output = new URL("../dist/diff-surface.html", import.meta.url);

await rename(new URL("../dist/index.html", import.meta.url), output);
await writeFile(output, applyBundleCsp(await readFile(output, "utf8")));
