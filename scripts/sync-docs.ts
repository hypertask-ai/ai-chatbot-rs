// @effect-diagnostics nodeBuiltinImport:off -- This Node CLI reads the docs checkout from disk and writes its articles to D1.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";

import {
  articleFromSource,
  articleStatements,
  isExcludedDoc,
  normalizeDocPath,
  planDocsSync,
  splitFrontmatter,
  sqlString,
} from "../packages/core/src/help-docs-sync.ts";
import type {
  DocsArticle,
  ExistingArticleRow,
} from "../packages/core/src/help-docs-sync.ts";

type RequestHeaders = Readonly<Record<string, string>>;

const MARKDOWN = new Set([".md", ".mdx", ".markdown"]);

const CloudflareErrorEntry = Schema.Struct({
  message: Schema.String,
});

const D1DatabaseEntry = Schema.Struct({
  name: Schema.String,
  uuid: Schema.String,
});

const D1Row = Schema.Struct({
  category: Schema.NullOr(Schema.String),
  id: Schema.String,
  slug: Schema.String,
  url: Schema.NullOr(Schema.String),
});

const D1QueryResult = Schema.Struct({
  results: Schema.optional(Schema.Array(D1Row)),
});

const D1Envelope = Schema.Struct({
  errors: Schema.optional(Schema.Array(CloudflareErrorEntry)),
  success: Schema.Boolean,
});

const D1ReadEnvelope = Schema.Struct({
  errors: Schema.optional(Schema.Array(CloudflareErrorEntry)),
  result: Schema.optional(Schema.Array(D1QueryResult)),
  success: Schema.Boolean,
});

const D1DatabaseListEnvelope = Schema.Struct({
  errors: Schema.optional(Schema.Array(CloudflareErrorEntry)),
  result: Schema.optional(Schema.Array(D1DatabaseEntry)),
  success: Schema.Boolean,
});

const decodeD1Envelope = Schema.decodeUnknownSync(
  Schema.fromJsonString(D1Envelope)
);

const decodeD1ReadEnvelope = Schema.decodeUnknownSync(
  Schema.fromJsonString(D1ReadEnvelope)
);

const decodeD1DatabaseList = Schema.decodeUnknownSync(
  Schema.fromJsonString(D1DatabaseListEnvelope)
);

interface CloudflareError {
  readonly message: string;
}

interface DocsTree {
  readonly articles: readonly DocsArticle[];
  readonly excluded: readonly string[];
  readonly pages: number;
}

interface RequestInput {
  readonly body?: string;
  readonly method: string;
}

interface SyncArgs {
  readonly docsDir: string;
  readonly dryRun: boolean;
  readonly prune: boolean;
}

type SyncStep = () => Promise<void>;

const failureMessage = (
  errors: readonly CloudflareError[] | undefined
): string => {
  const list = errors ?? [];

  return list.length === 0
    ? "unknown error"
    : list.map((entry) => entry.message).join("; ");
};

// @effect-diagnostics-next-line asyncFunction:off -- This one-shot Node CLI talks to the Cloudflare D1 HTTP API with native fetch.
const requestD1 = async (
  url: string,
  token: string,
  input: RequestInput
): Promise<string> => {
  const headers: RequestHeaders =
    input.body === undefined
      ? { Authorization: `Bearer ${token}` }
      : {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        };

  const init: RequestInit = { headers, method: input.method };

  if (input.body !== undefined) {
    init.body = input.body;
  }

  // @effect-diagnostics-next-line globalFetch:off -- This one-shot Node CLI calls the Cloudflare D1 HTTP API outside an Effect runtime.
  const response = await fetch(url, init);
  const text = await response.text();

  if (!response.ok) {
    throw new Error(
      `Cloudflare D1 API answered HTTP ${String(response.status)}. Fix: check the D1 token and account.`
    );
  }

  return text;
};

