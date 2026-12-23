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
    // Preserve the local-only build even for the pose model and WASM runtimes.
    assetsInlineLimit: 32 * 1024 * 1024,
    modulePreload: false,
    cssCodeSplit: false,
    rolldownOptions: {
      input: "src/studio/main.tsx",
      output: { format: "es", codeSplitting: false },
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
const notices = await readFile("public/pose-license.txt", "utf8");
const page = (await readFile("studio.html", "utf8"))
  .replace(/\s*<link rel="(?:manifest|icon|apple-touch-icon)"[^>]*>/g, "")
  .replace("</head>", () => "<style>" + css + "</style></head>")
  .replace(
    /<script type="module".*?<\/script>/,
    () =>
      '<script type="text/plain" id="pose-licenses">' +
      notices +
      '</script><script type="module">' +
      js.replaceAll("</script", "<\\/script") +
      "</script>",
  );
if (
  !page.includes("data:image/jpeg;base64,") ||
  page.includes("./portrait-example/") ||
  /\/assets\/(vision_wasm|pose_landmarker)/.test(page)
)
  throw Error("Check bundled media");
await mkdir("output/frame-studio", { recursive: true });
await writeFile("output/frame-studio/FRAME.html", page);
