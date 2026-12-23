// The Project menu's API: the repo's targets and the window's color (GET, PUT), and running
// one command of a target in the Build terminal. The browser names the target and the command;
// the line of shell stays in the repo's file and never travels (moon's ProjectRunRequest).
import { PROJECT_COMMANDS } from "../board_types.js";
import { UserError } from "../store/board_file.js";
import { cleanTypedTargets, describeTargetLine, readProjectFile, writeProjectTargets } from "./project_file.js";
import { isWorkspaceColor, readWorkspaceColor, writeWorkspaceColor } from "./workspace_colors.js";
/** The ⌃C that stops what the Build terminal still runs has this long before the next line. */
const INTERRUPT_SETTLE_MS = 150;
export function readProjectSettings(repoPath) {
    const file = readProjectFile(repoPath);
    return { targets: file.targets, workspaceColor: readWorkspaceColor(repoPath), fileProblem: file.problem };
}
function isProjectCommand(value) {
    return typeof value === "string" && PROJECT_COMMANDS.includes(value);
}
/** moon's one "Build terminal" per repo: every build and run is typed into the same shell.
 * Kept out of the routes, which are built again for each request. */
const buildTerminalIds = new Map();
export function buildProjectRoutes(repoPath, runs, ptys) {
    /** Types `line` into the Build terminal, starting one when there is none; stops what it still ran. */
    const typeIntoBuildTerminal = async (line) => {
        const knownId = buildTerminalIds.get(repoPath);
        const live = knownId ? ptys.findSession(knownId) : undefined;
        if (live?.isRunning) {
            live.writeInput("\x03");
            setTimeout(() => live.writeInput(`${line}\r`), INTERRUPT_SETTLE_MS);
            return { terminalId: live.id };
        }
        const { terminalId } = await runs.startRepoShell(".");
        buildTerminalIds.set(repoPath, terminalId);
        ptys.findSession(terminalId)?.typeTextWhenInputReady(`${line}\r`);
        return { terminalId };
    };
    return [
        ["GET", /^\/api\/project$/, () => readProjectSettings(repoPath)],
        ["PUT", /^\/api\/project\/targets$/, (_, body) => {
                writeProjectTargets(repoPath, cleanTypedTargets(body.targets));
                return readProjectSettings(repoPath);
            }],
        ["PUT", /^\/api\/project\/color$/, (_, body) => {
                if (!isWorkspaceColor(body.color))
                    throw new UserError("not a workspace color");
                writeWorkspaceColor(repoPath, body.color);
                return readProjectSettings(repoPath);
            }],
        ["POST", /^\/api\/project\/run$/, (_, body) => {
                if (!isProjectCommand(body.which))
                    throw new UserError("which must be build, run or build-and-run");
                const target = readProjectFile(repoPath).targets.find((candidate) => candidate.name === body.target);
                if (!target)
                    throw new UserError(`this project has no target called ${String(body.target)}`);
                const line = describeTargetLine(target, body.which);
                if (!line)
                    throw new UserError(`${target.name} has no ${body.which.replaceAll("-", " ")} command`);
                return typeIntoBuildTerminal(line);
            }],
    ];
}