// @effect-diagnostics-next-line asyncFunction:off -- This one-shot Node CLI resolves the D1 database id through native fetch.
const resolveDatabaseId = async (
  accountId: string,
  token: string
): Promise<string> => {
  const configured = process.env.CLOUDFLARE_D1_DATABASE_ID ?? "";

  if (configured !== "") {
    return configured;
  }

  const name = process.env.CLOUDFLARE_D1_DATABASE ?? "chatbot-db";

  const text = await requestD1(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database`,
    token,
    { method: "GET" }
  );

  const envelope = decodeD1DatabaseList(text);

  if (!envelope.success) {
    throw new Error(
      `Cloudflare D1 database lookup failed: ${failureMessage(envelope.errors)}`
    );
  }

  const found = (envelope.result ?? []).find((entry) => entry.name === name);

  if (found === undefined) {
    throw new Error(
      `Cloudflare D1 database ${name} was not found. Fix: set CLOUDFLARE_D1_DATABASE_ID to the database id.`
    );
  }

  return found.uuid;
};

// @effect-diagnostics-next-line asyncFunction:off -- This one-shot Node CLI reads existing articles from D1 through native fetch.
const readExistingArticles = async (
  accountId: string,
  databaseId: string,
  token: string
): Promise<readonly ExistingArticleRow[]> => {
  const text = await requestD1(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`,
    token,
    {
      body: JSON.stringify({
        sql: "SELECT id, slug, category, url FROM articles",
      }),
      method: "POST",
    }
  );

  const envelope = decodeD1ReadEnvelope(text);

  if (!envelope.success) {
    throw new Error(
      `Reading articles from D1 failed: ${failureMessage(envelope.errors)}`
    );
  }

  const batches = envelope.result ?? [];

  return batches
    .flatMap((batch) => batch.results ?? [])
    .map((row): ExistingArticleRow => ({
      category: row.category,
      id: row.id,
      slug: row.slug,
      url: row.url,
    }));
};

