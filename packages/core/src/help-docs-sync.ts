type CategoryLookup = Readonly<Record<string, string>>;

interface DocsMarkdownContent {
  readonly content: string;
  readonly description: string;
  readonly title: string;
}

export const AI_ALLOWANCE_REPLACEMENTS: readonly (readonly [string, string])[] =
  [
    [
      "## Included AI allowance\n\nIncluded AI is shared across your team and resets each calendar month (UTC).\n\n| Team plan | Monthly included AI | Daily limit |\n|-----------|---------------------|-------------|\n| **Paid** | $5 per paid seat | No separate daily limit |\n| **Free** | $1 per team | $0.25 per team |\n| **BYOK** | $2.50 per member for calls using Hypertask's key | No separate daily limit |\n\nFree teams must stay within both limits; the daily limit resets at midnight UTC. Paid allowances use your team's highest paid seat count for the month. BYOK allowances use the highest member count for the month, counting the owner and accepted members once each.\n\nBackground AI, including smart labels and summaries, counts toward the same allowance as interactive AI when it uses Hypertask's key. It does not have a separate extra budget.\n\nCalls using [your own provider key](/features/byok/) do not use the included allowance. For BYOK teams, any AI that runs on Hypertask's key counts toward the BYOK allowance above.\n\nWhen the included allowance is reached, further calls on Hypertask's key are refused. Your own-key calls can continue. Free teams can try again after the relevant daily or monthly reset, upgrade, or add their own key.\n\nDemo chat requires an active demo guest session. If prompted, start the demo again to keep chatting.\n\n",
      "## Included AI allowance\n\nFree gets a small starter AI allowance on fast budget models. Pro includes more AI on managed models with no keys needed. BYOK uses your own model keys. Owners and board admins see percent used in **Settings > AI Usage**.\n\nBackground AI, including smart labels and summaries, counts toward the same allowance as interactive AI when it uses Hypertask's key.\n\nCalls using [your own provider key](/features/byok/) do not use the included allowance.\n\nWhen the included allowance is reached, further calls on Hypertask's key are refused. Your own-key calls can continue.\n\nDemo chat requires an active demo guest session. If prompted, start the demo again to keep chatting.\n\n",
    ],
    [
      "paid teams get $5 per paid seat per month, Free teams get $1 per month with a $0.25 daily limit, and BYOK teams get $2.50 per member per month for calls on Hypertask's key.",
      "Free gets a small starter AI allowance on fast budget models, Pro includes more AI on managed models with no keys needed, and BYOK uses your own model keys. Owners and board admins see percent used in Settings > AI Usage.",
    ],
    ["| **Paid** | $5 per paid seat | No separate daily limit |\n", ""],
    ["| **Free** | $1 per team | $0.25 per team |\n", ""],
    [
      "| **BYOK** | $2.50 per member for calls using Hypertask's key | No separate daily limit |\n",
      "",
    ],
  ];

export const LEGACY_CATEGORY_NAMES = {
  General: "General",
  "cat-12128993": "Getting Started",
  "cat-12129602": "Boards & tickets",
  "cat-12130036": "Features & How-To",
  "cat-12130247": "AI & Productivity",
  "cat-12130248": "Settings & Preferences",
  "cat-12130250": "Keyboard Shortcuts",
} satisfies CategoryLookup;

export const HELP_CATEGORY_ORDER = [
  "Getting Started",
  "Agents",
  "Boards & tickets",
  "Collaboration & billing",
  "AI & Productivity",
  "Features & How-To",
  "Boards & Navigation",
  "Keyboard Shortcuts",
  "Settings & Preferences",
  "Changelog",
  "General",
];

const CATEGORY_ICONS = {
  "AI & Productivity": "&#x2728;",
  Agents: "&#x1F4BB;",
  "Boards & Navigation": "&#x1F4CB;",
  "Boards & tickets": "&#x1F4CB;",
  Changelog: "&#x1F4D1;",
  "Collaboration & billing": "&#x1F91D;",
  "Features & How-To": "&#x2699;",
  General: "&#x1F4D6;",
  "Getting Started": "&#x1F680;",
  "Keyboard Shortcuts": "&#x2328;",
  "Settings & Preferences": "&#x1F527;",
} satisfies CategoryLookup;

