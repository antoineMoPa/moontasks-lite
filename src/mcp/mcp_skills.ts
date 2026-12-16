// The skills this server hands an agent, as moon's crates/moon_core/src/cli/mcp/skills.rs: the
// MCP Skills extension (`io.modelcontextprotocol/skills`). A skill is listed with `skills/list`,
// described with `skills/get` and read with `resources/read` at `skill://<name>/SKILL.md`.
// The text is moon's skills/moontasks-interaction/SKILL.md, with lite's command and agents.

import { createHash } from "node:crypto";

export const SKILLS_EXTENSION = "io.modelcontextprotocol/skills";

/** How long a client may keep what it was told: the skills change only with lite itself. */
const KEPT_FOR_MS = 300_000;
const SKILL_FILE_NAME = "SKILL.md";
const SKILL_MIME_TYPE = "text/markdown";

export const MOONTASKS_INTERACTION_SKILL = `---
name: moontasks-interaction
description: Moontasks interaction - read and change the moon task board of a repo with this server's tools. Use when asked to list, find, create, move, rename or tag tasks or cards, read or write a task's notes, link a tracker issue, read or post on the wire (the board's messageboard), or list, start, view or message the agents running on the board.
---

# Moontasks interaction

The board of a repo is the \`.moontasks/\` folder at its root: columns of cards, each card a
task with a folder of its own. This server's tools read and change it.

## Rules that save round trips

- **A task is named by its handle**: \`fix-the-races\`, as \`tasks_list\` prints it (the \`@\` is
  optional). A handle does not change when the task is renamed.
- **Leave \`task\` out for your own task** when this server was started from a task's shell.
  Otherwise name it: a call that leaves it out is refused with "which task?".
- **Columns go by the name the board shows**, letter for letter: \`IN PROGRESS\`, not
  \`in_progress\`. A wrong name is refused with the list of the real ones.
- **One \`task_update\` call can do everything**: title, column, tags, notes, tracker link.
- **Prefer \`append_notes\` to \`notes\`**: \`notes\` replaces what a person wrote.
- **A refusal is text to read**: it says what was wrong, and usually what to do instead.

## Tools

| Want | Tool | Arguments |
| --- | --- | --- |
| See the board | \`tasks_list\` | \`column\`, \`tag\`, \`matching\` (title text), \`limit\` (50 a column) |
| Read one task whole | \`task_read\` | \`task\` |
| Make a card | \`task_create\` | \`title\`, then \`column\`, \`tags\`, \`notes\`, \`appears_on\` (\`2026-11-02\`), \`start\` (an agent to start on it now) |
| Change a card | \`task_update\` | \`task\`, then any of \`title\`, \`column\`, \`tags\`, \`add_tags\`, \`remove_tags\`, \`notes\`, \`append_notes\`, \`tracker_url\` |
| Read the wire | \`wire_read\` | \`lines\` (20) |
| Post on the wire | \`wire_post\` | \`line\` - start it with \`@handle\` to reach one task's agents |
| Who is running | \`agents_list\` | - |
| Start an agent | \`agent_start\` | \`task\`, \`agent\` (\`claude\`, \`codex\`; a moon window also starts \`pi\`, \`minerve\`, \`opencode\`), \`prompt\` (its first message) |
| See an agent | \`agent_view\` | \`task\`, \`lines\` (its last n lines rather than its screen) |
| Message an agent | \`agent_tell\` | \`task\`, \`line\` |

## Things to know

- The finished column (DONE) is only counted in \`tasks_list\`. Ask for it with
  \`column: "DONE"\`, or search it with \`tag\` or \`matching\`.
- \`wire_post\` needs a sender, so it works only from a task's shell. \`wire_read\` works anywhere.
- \`agent_start\` needs a moontasks-lite server or a moon window open on the repo, and starts a
  real, paid agent: do it when asked, not to explore. It sends the agent its first message
  (\`prompt\`, or the card's title and notes), so the agent is working when the call returns:
  do not \`agent_tell\` it the same brief again.
- \`agent_tell\` types into another agent's input. One line, and say who you are.
- Before changing code on a shared board: \`wire_read\`, then \`wire_post\` the areas you will
  touch, and post again when done.
- No tool deletes a task, edits columns, links sub-tasks or edits attachments. To attach a
  file, add its path as a line of \`file_attachments.txt\` in the task's folder - \`task_read\`
  says where the folder is.
- The board is local: the one of the repo this server was started in, or of
  \`moontasks-lite mcp --repo <path>\`.

## Typical flows

- **"What should I work on?"** \`tasks_list\`, then \`task_read\` the top card of the first column.
- **Starting a task**: \`task_update\` with \`column: "IN PROGRESS"\`, \`wire_read\`, \`wire_post\`.
- **Progress**: \`task_update\` with \`append_notes\`.
- **Finishing**: write a review file per PR (see \`.moontasks/llms/request_review.md\`),
  \`wire_post\` that it is done, and move the card only if asked to.
- **Delegating**: \`task_create\` with the brief as \`notes\` and \`start: "claude"\`, then
  \`agent_view\` with \`lines\` to check on it.
`;

