import { build } from "esbuild";

await build({
  entryPoints: ["src/main.js"], outfile: "main.js", bundle: true, format: "cjs", platform: "browser",
  target: "es2021", external: ["obsidian"], minify: true, legalComments: "inline", logLevel: "info",
});