const FOLDER_CATEGORY = {
  api: "Agents",
  changelog: "Changelog",
  cli: "Agents",
  "getting-started": "Getting Started",
  mcp: "Agents",
} satisfies CategoryLookup;

const FEATURE_CATEGORY = {
  "agent-chat": "Agents",
  agents: "Agents",
  "agents-dashboard": "Agents",
  "ai-features": "AI & Productivity",
  "ai-feedback-from-bot": "AI & Productivity",
  appearance: "Settings & Preferences",
  billing: "Collaboration & billing",
  "board-settings": "Boards & tickets",
  "board-visibility": "Boards & tickets",
  boards: "Boards & tickets",
  byok: "Collaboration & billing",
  calendar: "Boards & tickets",
  "chat-board-filter": "AI & Productivity",
  collaboration: "Collaboration & billing",
  "custom-fields": "Boards & tickets",
  favorites: "Boards & tickets",
  images: "Boards & tickets",
  inbox: "Boards & tickets",
  integrations: "Collaboration & billing",
  "keyboard-shortcuts": "Keyboard Shortcuts",
  pages: "Boards & tickets",
  reports: "Boards & tickets",
  scheduling: "Boards & tickets",
  search: "Boards & tickets",
  "search-screen": "Boards & tickets",
  skills: "Features & How-To",
  slack: "Collaboration & billing",
  "smart-labels": "AI & Productivity",
  "superhuman-snippets": "Features & How-To",
  "table-view": "Boards & tickets",
  tasks: "Boards & tickets",
  "time-tracking": "Boards & tickets",
} satisfies CategoryLookup;

export const EXCLUDED_DOC_PATHS = new Set([
  "index.mdx",
  "mcp/agent-team.mdx",
  "features/task-page-boxes.mdx",
  "features/turbopuffer-upsert-caching.mdx",
  "features/mcp-cross-request-token-cache.mdx",
  "features/realtime.mdx",
  "features/cost-forecast.mdx",
  "features/flags.mdx",
]);

export const DOCS_ORIGIN = "https://docs.hypertask.ai";

export const MAX_STATEMENT_BYTES = 100_000;

const MOJIBAKE: readonly (readonly [string, string])[] = [
  ["â\\x80\\x94", "—"],
  ["â\\x80\\x99", "’"],
  ["â\\x80\\x98", "‘"],
  ["â\\x80\\x9c", "“"],
  ["â\\x80\\x9d", "”"],
  ["â\\x80\\x93", "–"],
];

const JSX_ATTR =
  /^(?<attrName>[A-Za-z_:][\w:.-]*)(?:\s*=\s*(?:"(?<doubleQuoted>[^"]*)"|'(?<singleQuoted>[^']*)'|\{(?<braced>[^}]*)\}))?/u;

const JSX_SPACE = new Set([" ", "\n", "\t", "\r"]);

export interface DocsArticle {
  readonly category: string;
  readonly content: string;
  readonly excerpt: string;
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly url: string;
}

export interface DocsRow {
  readonly category?: string | null;
  readonly id?: string;
  readonly slug?: string;
  readonly url?: string | null;
}

export interface ExistingArticleRow extends DocsRow {
  readonly category: string | null;
  readonly id: string;
  readonly slug: string;
}

export interface SyncPlan {
  readonly articles: readonly DocsArticle[];
  readonly inserted: number;
  readonly orphanIds: readonly string[];
  readonly updated: number;
}

interface Frontmatter {
  readonly body: string;
  readonly description: string;
  readonly draft: boolean;
  readonly title: string;
}

interface JsxElement {
  readonly attrs: Readonly<Record<string, string>>;
  readonly children: string;
  readonly end: number;
  readonly name: string;
}

interface JsxContent {
  readonly children: string;
  readonly end: number;
}

const characterAt = (value: string, index: number): string =>
  value.at(index) ?? "";

const skipJsxSpace = (source: string, start: number): number => {
  let index = start;

  while (index < source.length && JSX_SPACE.has(characterAt(source, index))) {
    index += 1;
  }

  return index;
};