interface Skill {
  name: string;
  text: string;
}

const SKILLS: Skill[] = [{ name: "moontasks-interaction", text: MOONTASKS_INTERACTION_SKILL }];

type JsonObject = Record<string, unknown>;

function describeSkillUri(skill: Skill): string {
  return `skill://${skill.name}/${SKILL_FILE_NAME}`;
}

/** The fields between the `---` lines the file starts with, as they are written. */
function readSkillFrontmatter(skill: Skill): Record<string, string> {
  const fields: Record<string, string> = {};
  const lines = skill.text.split("\n");
  if (lines[0] !== "---") return fields;
  for (const line of lines.slice(1)) {
    if (line === "---") break;
    const colon = line.indexOf(":");
    if (colon >= 0) fields[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return fields;
}

/** The skill as a listing says it: its file, its frontmatter, and its file's size and SHA-256. */
function describeSkill(skill: Skill): JsonObject {
  const bytes = Buffer.from(skill.text, "utf8");
  return {
    uri: describeSkillUri(skill),
    frontmatter: readSkillFrontmatter(skill),
    resources: [{ uri: describeSkillUri(skill), digest: `sha256:${createHash("sha256").update(bytes).digest("hex")}`, size: bytes.length }],
  };
}

/** A result a client may keep for a while, and share. */
function markResultComplete(result: JsonObject): JsonObject {
  return { ...result, resultType: "complete", ttlMs: KEPT_FOR_MS, cacheScope: "public" };
}

function readUriAskedFor(params: unknown): string {
  const uri = typeof params === "object" && params !== null ? (params as { uri?: unknown }).uri : undefined;
  if (typeof uri !== "string") throw new Error("the request names no `uri`");
  return uri;
}

function findSkillAt(uri: string): Skill | undefined {
  return SKILLS.find((skill) => describeSkillUri(skill) === uri);
}

export function listSkills(): JsonObject {
  return markResultComplete({ skills: SKILLS.map(describeSkill) });
}

/** `skills/get`; throws what to say to a request for no skill of this server. */
export function describeSkillAt(params: unknown): JsonObject {
  const uri = readUriAskedFor(params);
  const skill = findSkillAt(uri);
  if (!skill) throw new Error(`${uri} is no skill of this server`);
  return markResultComplete({ skill: describeSkill(skill) });
}

export function listSkillResources(): JsonObject {
  return markResultComplete({
    resources: SKILLS.map((skill) => {
      const frontmatter = readSkillFrontmatter(skill);
      return { uri: describeSkillUri(skill), name: frontmatter.name ?? skill.name, description: frontmatter.description ?? "", mimeType: SKILL_MIME_TYPE };
    }),
  });
}

export function readSkillResourceAt(params: unknown): JsonObject {
  const uri = readUriAskedFor(params);
  const skill = findSkillAt(uri);
  if (!skill) throw new Error(`${uri} is no resource of this server`);
  return markResultComplete({ contents: [{ uri: describeSkillUri(skill), mimeType: SKILL_MIME_TYPE, text: skill.text }] });
}

export function listSkillUris(): string[] {
  return SKILLS.map(describeSkillUri);
}
