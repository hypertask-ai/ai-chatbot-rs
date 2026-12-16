import { describe, expect, it } from "@effect/vitest";

import {
  AI_ALLOWANCE_REPLACEMENTS,
  HELP_CATEGORY_ORDER,
  MAX_STATEMENT_BYTES,
  articleFromSource,
  articleStatements,
  categoryIcon,
  docsCategory,
  docsExcerpt,
  docsPageUrl,
  docsSlug,
  helpCategoryName,
  isDocsOwnedRow,
  isExcludedDoc,
  normalizeDocPath,
  planDocsSync,
  resolveDocsHref,
  splitFrontmatter,
  sqlString,
  stripAiAllowanceDollars,
} from "../src/help-docs-sync.js";
import type { DocsArticle, ExistingArticleRow } from "../src/help-docs-sync.js";

const mojibakeEmDash = "â\\x80\\x94";

const articleOf = (slug: string): DocsArticle => ({
  category: "Agents",
  content: "Body",
  excerpt: "Body",
  id: slug,
  slug,
  title: "Title",
  url: `https://docs.hypertask.ai/${slug.slice("docs-".length)}/`,
});

describe("docs frontmatter", () => {
  it("reads quoted fields, draft state and drops the frontmatter from the body", () => {
    const source = [
      "\uFEFF---",
      'title: "Tasks"',
      'description: "Create, assign, and manage tasks."',
      "draft: true",
      "---",
      "",
      "body line",
    ].join("\n");
    const parsed = splitFrontmatter(source);

    expect(parsed.title).toBe("Tasks");
    expect(parsed.description).toBe("Create, assign, and manage tasks.");
    expect(parsed.draft).toBe(true);
    expect(parsed.body).toBe("body line");
  });

  it("merges repeated frontmatter blocks, keeping the first title", () => {
    const source = [
      "---",
      "title: Tasks",
      "---",
      "",
      "---",
      "description: Second block.",
      "draft: true",
      "---",
      "",
      "# Tasks",
    ].join("\n");
    const parsed = splitFrontmatter(source);

    expect(parsed.title).toBe("Tasks");
    expect(parsed.description).toBe("Second block.");
    expect(parsed.draft).toBe(true);
    expect(parsed.body).toBe("# Tasks");
  });

  it("rejects a page without frontmatter and a page without a title", () => {
    expect(() => splitFrontmatter("No frontmatter here.")).toThrow(
      "Missing frontmatter"
    );
    expect(() =>
      splitFrontmatter("---\ntitle: Tasks\n---\n\nBody")
    ).not.toThrow();
    expect(() =>
      articleFromSource("features/no-title.mdx", "---\n---\n\nBody")
    ).toThrow("Missing frontmatter title in features/no-title.mdx");
  });

  it("skips drafts and excluded pages", () => {
    expect(
      articleFromSource(
        "features/draft.mdx",
        "---\ntitle: Draft\ndraft: true\n---\n\nBody"
      )
    ).toBeNull();
    expect(
      articleFromSource(
        "index.mdx",
        '---\ntitle: Home\n---\n\n<LinkCard title="Lost" href="/cli/reference/" />'
      )
    ).toBeNull();
    expect(isExcludedDoc("mcp/agent-team.mdx")).toBe(true);
    expect(isExcludedDoc("mcp/overview.mdx")).toBe(false);
    expect(normalizeDocPath(".\\mcp\\overview.mdx")).toBe("mcp/overview.mdx");
  });
});