const opensNestedJsx = (
  source: string,
  name: string,
  index: number
): boolean => {
  const next = characterAt(source, index + 1 + name.length);

  return (
    characterAt(source, index) === "<" &&
    source.startsWith(name, index + 1) &&
    (next === ">" || next === "/" || /\s/u.test(next))
  );
};

const closesJsx = (source: string, name: string, index: number): boolean => {
  const next = characterAt(source, index + 2 + name.length);

  return (
    source.startsWith(`</${name}`, index) && (next === ">" || /\s/u.test(next))
  );
};

const readJsxChildren = (
  source: string,
  name: string,
  start: number
): JsxContent | null => {
  let index = start;
  let depth = 1;

  while (index < source.length && depth > 0) {
    if (opensNestedJsx(source, name, index)) {
      depth += 1;
      index += name.length + 1;
      continue;
    }

    if (closesJsx(source, name, index)) {
      depth -= 1;

      if (depth === 0) {
        const close = /^<\/[A-Z][A-Za-z0-9]*\s*>/u.exec(source.slice(index));
        const end = index + (close?.[0].length ?? name.length + 3);

        return { children: source.slice(start, index), end };
      }
    }

    index += 1;
  }

  return null;
};

const readJsx = (source: string, start: number): JsxElement | null => {
  const nameMatch = /^<(?<tagName>[A-Z][A-Za-z0-9]*)\b/u.exec(
    source.slice(start)
  );

  if (nameMatch === null) {
    return null;
  }

  const name = nameMatch.groups?.tagName ?? "";
  let index = start + nameMatch[0].length;
  const attrs: Record<string, string> = {};

  while (index < source.length) {
    index = skipJsxSpace(source, index);

    if (source.startsWith("/>", index)) {
      return { attrs, children: "", end: index + 2, name };
    }

    if (characterAt(source, index) === ">") {
      const content = readJsxChildren(source, name, index + 1);

      return content === null
        ? null
        : {
            attrs,
            children: content.children,
            end: content.end,
            name,
          };
    }

    const attr = JSX_ATTR.exec(source.slice(index));

    if (attr === null) {
      return null;
    }

    const attrName = attr.groups?.attrName;
    const [rawAttr = ""] = attr;

    if (attrName !== undefined && rawAttr.includes("=")) {
      attrs[attrName] =
        attr.groups?.doubleQuoted ??
        attr.groups?.singleQuoted ??
        attr.groups?.braced ??
        "";
    }

    index += rawAttr.length;
  }

  return null;
};

const isInternalText = (text: string): boolean =>
  /shipping gate/iu.test(text) ||
  /\bhtpr-\d+/iu.test(text) ||
  /flag:[a-z0-9_]+/iu.test(text) ||
  /behind a feature flag/iu.test(text);

const lookupCategory = (
  table: CategoryLookup,
  key: string
): string | undefined => table[key];

const componentMarkdown = (
  element: JsxElement,
  renderChildren: (source: string) => string
): string => {
  const children = renderChildren(element.children);
  const title = element.attrs.title ?? "";
  const href = element.attrs.href ?? "";
  const description = element.attrs.description ?? "";
  const labelText = element.attrs.label ?? "";

  if (element.name === "Aside" && isInternalText(`${title}\n${children}`)) {
    return "\n";
  }

  if (
    element.name === "LinkCard" ||
    (element.name === "Card" && (href !== "" || title !== ""))
  ) {
    const displayTitle = title === "" ? "Link" : title;

    const link =
      href === "" ? `**${displayTitle}**` : `[${displayTitle}](${href})`;

    return `\n\n${link}\n\n${description}\n\n${children}\n`;
  }

  if (element.name === "TabItem") {
    const label = labelText === "" ? "" : `### ${labelText}\n\n`;

    return `\n\n${label}${children}\n`;
  }

  return `\n${children}\n`;
};

const replaceComponents = (source: string): string => {
  let out = "";

  for (let index = 0; index < source.length; index += 1) {
    const character = characterAt(source, index);
    const next = characterAt(source, index + 1);

    if (character === "<" && /[A-Z]/u.test(next)) {
      const parsed = readJsx(source, index);

      if (parsed !== null) {
        out += componentMarkdown(parsed, replaceComponents);
        index = parsed.end - 1;
        continue;
      }
    }

    out += character;
  }

  return out;
};

