// The first word of `moontasks-lite <command>`: every command the CLI knows.

export enum CliCommand {
  Wire = "wire",
  Agent = "agent",
  Mcp = "mcp",
  Edit = "edit",
  Open = "open",
  Help = "help",
  Tasks = "tasks",
  Stop = "stop",
  Restart = "restart",
}

/** `tasks <subcommand>`. */
export enum TasksSubcommand {
  New = "new",
  List = "list",
}

const CLI_COMMANDS = new Set<string>(Object.values(CliCommand));
const TASKS_SUBCOMMANDS = new Set<string>(Object.values(TasksSubcommand));

/** The command `word` names; null for none or a word the CLI does not know. */
export function readCliCommand(word: string | undefined): CliCommand | null {
  return word !== undefined && CLI_COMMANDS.has(word) ? (word as CliCommand) : null;
}

export function readTasksSubcommand(word: string | undefined): TasksSubcommand | null {
  return word !== undefined && TASKS_SUBCOMMANDS.has(word) ? (word as TasksSubcommand) : null;
}
