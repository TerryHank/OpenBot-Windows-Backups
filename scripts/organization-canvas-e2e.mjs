import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import solid from "@solidjs/vite-plugin";
import { build } from "vite";
import { organizationCatalogs } from "../local-windows/organization-catalogs.ts";

const root = resolve(import.meta.dirname, "../.openbot-build/organization");
await mkdir(root, { recursive: true });
const artifact = join(root, "OpenBot-Organization-Beta.html");
if (!process.argv.includes("--check-only")) {
  const entry = join(root, "rehearsal.tsx");
  await writeFile(
    entry,
    `
import {render} from "@solidjs/web";
import {TextProvider} from "@openbot/ui/text";
import "@openbot/brand/tokens.css";
import "@openbot/ui/styles.css";
import "@openbot/ui/features/window/page-header.css";
import {OrganizationChannel} from "../../local-windows/OrganizationChannel";
const host=window.openBotOrganization??(async action=>action==="channels"?[]:Promise.reject());
render(()=><TextProvider locale="zh"><OrganizationChannel host={host}/></TextProvider>,document.getElementById("root"));
`,
  );
  const result = await build({
    root,
    configFile: false,
    logLevel: "warn",
    resolve: { dedupe: ["solid-js", "@solidjs/web", "@solidjs/signals"] },
    plugins: [solid({ performanceTracks: false }), organizationCatalogs],
    build: {
      write: false,
      minify: true,
      cssCodeSplit: false,
      lib: { entry, name: "OpenBotOrganization", formats: ["iife"] },
    },
  });
  const files = (Array.isArray(result) ? result : [result]).flatMap((bundle) => bundle.output);
  const js = files.find((file) => file.type === "chunk").code;
  const css = files.find((file) => file.fileName.endsWith(".css")).source;
  const style =
    "*{box-sizing:border-box}html,body,#root{height:100%;margin:0;overflow:hidden}body{font-family:Inter,'Microsoft YaHei UI',sans-serif;background:var(--openbot-bg-canvas);color:var(--openbot-text-primary);--left-header-height:52px}button,select,textarea,input{font:inherit}button{border:0;cursor:pointer}button:disabled{cursor:default}.org-page .org-header{padding-left:18px;justify-content:flex-start}.org-page .org-heading-right{margin-left:auto}";
  await writeFile(
    artifact,
    '<!doctype html><html lang="zh-CN" data-openbot-color-scheme="dark"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>OpenBot · 组织架构画布</title><style>' +
      css +
      style +
      '</style><body><div id="root"></div><script>' +
      js.replaceAll(/<\\?\/script/gi, "<\\/script") +
      "</script></body></html>",
  );
}
if (!process.argv.includes("--build-only")) await import("./channel-organization-e2e.mjs");