const repairMojibake = (text: string): string => {
  let next = text;

  for (const [from, to] of MOJIBAKE) {
    next = next.replaceAll(from, to);
  }

  return next;
};

const yamlField = (block: string, name: string): string => {
  const match = new RegExp(`^${name}:\\s*(.*)$`, "mu").exec(block);

  if (match === null) {
    return "";
  }

  let value = (match[1] ?? "").trim();

  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1);
  }

  return value.trim();
};

export const splitFrontmatter = (source: string): Frontmatter => {
  let body = source.replace(/^\uFEFF/u, "");
  let title = "";
  let description = "";
  let draft = false;
  let saw = false;
  let parsing = true;

  while (parsing) {
    body = body.replace(/^\s+/u, "");

    const match = body.startsWith("---")
      ? /^---\r?\n(?<block>(?:[\s\S]*?\r?\n)?)---(?:\r?\n|$)/u.exec(body)
      : null;

    if (match === null) {
      parsing = false;
      continue;
    }

    saw = true;
    const block = match.groups?.block ?? "";

    title ||= yamlField(block, "title");
    description ||= yamlField(block, "description");

    if (/^draft:\s*true\s*$/mu.test(block)) {
      draft = true;
    }

    body = body.slice(match[0].length);
  }

  if (!saw) {
    throw new Error("Missing frontmatter");
  }

  return { body, description, draft, title };
};

const restoreFences = (text: string, fences: readonly string[]): string => {
  let result = text;

  for (const [index, fence] of fences.entries()) {
    result = result.replaceAll(`\u0000FENCE${index}\u0000`, fence);
  }

  return result;
};

const mapProse = (
  text: string,
  transform: (prose: string) => string
): string => {
  const lines = text.split("\n");
  const fences: string[] = [];
  const out: string[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const open = /^(?<indent>[ \t]*)```/u.exec(line);

    if (open === null) {
      out.push(line);
      index += 1;
      continue;
    }

    const indent = open.groups?.indent ?? "";
    const close = new RegExp(`^${indent}\`\`\`[ \\t]*$`, "u");
    const block = [line];
    index += 1;

    while (index < lines.length && !close.test(lines[index] ?? "")) {
      block.push(lines[index] ?? "");
      index += 1;
    }

    if (index < lines.length) {
      block.push(lines[index] ?? "");
      index += 1;
    }

    out.push(`\u0000FENCE${fences.length}\u0000`);
    fences.push(block.join("\n"));
  }

  return restoreFences(transform(out.join("\n")), fences);
};

const isInternalLine = (line: string): boolean => {
  const text = line.trim();

  if (text === "") {
    return false;
  }

  if (isInternalText(text)) {
    return true;
  }

  if (
    /^\*\*Flags:\*\*$/iu.test(text) ||
    /^#{1,6}[ \t]+Flags[ \t]*$/iu.test(text)
  ) {
    return true;
  }

  if (/owner\/qa preview/iu.test(text)) {
    return true;
  }

  if (/flags are available per server instance/iu.test(text)) {
    return true;
  }

  return false;
};

const stripInternalNotes = (text: string): string => {
  const withoutTickets = text.replaceAll(/\s*\(\[HTPR-\d+\]\([^)]+\)\)/gu, "");

  const withoutAsides = withoutTickets.replaceAll(
    /<aside\b[^>]*>[\s\S]*?<\/aside>/giu,
    (block) =>
      isInternalText(block)
        ? "\n"
        : `\n${block.replaceAll(/<\/?aside\b[^>]*>/giu, "\n")}\n`
  );

  return withoutAsides
    .split("\n")
    .filter((line) => !isInternalLine(line))
    .join("\n");
};

const repairEscapedNewlines = (prose: string): string =>
  prose
    .replaceAll("\\\\n\\\\n", "\n\n")
    .replaceAll("\\n\\n", "\n\n")
    .replaceAll(".**\n\n**", ".\n\n**");