// @effect-diagnostics-next-line asyncFunction:off -- This one-shot Node CLI executes one D1 statement through native fetch.
const executeSql = async (
  accountId: string,
  databaseId: string,
  token: string,
  sql: string
): Promise<void> => {
  const text = await requestD1(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`,
    token,
    { body: JSON.stringify({ sql }), method: "POST" }
  );

  const envelope = decodeD1Envelope(text);

  if (!envelope.success) {
    throw new Error(
      `Cloudflare D1 query failed: ${failureMessage(envelope.errors)}`
    );
  }
};

// @effect-diagnostics-next-line asyncFunction:off -- This one-shot Node CLI applies the D1 statement steps in order.
const runSteps = async (
  steps: readonly SyncStep[],
  index: number
): Promise<void> => {
  const step = steps.at(index);

  if (step === undefined) {
    return;
  }

  await step();
  await runSteps(steps, index + 1);
};

// @effect-diagnostics-next-line asyncFunction:off -- This one-shot Node CLI upserts one article through native fetch.
const upsertArticle = async (
  accountId: string,
  databaseId: string,
  token: string,
  article: DocsArticle
): Promise<void> => {
  const steps = articleStatements(article).map(
    (statement) => () => executeSql(accountId, databaseId, token, statement)
  );

  try {
    await runSteps(steps, 0);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    throw new Error(`Failed to upsert article ${article.slug}: ${message}`, {
      cause: error,
    });
  }
};

const deleteStatement = (id: string): string =>
  `DELETE FROM articles WHERE id = ${sqlString(id)} AND (slug LIKE 'docs-%' OR category = 'docs' OR url LIKE 'https://docs.hypertask.ai/%');`;

const walkMarkdown = (directory: string): readonly string[] => {
  const entries = readdirSync(directory, { withFileTypes: true }).toSorted(
    (left, right) => left.name.localeCompare(right.name)
  );

  const files: string[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith("_") || entry.name === "node_modules") {
      continue;
    }

    const full = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      files.push(...walkMarkdown(full));
      continue;
    }

    if (
      entry.isFile() &&
      MARKDOWN.has(path.extname(entry.name).toLowerCase())
    ) {
      files.push(full);
    }
  }

  return files;
};

const loadDocsTree = (docsDir: string): DocsTree => {
  const root = path.resolve(docsDir);
  const files = walkMarkdown(root);
  const excluded: string[] = [];
  const articles: DocsArticle[] = [];

  for (const filePath of files) {
    const relativePath = normalizeDocPath(path.relative(root, filePath));
    const source = readFileSync(filePath, "utf-8");
    let draft = false;

    try {
      ({ draft } = splitFrontmatter(source));
    } catch {
      throw new Error(`Missing frontmatter in ${relativePath}`);
    }

    if (draft || isExcludedDoc(relativePath)) {
      excluded.push(relativePath);
      continue;
    }

    const article = articleFromSource(relativePath, source);

    if (article !== null) {
      articles.push(article);
    }
  }

  return { articles, excluded, pages: files.length };
};

const parseArgs = (argv: readonly string[]): SyncArgs => {
  let docsDir = "";
  let prune = false;
  let dryRun = false;

  for (let index = 2; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";

    if (arg === "--prune") {
      prune = true;
      continue;
    }

    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }

    if (docsDir === "") {
      docsDir = arg;
    }
  }

  const resolvedDir =
    docsDir === "" ? (process.env.HYPERTASK_DOCS_DIR ?? "") : docsDir;

  if (resolvedDir === "") {
    throw new Error(
      "Docs directory required. Pass as argument or set HYPERTASK_DOCS_DIR environment variable."
    );
  }

  return { docsDir: resolvedDir, dryRun, prune };
};

const categoryLines = (articles: readonly DocsArticle[]): readonly string[] => {
  const byCategory = new Map<string, string[]>();

  for (const article of articles) {
    const list = byCategory.get(article.category) ?? [];

    list.push(article.title);
    byCategory.set(article.category, list);
  }

  return [...byCategory.entries()]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([category, titles]) => `  ${category} (${String(titles.length)})`);
};

// @effect-diagnostics-next-line asyncFunction:off -- This one-shot Node CLI syncs docs into D1 through native fetch.
const main = async (): Promise<void> => {
  const args = parseArgs(process.argv);
  const tree = loadDocsTree(path.resolve(args.docsDir));

  if (tree.pages === 0) {
    throw new Error(`No Markdown files found under ${args.docsDir}`);
  }

  const token = process.env.CLOUDFLARE_API_TOKEN ?? "";
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";

  if (!args.dryRun && token === "") {
    throw new Error(
      "CLOUDFLARE_API_TOKEN is unset. Fix: add a D1-edit-only API token to the environment before running the sync."
    );
  }

  if (!args.dryRun && accountId === "") {
    throw new Error(
      "CLOUDFLARE_ACCOUNT_ID is unset. Fix: set the Cloudflare account id in the environment before running the sync."
    );
  }

  const skipD1 =
    args.dryRun &&
    (process.env.SYNC_DOCS_SKIP_D1 === "1" || token === "" || accountId === "");

  const databaseId = skipD1 ? "" : await resolveDatabaseId(accountId, token);

  const existing = skipD1
    ? []
    : await readExistingArticles(accountId, databaseId, token);

  const plan = planDocsSync(tree.articles, existing, args.prune);

  const lines = [
    `Docs pages in repo: ${String(tree.pages)}`,
    `Excluded: ${String(tree.excluded.length)}`,
    ...tree.excluded.map((file) => `  skip ${file}`),
    `Articles to sync: ${String(plan.articles.length)}`,
    ...categoryLines(plan.articles),
  ];

  if (args.dryRun) {
    const dryLines = [
      ...lines,
      `DRY RUN: Would upsert ${String(plan.articles.length)} docs rows: ${String(plan.inserted)} new, ${String(plan.updated)} updated`,
    ];

    if (plan.orphanIds.length > 0) {
      dryLines.push(
        `Would DELETE ${String(plan.orphanIds.length)} orphan docs rows`
      );
    }

    process.stdout.write(`${dryLines.join("\n")}\n`);

    return;
  }

  process.stdout.write(`${lines.join("\n")}\n`);

  const steps: readonly SyncStep[] = [
    ...plan.articles.map(
      (article) => () => upsertArticle(accountId, databaseId, token, article)
    ),
    ...plan.orphanIds.map(
      (id) => () =>
        executeSql(accountId, databaseId, token, deleteStatement(id))
    ),
  ];

  await runSteps(steps, 0);

  const finished = [
    `Upserted ${String(plan.articles.length)} docs rows: ${String(plan.inserted)} new, ${String(plan.updated)} updated.`,
  ];

  if (plan.orphanIds.length > 0) {
    finished.push(`Deleted ${String(plan.orphanIds.length)} orphan docs rows.`);
  }

  process.stdout.write(`${finished.join("\n")}\n`);
};

const [, entryPoint] = process.argv;

const isMain =
  entryPoint !== undefined && import.meta.filename === path.resolve(entryPoint);

if (isMain) {
  try {
    await main();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    process.stderr.write(`${message}\n`);
    process.exit(1);
  }
}
