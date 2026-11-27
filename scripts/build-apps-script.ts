import { mkdir } from "node:fs/promises";

const bundle = await Bun.build({
  entrypoints: ["apps-script/shared.ts"], target: "browser", format: "iife",
});
if (!bundle.success) throw new Error(bundle.logs.join("\n"));
const script = await Bun.file("apps-script/Code.gs").text();
const shared = await bundle.outputs[0].text();
await mkdir("out", { recursive: true });
await Bun.write("out/Code.gs", `${script}\n${shared}`);
console.log("written out/Code.gs");