const stripDivTags = (text: string): string => {
  const lower = text.toLowerCase();
  let out = "";
  let cursor = 0;

  while (cursor < text.length) {
    const open = lower.indexOf("<div", cursor);
    const close = lower.indexOf("</div", cursor);
    const candidates = [open, close].filter((pos) => pos !== -1);

    if (candidates.length === 0) {
      out += text.slice(cursor);
      break;
    }

    const next = Math.min(...candidates);
    const end = text.indexOf(">", next);

    if (end === -1) {
      out += text.slice(cursor);
      break;
    }

    out += `${text.slice(cursor, next)} `;
    cursor = end + 1;
  }

  return out;
};

const htmlListsToMarkdown = (text: string): string =>
  text.replaceAll(
    /<(?<listTag>ol|ul)\b[^>]*>(?<inner>[\s\S]*?)<\/\k<listTag>>/giu,
    (_match, tag: string, inner: string) => {
      const ordered = tag.toLowerCase() === "ol";
      const items: string[] = [];
      let number = 1;

      for (const found of inner.matchAll(
        /<li\b[^>]*>(?<item>[\s\S]*?)<\/li>/giu
      )) {
        const item = stripDivTags(found.groups?.item ?? "")
          .replaceAll(/\s+/gu, " ")
          .trim();

        if (item === "") {
          continue;
        }

        items.push(ordered ? `${number}. ${item}` : `- ${item}`);
        number += 1;
      }

      return items.length > 0 ? `\n${items.join("\n")}\n` : `\n${inner}\n`;
    }
  );

const flattenHtml = (prose: string): string => {
  const withoutInternalAsides = prose.replaceAll(
    /<div\b[^>]*class="asideInfo"[^>]*>[\s\S]*?<\/div>/giu,
    (block) =>
      /preview for owners|owner \+ qa|owners and qa/iu.test(block)
        ? "\n"
        : block
  );

  const withLists = htmlListsToMarkdown(withoutInternalAsides);

  return withLists
    .replaceAll(/<p\b[^>]*>(?<body>[\s\S]*?)<\/p>/giu, "\n\n$<body>\n\n")
    .replaceAll(/<\/?div\b[^>]*>/giu, "\n")
    .split("\n")
    .filter((line) => !/^\s*(?:[-*]|\d+\.)\s*$/u.test(line))
    .join("\n");
};

const stripJsxComments = (text: string): string => {
  let out = "";
  let index = 0;

  while (index < text.length) {
    const open = text.indexOf("{{/*", index);

    if (open === -1) {
      out += text.slice(index);
      break;
    }

    const close = text.indexOf("*/}}", open + 4);

    if (close === -1) {
      out += text.slice(index);
      break;
    }

    out += text.slice(index, open);
    index = close + 4;
  }

  return out;
};

const cleanProse = (prose: string): string => {
  const withoutImports = prose
    .split("\n")
    .map((line) => (/^[ \t]*import[ \t]/u.test(line) ? "" : line))
    .join("\n");

  const withoutComments = stripJsxComments(withoutImports);

  const withoutExports = withoutComments.replaceAll(
    /^\s*export const [A-Z][A-Za-z0-9]*\s*=\s*\([\s\S]*?^\);\s*$/gmu,
    ""
  );

  return flattenHtml(repairEscapedNewlines(replaceComponents(withoutExports)));
};

const normalizeRelative = (path: string): string => {
  const out: string[] = [];

  for (const part of path.split("/")) {
    if (part === "" || part === ".") {
      continue;
    }

    if (part === "..") {
      out.pop();
      continue;
    }

    out.push(part);
  }

  return out.join("/");
};

