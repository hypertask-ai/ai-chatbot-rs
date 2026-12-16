import {
  fetchUnresolvedConversations,
  formatUnresolvedConversations,
} from "../packages/core/src/support-mcp.ts";

const envValue = (name: string): string => {
  const value = process.env[name];
  if (value === undefined || value.trim() === "") {
    throw new Error(
      `Missing ${name}. Fix: set ${name} before running scripts/check-unresolved.ts.`
    );
  }
  return value;
};

const main = async (): Promise<void> => {
  const nowSeconds = Math.round(Date.now() / 1000);
  const rows = await fetchUnresolvedConversations({
    adminToken: envValue("ADMIN_PASSWORD"),
    fetch: (url, request) => fetch(url, request),
    helpSiteUrl: envValue("HELP_SITE_URL"),
    nowSeconds,
  });
  console.log(formatUnresolvedConversations(rows, nowSeconds));
};

await main();
