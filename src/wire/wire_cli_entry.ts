// Where cli.ts hands `wire …` and `agent …`: the help, the command, and what it printed.

import { describeAgentHelp, describeWireHelp, parseAgentCommand, parseWireCommand, postWireCommand, runAgentCommand, TASK_DIR_ENV } from "./wire_cli.js";

/** `words` starts with `wire` or `agent`. The repo is looked up only by `agent`. */
export async function runWireOrAgentCommand(words: string[], asksForHelp: boolean, findRepoPath: () => string): Promise<void> {
  const [program, ...args] = words;
  if (program === "wire") {
    const command = parseWireCommand(args, asksForHelp);
    if (command.kind === "help") return void process.stdout.write(`${describeWireHelp()}\n`);
    process.stdout.write(await postWireCommand(command.tags, command.message, process.env[TASK_DIR_ENV] || undefined));
    return;
  }
  const command = parseAgentCommand(args, asksForHelp);
  if (command.kind === "help") return void process.stdout.write(`${describeAgentHelp()}\n`);
  process.stdout.write(await runAgentCommand(command, findRepoPath()));
}