export const normalizeDocPath = (path: string): string =>
  path.replaceAll("\\", "/").replace(/^\.\//u, "");

export const isExcludedDoc = (relativePath: string): boolean =>
  EXCLUDED_DOC_PATHS.has(normalizeDocPath(relativePath));

export const helpCategoryName = (
  category: string | null | undefined
): string => {
  if (category === null || category === undefined || category === "") {
    return "General";
  }

  return lookupCategory(LEGACY_CATEGORY_NAMES, category) ?? category;
};

export const categoryIcon = (name: string): string =>
  lookupCategory(CATEGORY_ICONS, name) ?? "&#x1F4C4;";

export const compareHelpCategories = (left: string, right: string): number => {
  const leftIndex = HELP_CATEGORY_ORDER.indexOf(left);
  const rightIndex = HELP_CATEGORY_ORDER.indexOf(right);
  const leftRank = leftIndex === -1 ? HELP_CATEGORY_ORDER.length : leftIndex;
  const rightRank = rightIndex === -1 ? HELP_CATEGORY_ORDER.length : rightIndex;

  if (leftRank !== rightRank) {
    return leftRank - rightRank;
  }

  return left.localeCompare(right);
};

export const docsCategory = (relativePath: string, title: string): string => {
  const norm = normalizeDocPath(relativePath).replace(/\.mdx?$/iu, "");
  const parts = norm.split("/").filter(Boolean);
  const folder = parts.length > 1 ? (parts[0] ?? "") : "";
  const leaf = parts.at(-1) ?? "";

  if (folder !== "" && folder !== "features") {
    const mapped = lookupCategory(FOLDER_CATEGORY, folder);

    if (mapped !== undefined) {
      return mapped;
    }
  }

  if (folder === "features") {
    const mapped = lookupCategory(FEATURE_CATEGORY, leaf);

    if (mapped !== undefined) {
      return mapped;
    }
  }

  if (folder === "") {
    if (leaf === "connect-an-agent" || /\bagents?\b/iu.test(title)) {
      return "Agents";
    }

    return "Getting Started";
  }

  const blob = `${title} ${leaf}`.toLowerCase();

  if (
    /\b(?:agents?|mcp|cli|webhooks?|claude|codex|cursor|chatgpt)\b/u.test(blob)
  ) {
    return "Agents";
  }

  return "Features & How-To";
};

export const docsPageUrl = (relativePath: string): string => {
  let norm = normalizeDocPath(relativePath).replace(/\.mdx?$/iu, "");

  if (norm === "index") {
    return `${DOCS_ORIGIN}/`;
  }

  if (norm.endsWith("/index")) {
    norm = norm.slice(0, -"/index".length);
  }

  return `${DOCS_ORIGIN}/${norm}/`;
};

export const docsSlug = (relativePath: string): string => {
  const norm = normalizeDocPath(relativePath).replace(/\.mdx?$/iu, "");

  return `docs-${norm.replaceAll("/", "-")}`;
};

export const resolveDocsHref = (href: string, fromPath: string): string => {
  const raw = href.trim();

  if (raw === "" || raw.startsWith("#") || raw.startsWith("//")) {
    return raw;
  }

  if (/^[a-z][a-z0-9+.-]*:/iu.test(raw)) {
    return raw;
  }

  const hashAt = raw.indexOf("#");
  const hash = hashAt === -1 ? "" : raw.slice(hashAt);
  let path = hashAt === -1 ? raw : raw.slice(0, hashAt);

  if (!path.startsWith("/")) {
    const dir = normalizeDocPath(fromPath).replace(/[^/]*$/u, "");
    path = `/${normalizeRelative(`${dir}${path}`)}`;
  }

  if (path.length > 1) {
    let end = path.length;

    while (end > 1 && characterAt(path, end - 1) === "/") {
      end -= 1;
    }

    path = path.slice(0, end);
  }

  if (path === "/" || path === "") {
    return `${DOCS_ORIGIN}/${hash}`;
  }

  return `${DOCS_ORIGIN}${path}/${hash}`;
};

export const stripAiAllowanceDollars = (text: string): string => {
  let next = text;

  for (const [from, to] of AI_ALLOWANCE_REPLACEMENTS) {
    if (from !== "" && next.includes(from)) {
      next = next.split(from).join(to);
    }
  }

  return next;
};

const resolveLinks = (text: string, fromPath: string): string =>
  mapProse(text, (prose) =>
    prose
      .replaceAll(
        /\]\((?<href>[^)\s]+)\)/gu,
        (_match, href: string) => `](${resolveDocsHref(href, fromPath)})`
      )
      .replaceAll(
        /(?<open><a\b[^>]*\bhref\s*=\s*")(?<href>[^"]+)(?<close>")/giu,
        (_match, open: string, href: string, close: string) =>
          `${open}${resolveDocsHref(href, fromPath)}${close}`
      )
      .replaceAll(
        /(?<open><a\b[^>]*\bhref\s*=\s*')(?<href>[^']+)(?<close>')/giu,
        (_match, open: string, href: string, close: string) =>
          `${open}${resolveDocsHref(href, fromPath)}${close}`
      )
  );

