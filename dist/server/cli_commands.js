// The first word of `moontasks-lite <command>`: every command the CLI knows.
export var CliCommand;
(function (CliCommand) {
    CliCommand["Wire"] = "wire";
    CliCommand["Agent"] = "agent";
    CliCommand["Mcp"] = "mcp";
    CliCommand["Edit"] = "edit";
    CliCommand["Open"] = "open";
    CliCommand["Help"] = "help";
    CliCommand["Tasks"] = "tasks";
    CliCommand["Stop"] = "stop";
    CliCommand["Restart"] = "restart";
})(CliCommand || (CliCommand = {}));
/** `tasks <subcommand>`. */
export var TasksSubcommand;
(function (TasksSubcommand) {
    TasksSubcommand["New"] = "new";
    TasksSubcommand["List"] = "list";
})(TasksSubcommand || (TasksSubcommand = {}));
const CLI_COMMANDS = new Set(Object.values(CliCommand));
const TASKS_SUBCOMMANDS = new Set(Object.values(TasksSubcommand));
/** The command `word` names; null for none or a word the CLI does not know. */
export function readCliCommand(word) {
    return word !== undefined && CLI_COMMANDS.has(word) ? word : null;
}
export function readTasksSubcommand(word) {
    return word !== undefined && TASKS_SUBCOMMANDS.has(word) ? word : null;
}