describe("docs category mapping", () => {
  it("maps folders and feature pages to the help categories", () => {
    expect(
      docsCategory("getting-started/introduction.mdx", "What is Hypertask?")
    ).toBe("Getting Started");
    expect(docsCategory("mcp/overview.mdx", "MCP Integration")).toBe("Agents");
    expect(docsCategory("cli/commands.mdx", "CLI Commands")).toBe("Agents");
    expect(docsCategory("api/rest-api.mdx", "REST API")).toBe("Agents");
    expect(docsCategory("api/tools-reference.mdx", "MCP Tools Reference")).toBe(
      "Agents"
    );
    expect(docsCategory("connect-an-agent.mdx", "Connect a new agent")).toBe(
      "Agents"
    );
    expect(docsCategory("features/agents.mdx", "AI Agents")).toBe("Agents");
    expect(docsCategory("features/agent-chat.mdx", "Agent Chat")).toBe(
      "Agents"
    );
    expect(docsCategory("features/boards.mdx", "Boards & Sections")).toBe(
      "Boards & tickets"
    );
    expect(docsCategory("features/collaboration.mdx", "Collaboration")).toBe(
      "Collaboration & billing"
    );
    expect(
      docsCategory("features/billing.mdx", "Billing & Seat Management")
    ).toBe("Collaboration & billing");
    expect(
      docsCategory("features/keyboard-shortcuts.mdx", "Keyboard Shortcuts")
    ).toBe("Keyboard Shortcuts");
    expect(
      docsCategory("features/appearance.mdx", "Appearance & AI Models")
    ).toBe("Settings & Preferences");
    expect(
      docsCategory("features/unknown.mdx", "Something about webhooks")
    ).toBe("Agents");
    expect(docsCategory("features/unknown.mdx", "Misc feature")).toBe(
      "Features & How-To"
    );
    expect(docsCategory("changelog/index.mdx", "Changelog")).toBe("Changelog");
  });

  it("keeps Getting Started then Agents ahead of the other categories", () => {
    expect(HELP_CATEGORY_ORDER.slice(0, 2)).toEqual([
      "Getting Started",
      "Agents",
    ]);
    expect(helpCategoryName("cat-12129602")).toBe("Boards & tickets");
    expect(helpCategoryName(null)).toBe("General");
    expect(categoryIcon("Agents")).toBe("&#x1F4BB;");
  });

  it("derives slugs, docs URLs and resolved links", () => {
    expect(docsSlug("mcp/overview.mdx")).toBe("docs-mcp-overview");
    expect(docsPageUrl("mcp/agent-webhooks.mdx")).toBe(
      "https://docs.hypertask.ai/mcp/agent-webhooks/"
    );
    expect(docsPageUrl("changelog/index.mdx")).toBe(
      "https://docs.hypertask.ai/changelog/"
    );
    expect(docsPageUrl("index.mdx")).toBe("https://docs.hypertask.ai/");
    expect(resolveDocsHref("/connect-an-agent/", "mcp/overview.mdx")).toBe(
      "https://docs.hypertask.ai/connect-an-agent/"
    );
    expect(
      resolveDocsHref("../cli/reference/#install", "mcp/overview.mdx")
    ).toBe("https://docs.hypertask.ai/cli/reference/#install");
    expect(resolveDocsHref("https://example.com/a", "mcp/overview.mdx")).toBe(
      "https://example.com/a"
    );
    expect(resolveDocsHref("#section", "mcp/overview.mdx")).toBe("#section");
  });
});