const scanUntilDelimiter = (
  text: string,
  start: number,
  delimiter: string
): number => {
  let cursor = start;

  while (
    cursor < text.length &&
    characterAt(text, cursor) !== delimiter &&
    characterAt(text, cursor) !== "\n"
  ) {
    cursor += 1;
  }

  return cursor;
};

const readMarkdownLink = (text: string, open: number) => {
  const labelEnd = scanUntilDelimiter(text, open + 1, "]");

  if (
    labelEnd <= open + 1 ||
    labelEnd >= text.length ||
    characterAt(text, labelEnd) !== "]" ||
    characterAt(text, labelEnd + 1) !== "("
  ) {
    return null;
  }

  const hrefEnd = scanUntilDelimiter(text, labelEnd + 2, ")");

  if (
    hrefEnd <= labelEnd + 2 ||
    hrefEnd >= text.length ||
    characterAt(text, hrefEnd) !== ")"
  ) {
    return null;
  }

  return { end: hrefEnd + 1, label: text.slice(open + 1, labelEnd) };
};

const stripMarkdownLinks = (text: string): string => {
  let out = "";
  let index = 0;

  while (index < text.length) {
    const open = text.indexOf("[", index);

    if (open === -1) {
      out += text.slice(index);
      break;
    }

    const link = readMarkdownLink(text, open);

    if (link !== null) {
      out += text.slice(index, open) + link.label;
      index = link.end;
      continue;
    }

    out += text.slice(index, open + 1);
    index = open + 1;
  }

  return out;
};

