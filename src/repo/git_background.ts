// git, off the server's thread: a repo with many submodules takes git seconds, and the server
// answers the other requests meanwhile.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
/** How many repos or reviews are read at once: a workspace of dozens does not start them all together. */
const READ_AT_ONCE = 4;

export async function runGitInBackground(repoPath: string, args: string[], maxBuffer = 16 * 1024 * 1024): Promise<string> {
  const { stdout } = await execFileAsync("git", ["-C", repoPath, ...args], { encoding: "utf8", maxBuffer });
  return stdout;
}

/** Read every item, READ_AT_ONCE at a time; the answers keep the items' order. */
export async function readFewAtOnce<Item, Answer>(items: Item[], read: (item: Item) => Promise<Answer>): Promise<Answer[]> {
  const answers: Answer[] = [];
  let next = 0;
  const readWaitingItems = async () => {
    while (next < items.length) {
      const index = next++;
      answers[index] = await read(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: READ_AT_ONCE }, readWaitingItems));
  return answers;
}