describe("docs article conversion", () => {
  it("cleans mdx components, internal notes, mojibake and relative links", () => {
    const source = [
      "---",
      'title: "MCP Integration"',
      "description: Connect AI agents to Hypertask via MCP.",
      "---",
      "",
      "import { Aside, LinkCard } from '@astrojs/starlight/components';",
      "",
      `Scheduling ${mojibakeEmDash} from cron.`,
      "",
      "See [Connect a new agent](/connect-an-agent/).",
      "",
      '<a href="/mcp/agent-webhooks/">Agent webhooks</a>',
      "",
      "## What is MCP?",
      "",
      "The protocol. Press <kbd>Ctrl+K</kbd> and search for **MCP**.",
      "",
      "```text",
      "https://mcp.hypertask.ai/mcp",
      "```",
      "",
      '<Aside type="tip">',
      "Renew the token in Settings.",
      "</Aside>",
      "",
      '<LinkCard title="CLI Reference" description="Every command." href="/cli/reference/" />',
      "",
      "This SDK is behind the feature flag <code>htpr-6115-agent-sdk</code>.",
    ].join("\n");
    const article = articleFromSource("mcp/overview.mdx", source);

    expect(article).not.toBeNull();

    if (article === null) {
      throw new Error("Expected an article");
    }

    expect(article.slug).toBe("docs-mcp-overview");
    expect(article.category).toBe("Agents");
    expect(article.url).toBe("https://docs.hypertask.ai/mcp/overview/");
    expect(article.excerpt).toBe("Connect AI agents to Hypertask via MCP.");
    expect(article.content).toContain("## What is MCP?");
    expect(article.content).toContain("Scheduling — from cron.");
    expect(article.content).not.toContain(mojibakeEmDash);
    expect(article.content).toContain(
      "[Connect a new agent](https://docs.hypertask.ai/connect-an-agent/)"
    );
    expect(article.content).toContain(
      'href="https://docs.hypertask.ai/mcp/agent-webhooks/"'
    );
    expect(article.content).toContain(
      "[CLI Reference](https://docs.hypertask.ai/cli/reference/)"
    );
    expect(article.content).toContain("Every command.");
    expect(article.content).toContain("Renew the token in Settings.");
    expect(article.content).not.toContain("<Aside");
    expect(article.content).not.toContain("import ");
    expect(article.content).not.toContain("htpr-6115");
  });

  it("turns html lists and internal asides into clean markdown", () => {
    const source = [
      "---",
      "title: What is Hypertask?",
      "description: A one-line summary.",
      "---",
      "",
      "<ol>",
      "<li>Install the CLI.</li>",
      "<li>Run <code>hypertask login</code> and press <kbd>Ctrl+K</kbd>.</li>",
      "</ol>",
      "",
      "<aside>",
      "The shipping gate for this page was on 2026-10-03. Flags like <strong>htpr-6860-mobile-page-hide-dock</strong>.",
      "</aside>",
      "",
      "## Creating a board",
      "",
      "**Behavior before this fix:** invites leaked.**\\n\\n**After this fix:** invites stay on the board.",
    ].join("\n");
    const article = articleFromSource(
      "getting-started/introduction.mdx",
      source
    );

    expect(article).not.toBeNull();

    if (article === null) {
      throw new Error("Expected an article");
    }

    expect(article.category).toBe("Getting Started");
    expect(article.content).toContain("1. Install the CLI.");
    expect(article.content).toContain("2. Run <code>hypertask login</code>");
    expect(article.content).not.toContain("shipping gate");
    expect(article.content).not.toContain("htpr-6860");
    expect(article.content).not.toContain("<aside");
    expect(article.content).toContain("**After this fix:**");
    expect(article.content).not.toContain("\\n");
  });

  it("truncates a long excerpt at a word boundary", () => {
    const excerpt = docsExcerpt("word ".repeat(80), "Body");

    expect(excerpt.endsWith("...")).toBe(true);
    expect(excerpt.length).toBeLessThanOrEqual(220);
  });
});

describe("AI allowance stripping", () => {
  it("replaces the dollar allowance block and the changelog sentence", () => {
    const allowance = AI_ALLOWANCE_REPLACEMENTS[0];
    const changelog = AI_ALLOWANCE_REPLACEMENTS[1];

    if (allowance === undefined || changelog === undefined) {
      throw new Error("Missing allowance replacements");
    }

    const strippedBlock = stripAiAllowanceDollars(allowance[0]);
    const strippedChangelog = stripAiAllowanceDollars(changelog[0]);

    expect(strippedBlock).not.toContain("$5");
    expect(strippedBlock).not.toContain("$0.25");
    expect(strippedBlock).not.toContain("$2.50");
    expect(strippedBlock).not.toContain("$1 per");
    expect(strippedBlock).toContain("small starter AI allowance");
    expect(strippedBlock).toContain("Settings > AI Usage");
    expect(strippedChangelog).toContain("Settings > AI Usage");
    expect(strippedChangelog).not.toContain("$5");
  });

  it("leaves seat prices untouched", () => {
    const pricing =
      "BYOK: $8 per user / month ($96 per user / year). Pro: $20 per user / month.";

    expect(stripAiAllowanceDollars(pricing)).toBe(pricing);
  });

  it("strips the stale block while converting an article", () => {
    const allowance = AI_ALLOWANCE_REPLACEMENTS[0];

    if (allowance === undefined) {
      throw new Error("Missing allowance replacement");
    }

    const source = [
      "---",
      "title: AI Features",
      "---",
      "",
      allowance[0],
      "## When AI is not available",
      "After",
    ].join("\n");
    const article = articleFromSource("features/ai-features.mdx", source);

    expect(article).not.toBeNull();

    if (article === null) {
      throw new Error("Expected an article");
    }

    expect(article.content).not.toContain("$5");
    expect(article.content).not.toContain("$0.25");
    expect(article.content).not.toContain("$2.50");
    expect(article.content).toContain("small starter AI allowance");
    expect(article.content).toContain("## When AI is not available");
  });
});