export const docsExcerpt = (description: string, content: string): string => {
  const trimmed = description.trim();

  const seed =
    trimmed === ""
      ? (content
          .split("\n")
          .map((line) => line.trim())
          .find(
            (line) =>
              line !== "" &&
              !line.startsWith("#") &&
              !line.startsWith("```") &&
              !line.startsWith("|") &&
              !line.startsWith("import")
          ) ?? "")
      : trimmed;

  const plain = stripMarkdownLinks(seed)
    .replaceAll(/[*_`>#]/gu, "")
    .replaceAll(/\s+/gu, " ")
    .trim();

  if (plain.length <= 220) {
    return plain;
  }

  return `${plain.slice(0, 217).replace(/\s+\S*$/u, "")}...`;
};

export const docsMarkdown = (
  relativePath: string,
  source: string
): DocsMarkdownContent => {
  const parsed = splitFrontmatter(source);

  if (parsed.title === "") {
    throw new Error(`Missing frontmatter title in ${relativePath}`);
  }

  let text = repairMojibake(parsed.body);

  text = mapProse(text, cleanProse);
  text = mapProse(text, stripInternalNotes);
  text = stripAiAllowanceDollars(text);
  text = resolveLinks(text, relativePath);
  text = text
    .replaceAll(/[ \t]+$/gmu, "")
    .replaceAll(/\n{3,}/gu, "\n\n")
    .trim();

  const content = stripAiAllowanceDollars(text) || parsed.title;

  return { content, description: parsed.description, title: parsed.title };
};

export const articleFromSource = (
  relativePath: string,
  source: string
): DocsArticle | null => {
  const rel = normalizeDocPath(relativePath);
  const ext = rel.slice(rel.lastIndexOf(".")).toLowerCase();

  if (ext !== ".md" && ext !== ".mdx" && ext !== ".markdown") {
    return null;
  }

  const parsed = splitFrontmatter(source);

  if (parsed.draft || isExcludedDoc(rel)) {
    return null;
  }

  const cleaned = docsMarkdown(rel, source);
  const slug = docsSlug(rel);
  const category = docsCategory(rel, cleaned.title);

  if (category === "docs") {
    throw new Error(`Refusing category docs for ${rel}`);
  }

  return {
    category,
    content: cleaned.content,
    excerpt: docsExcerpt(cleaned.description, cleaned.content),
    id: slug,
    slug,
    title: cleaned.title,
    url: docsPageUrl(rel),
  };
};

export const sqlString = (value: string): string =>
  `'${value.replaceAll("'", "''")}'`;

const utf8ByteLength = (value: string): number =>
  new TextEncoder().encode(value).length;

const insertSql = (article: DocsArticle, content: string): string =>
  `INSERT INTO articles (id, title, slug, content, excerpt, category, url)
VALUES (${sqlString(article.id)}, ${sqlString(article.title)}, ${sqlString(article.slug)}, ${sqlString(content)}, ${sqlString(article.excerpt)}, ${sqlString(article.category)}, ${sqlString(article.url)})
ON CONFLICT(id) DO UPDATE SET
  title = excluded.title,
  slug = excluded.slug,
  content = excluded.content,
  excerpt = excluded.excerpt,
  category = excluded.category,
  url = excluded.url,
  updated_at = unixepoch();`;

const appendSql = (id: string, chunk: string): string =>
  `UPDATE articles SET content = content || ${sqlString(chunk)} WHERE id = ${sqlString(id)};`;

const buildArticleStatement = (
  article: DocsArticle,
  content: string,
  offset: number,
  first: boolean,
  length: number
): string => {
  const chunk = content.slice(offset, offset + length);

  return first ? insertSql(article, chunk) : appendSql(article.id, chunk);
};

export const articleStatements = (article: DocsArticle): readonly string[] => {
  const { content } = article;
  const statements: string[] = [];
  let offset = 0;
  let first = true;

  while (first || offset < content.length) {
    let lo = 0;
    let hi = content.length - offset;
    let best = 0;

    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);

      if (
        utf8ByteLength(
          buildArticleStatement(article, content, offset, first, mid)
        ) <= MAX_STATEMENT_BYTES
      ) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (best === 0 && offset < content.length) {
      throw new Error(
        `Cannot fit ${article.slug} into a ${String(MAX_STATEMENT_BYTES)}-byte statement`
      );
    }

    statements.push(
      buildArticleStatement(article, content, offset, first, best)
    );
    offset += best;
    first = false;

    if (offset >= content.length) {
      break;
    }
  }

  return statements;
};

export const isDocsOwnedRow = (row: DocsRow): boolean =>
  (row.slug ?? "").startsWith("docs-") ||
  row.category === "docs" ||
  (row.url ?? "").startsWith("https://docs.hypertask.ai/");

const assignId = (
  article: DocsArticle,
  existingById: ReadonlyMap<string, ExistingArticleRow>,
  assigned: Set<string>
): string => {
  let id = article.slug;
  const current = existingById.get(id);

  if (
    current !== undefined &&
    current.slug !== article.slug &&
    !isDocsOwnedRow(current)
  ) {
    id = `${article.slug}-docs`;
    let suffix = 2;

    while (assigned.has(id)) {
      id = `${article.slug}-docs-${String(suffix)}`;
      suffix += 1;
    }
  }

  assigned.add(id);

  return id;
};

export const planDocsSync = (
  articles: readonly DocsArticle[],
  existing: readonly ExistingArticleRow[],
  prune: boolean
): SyncPlan => {
  const existingById = new Map<string, ExistingArticleRow>(
    existing.map((row): [string, ExistingArticleRow] => [row.id, row])
  );

  const assigned = new Set(existingById.keys());

  const nextArticles = articles.map((article) => ({
    ...article,
    id: assignId(article, existingById, assigned),
  }));

  const articleIds = new Set(nextArticles.map((article) => article.id));

  const inserted = nextArticles.filter(
    (article) => !existingById.has(article.id)
  ).length;

  const updated = nextArticles.length - inserted;

  const orphanIds = prune
    ? [...existingById.entries()].flatMap(([id, row]) =>
        isDocsOwnedRow(row) && !articleIds.has(id) ? [id] : []
      )
    : [];

  return { articles: nextArticles, inserted, orphanIds, updated };
};
