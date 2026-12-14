import { readFileSync } from "node:fs";
import { defineConfig } from "vitepress";

// The docs always follow main: the Tavora and SDK versions they describe, read when the site is built.
// From Tavora 1.0 on there is a docs site per major version.
const versionOf = (file: string) => (JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")) as { version: string }).version;
const tavora = versionOf("../../../package.json");
const sdk = versionOf("../../../packages/sdk/package.json");

// Written by TypeDoc (typedoc-vitepress-theme) during `pnpm generate`.
const apiSidebar = await import("../api/typedoc-sidebar.json", { with: { type: "json" } })
  .then((module) => module.default)
  .catch(() => []);

export default defineConfig({
  title: "Tavora Docs",
  description: "Build modules for Tavora: the SDK, the module manifest and the bridge protocol.",
  lang: "en",
  cleanUrls: true,
  sitemap: { hostname: "https://docs.mytavora.app" },
  lastUpdated: true,
  vite: { server: { host: "127.0.0.1", port: 4001, strictPort: true } },
  // Tavora ships one dark theme for now (see the style guide).
  appearance: "force-dark",
  head: [
    ["meta", { name: "theme-color", content: "#171412" }],
    ["link", { rel: "icon", type: "image/png", href: "/favicon.png" }],
    ["script", { defer: "", src: "https://stats.dkiessling.de/script.js", "data-website-id": "df712fc5-6639-49e0-871b-7a34e6d88e95", "data-domains": "docs.mytavora.app", "data-do-not-track": "true" }],
  ],
  themeConfig: {
    logo: { src: "/tavora-emblem.svg", alt: "" },
    nav: [
      { text: "Guide", link: "/guide/getting-started" },
      { text: "Reference", link: "/reference/manifest" },
      { text: "SDK API", link: "/api/" },
      { text: "mytavora.app", link: "https://mytavora.app/" },
      {
        text: `Tavora ${tavora}`,
        items: [
          { text: `These docs describe Tavora ${tavora} and @tavora/sdk ${sdk}`, link: "/reference/changelog" },
          { text: "SDK changelog", link: "/reference/changelog" },
          { text: "@tavora/sdk on npm", link: "https://www.npmjs.com/package/@tavora/sdk" },
        ],
      },
    ],
    sidebar: [
      { text: "Using Tavora", items: [{ text: "Use Tavora with a Stream Deck", link: "/guide/stream-deck" }] },
      {
        text: "Guide",
        items: [
          { text: "Getting started", link: "/guide/getting-started" },
          { text: "Permissions and consent", link: "/guide/permissions" },
          { text: "Saving data", link: "/guide/saving-data" },
          { text: "Testing your module", link: "/guide/testing" },
          { text: "Testing a panel in the browser", link: "/guide/testing-panels" },
          { text: "Look and languages", link: "/guide/look-and-languages" },
          { text: "The UI kit", link: "/guide/ui-kit" },
          { text: "Several panels", link: "/guide/panels" },
          { text: "Settings for your module", link: "/guide/module-settings" },
          { text: "A welcome for your module", link: "/guide/module-welcome" },
          { text: "Leaderboards", link: "/guide/leaderboards" },
          { text: "Your publisher key", link: "/guide/publisher-key" },
          { text: "Publishing to the catalog", link: "/guide/publishing" },
          { text: "What's not allowed", link: "/guide/catalog-rules" },
          { text: "Troubleshooting", link: "/guide/troubleshooting" },
          { text: "Security model", link: "/guide/security" },
        ],
      },
      {
        text: "Reference",
        items: [
          { text: "Module manifest", link: "/reference/manifest" },
          { text: "Bridge protocol", link: "/reference/protocol" },
          { text: "Theme packages", link: "/reference/theme" },
          { text: "Style packages", link: "/reference/style" },
          { text: "SDK changelog", link: "/reference/changelog" },
        ],
      },
      { text: "@tavora/sdk API", link: "/api/", collapsed: true, items: apiSidebar },
    ],
    socialLinks: [{ icon: "github", link: "https://github.com/wellbrained/tavora" }],
    editLink: {
      pattern: ({ filePath }) =>
        filePath.startsWith("api/")
          ? "https://github.com/wellbrained/tavora/tree/main/packages/sdk/src"
          : `https://github.com/wellbrained/tavora/edit/main/apps/docs/${filePath}`,
      text: "Edit this page on GitHub",
    },
    search: { provider: "local" },
    footer: {
      message: `For Tavora ${tavora} and @tavora/sdk ${sdk}. Code under the MIT License. The Tavora name and logo are not covered by it.`,
    },
  },
});