describe("prune diffing", () => {
  const existing: readonly ExistingArticleRow[] = [
    {
      category: "Agents",
      id: "docs-mcp-overview",
      slug: "docs-mcp-overview",
      url: "https://docs.hypertask.ai/mcp/overview/",
    },
    {
      category: "Agents",
      id: "docs-old-page",
      slug: "docs-old-page",
      url: null,
    },
    {
      category: "General",
      id: "legacy-row",
      slug: "legacy-row",
      url: null,
    },
  ];

  it("counts new and updated rows and prunes only docs-owned orphans", () => {
    const articles = [
      articleOf("docs-mcp-overview"),
      articleOf("docs-new-page"),
    ];
    const plan = planDocsSync(articles, existing, true);

    expect(plan.inserted).toBe(1);
    expect(plan.updated).toBe(1);
    expect(plan.orphanIds).toEqual(["docs-old-page"]);
  });

  it("keeps orphans when prune is off", () => {
    const articles = [articleOf("docs-mcp-overview")];
    const plan = planDocsSync(articles, existing, false);

    expect(plan.orphanIds).toEqual([]);
    expect(plan.updated).toBe(1);
    expect(plan.inserted).toBe(0);
  });

  it("moves a colliding legacy id aside with a docs suffix", () => {
    const rows: readonly ExistingArticleRow[] = [
      {
        category: "General",
        id: "docs-features-boards",
        slug: "legacy-boards-slug",
        url: null,
      },
      {
        category: "Agents",
        id: "docs-features-boards-docs",
        slug: "docs-features-boards-docs",
        url: "https://docs.hypertask.ai/features/boards/",
      },
    ];
    const plan = planDocsSync([articleOf("docs-features-boards")], rows, true);

    expect(plan.articles[0]?.id).toBe("docs-features-boards-docs-2");
  });

  it("recognises docs-owned rows by slug, category or url", () => {
    expect(isDocsOwnedRow({ slug: "docs-mcp-overview" })).toBe(true);
    expect(isDocsOwnedRow({ category: "docs" })).toBe(true);
    expect(
      isDocsOwnedRow({
        slug: "legacy",
        url: "https://docs.hypertask.ai/getting-started/introduction/",
      })
    ).toBe(true);
    expect(isDocsOwnedRow({ category: "General", slug: "legacy" })).toBe(false);
  });
});

describe("article SQL statements", () => {
  it("escapes quotes in SQL strings", () => {
    expect(sqlString("it's")).toBe("'it''s'");
  });

  it("splits a long article into statements under the D1 limit", () => {
    const content = `## Reference\n\n${"hypertask_user_context ".repeat(8000)}`;
    const article: DocsArticle = {
      category: "Agents",
      content,
      excerpt: "Every tool.",
      id: "docs-api-tools-reference",
      slug: "docs-api-tools-reference",
      title: "MCP Tools Reference",
      url: "https://docs.hypertask.ai/api/tools-reference/",
    };
    const statements = articleStatements(article);

    expect(statements.length).toBeGreaterThan(1);
    expect(statements[0]).toContain("INSERT INTO articles");
    expect(statements[0]).toContain("'Agents'");
    expect(
      statements
        .slice(1)
        .every((statement) => statement.startsWith("UPDATE articles"))
    ).toBe(true);

    for (const statement of statements) {
      expect(new TextEncoder().encode(statement).length).toBeLessThanOrEqual(
        MAX_STATEMENT_BYTES
      );
    }
  });
});
