import type { Plugin } from "vite";

export const organizationCatalogs: Plugin = {
  name: "organization-test-languages",
  enforce: "pre",
  load(id) {
    const file = id.replaceAll("\\", "/");
    if (!file.includes("/packages/i18n/src/")) return null;
    if (file.endsWith("/app-catalogs.ts"))
      return 'import {zh} from "./messages/zh/index";import {en} from "./messages/en/index";export const appTranslation=locale=>locale==="zh"?zh:en;';
    if (file.endsWith("/source-catalogs.ts"))
      return 'import {source as zh} from "./messages/zh/source";import {source as en} from "./messages/en/source";export const sourceTranslation=locale=>locale==="zh"?zh:en;';
    if (file.endsWith("/format-catalogs.ts"))
      return 'import {messages as zh} from "./messages/zh/format";import {messages as en} from "./messages/en/format";export const formatTranslation=locale=>locale==="zh"?zh:en;';
    return null;
  },
};
