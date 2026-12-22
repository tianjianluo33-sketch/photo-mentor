// Build a self-contained, local-only copy. No deployment URL or model key is included.
import { build } from "vite";
import react from "@vitejs/plugin-react";
import { readFile, mkdir, writeFile } from "node:fs/promises";
const result = await build({
  configFile: false,
  publicDir: false,
  plugins: [react()],
  envDir: false,
  define: { "import.meta.env.VITE_PORTRAIT_API_ORIGIN": "undefined" },
  build: {
    write: false,
    assetsInlineLimit: 900000,
    cssCodeSplit: false,
    rolldownOptions: {
      input: "src/studio/main.tsx",
      output: { format: "iife", codeSplitting: false },
    },
  },
});
const output = result.output;
let js = output.find((o) => o.type === "chunk").code;
const css = output.find((o) => o.fileName.endsWith(".css")).source;
for (const n of ["scene", "portrait", "pose", "position"]) {
  const path = "./portrait-example/window-" + n + ".webp";
  if (!js.includes(path)) throw Error("Sample reference missing: " + n);
  js = js.replaceAll(
    path,
    "data:image/webp;base64," +
      (await readFile("public/" + path)).toString("base64"),
  );
}
const page = (await readFile("studio.html", "utf8"))
  .replace("</head>", () => "<style>" + css + "</style></head>")
  .replace(
    /<script type="module".*?<\/script>/,
    () => "<script>" + js.replaceAll("</script", "<\\/script") + "</script>",
  );
if (
  !page.includes("data:image/jpeg;base64,") ||
  page.includes("./portrait-example/")
)
  throw Error("Check bundled media");
await mkdir("output/frame-studio", { recursive: true });
await writeFile("output/frame-studio/FRAME.html", page);
