// Builds familyfi's design-system components into one module the design-sync converter reads.
// familyfi is an app, not a package: this stands in for a package's own build (config.json buildCmd).
import { build } from "../.ds-sync/node_modules/esbuild/lib/main.js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { readFile, writeFile, readdir, mkdir, rm, rename } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const stub = (name) => path.join(here, "stubs", name);
// The built "package": .ds-sync/ is scratch no commit carries.
const pkg = path.join(root, ".ds-sync/pkg");
await rm(pkg, { recursive: true, force: true });
await mkdir(path.join(pkg, "dist"), { recursive: true });

// Next gives an imported picture as { src, width, height }; here its bytes ride in the bundle.
const pictures = {
  name: "pictures",
  setup(b) {
    b.onLoad({ filter: /\.png$/ }, async ({ path: file }) => {
      const bytes = await readFile(file);
      const picture = { src: `data:image/png;base64,${bytes.toString("base64")}`, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
      return { contents: `export default ${JSON.stringify(picture)};`, loader: "js" };
    });
  },
};

// A CommonJS dependency that require()s React would leave a require() the browser cannot run:
// hand it an ES module that re-exports the same external instead.
const reactForCommonJs = {
  name: "react-for-commonjs",
  setup(b) {
    b.onResolve({ filter: /^react(-dom)?(\/.*)?$/ }, (args) =>
      args.kind === "require-call" ? { path: args.path, namespace: "react-for-commonjs" } : null,
    );
    b.onLoad({ filter: /.*/, namespace: "react-for-commonjs" }, (args) => ({
      contents: `export * from ${JSON.stringify(args.path)}; export { default } from ${JSON.stringify(args.path)};`,
      resolveDir: root,
      loader: "js",
    }));
  },
};

await build({
  plugins: [pictures, reactForCommonJs],
  entryPoints: [path.join(here, "entry.ts")],
  outfile: path.join(pkg, "dist/index.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  jsx: "automatic",
  tsconfig: path.join(root, "tsconfig.json"),
  // As next.config.ts: shared components draw through react-native-web, and `.web.*` files win.
  resolveExtensions: [".web.tsx", ".web.ts", ".tsx", ".ts", ".jsx", ".js", ".mjs", ".json"],
  alias: {
    "react-native": "react-native-web",
    "next/link": stub("next-link.tsx"),
    "next/navigation": stub("next-navigation.ts"),
    "next/image": stub("next-image.tsx"),
  },
  external: ["react", "react-dom", "react-dom/*", "react/*"],
  define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  logLevel: "warning",
  metafile: false,
});

// react-native-web keeps its rules in <style id="react-native-stylesheet">, which stays empty as text.
// The converter's render check counts any element whose id starts with "r" as a preview's root and
// reads that empty one as a failed render, so the sheet gets another id here.
const bundle = path.join(pkg, "dist/index.js");
const code = await readFile(bundle, "utf8");
if (!code.includes("react-native-stylesheet")) throw new Error("design-sync build: react-native-web's stylesheet id was not found");
await writeFile(bundle, code.replaceAll("react-native-stylesheet", "ff-react-native-stylesheet"));

// The two guides a designer needs travel with the package, so the converter ships them as guidelines.
await mkdir(path.join(pkg, "docs"), { recursive: true });
for (const guide of ["design.md", "voice.md"]) await writeFile(path.join(pkg, "docs", guide), await readFile(path.join(root, "docs", guide)));

// The types the converter reads each component's props from. tsc reports the app's own type errors
// elsewhere (make typecheck); here it only has to write the declarations.
try {
  execFileSync(path.join(root, "node_modules/.bin/tsc"), ["-p", path.join(here, "tsconfig.types.json")], { stdio: "pipe" });
} catch (error) {
  console.error(String(error.stdout ?? error).split("\n").slice(0, 8).join("\n"));
}
// A declaration names its neighbours as "@/…"; outside the app nothing resolves that, so make it relative.
const types = path.join(pkg, "dist/types");
for (const file of await readdir(types, { recursive: true })) {
  if (!file.endsWith(".d.ts")) continue;
  // The web's own file of a component (`Tag.web.tsx`) is the one the bundle carries: give its types the plain name.
  const full = path.join(types, file.replace(/\.web\.d\.ts$/, ".d.ts"));
  if (full !== path.join(types, file)) await rename(path.join(types, file), full);
  const up = path.relative(path.dirname(full), path.join(types, "src")) || ".";
  const text = await readFile(full, "utf8");
  const next = text.replace(/(["'])@\//g, `$1${up.startsWith(".") ? up : `./${up}`}/`);
  if (next !== text) await writeFile(full, next);
}
const { version } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
await writeFile(
  path.join(pkg, "package.json"),
  JSON.stringify({ name: "familyfi-design-system", version, type: "module", module: "dist/index.js", types: "dist/types/.design-sync/entry.d.ts" }, null, 2),
);

// The stylesheet: the app's globals.css through Tailwind, as postcss.config.mjs does for the app.
const need = createRequire(path.join(root, "package.json"));
const tailwind = need("@tailwindcss/postcss");
// postcss is Tailwind's own dependency, not the app's.
const postcss = createRequire(need.resolve("@tailwindcss/postcss"))("postcss");
const from = path.join(here, "styles.src.css");
const css = await postcss([tailwind({ base: root })]).process(await readFile(from, "utf8"), { from });
// The icon font travels with the stylesheet: one woff2 beside it, in place of paths into node_modules.
const icons = path.dirname(need.resolve("@phosphor-icons/web/regular"));
await mkdir(path.join(pkg, "dist/fonts"), { recursive: true });
await writeFile(path.join(pkg, "dist/fonts/Phosphor.woff2"), await readFile(path.join(icons, "Phosphor.woff2")));
const withFont = css.css.replace(/(font-family: "Phosphor";\s*src:)[^;]*;/, '$1 url("./fonts/Phosphor.woff2") format("woff2");');
if (withFont === css.css) throw new Error("design-sync build: the Phosphor @font-face rule was not found");
await writeFile(path.join(pkg, "dist/styles.css"), withFont);
