import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { build } from "esbuild";
import { organizationCatalogs } from "./organization-catalogs.ts";

const outdir = resolve(import.meta.dirname, "../out-dev-organization");
const common = {
  bundle: true,
  logLevel: "warning",
  target: "node22",
  platform: "node",
  define: { "process.env.NODE_ENV": JSON.stringify("development"), __OPENBOT_PERF_PROBES__: "false" },
  plugins: [
    {
      name: "openbot-dev-runtime",
      setup(builder) {
        builder.onResolve({ filter: /^[^./]/ }, ({ path }) => {
          if (!path.startsWith("@openbot/") || builtinModules.includes(path)) return { path, external: true };
        });
        builder.onLoad({ filter: /-catalogs\.ts$/ }, ({ path }) => {
          const contents = organizationCatalogs.load(path);
          return contents ? { contents, loader: "ts" } : undefined;
        });
      },
    },
  ],
};
await build({
  ...common,
  entryPoints: {
    start: "src/main/start.ts",
    index: "src/main/index.ts",
    "agent-database-host": "src/backend/agent-data/agent-database-host.ts",
    "voice-transcription-host": "src/main/voice-transcription-host.ts",
    "voice-speech-host": "src/main/voice-speech-host.ts",
    "process-launcher-host": "src/main/process-launcher-host.ts",
    "usage-report-worker": "src/backend/database/usage-report-worker.ts",
    "conversation-search-worker": "src/backend/database/conversation-search-worker.ts",
    "main-stall-stack-worker": "src/main/main-stall-stack-worker.ts",
  },
  format: "esm",
  splitting: true,
  chunkNames: "chunks/[name]-[hash]",
  outdir: resolve(outdir, "main"),
  banner: {
    js: 'import {createRequire as obRequire} from "node:module";import {fileURLToPath as obPath} from "node:url";import {dirname as obDir} from "node:path";const require=obRequire(import.meta.url),__filename=obPath(import.meta.url),__dirname=obDir(__filename);',
  },
});
await build({
  ...common,
  plugins: [],
  external: ["electron"],
  entryPoints: {
    index: "src/preload/index.ts",
    teamWebrtc: "src/preload/team-webrtc.ts",
    browserPage: "src/preload/browser-page.ts",
    browserServiceWorker: "src/preload/browser-service-worker.ts",
  },
  format: "cjs",
  outExtension: { ".js": ".cjs" },
  outdir: resolve(outdir, "preload"),
});
