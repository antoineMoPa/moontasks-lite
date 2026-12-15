// What the Wire tab's composer says, as moon's BroadcastComposer words it (src/native/wire.rs).

export interface WireToldResult {
  told: string[];
  untold: string[];
}

/** Who the line goes to; `null` until the first count is in. */
export function describeRecipients(workingAgents: number | null): string {
  if (workingAgents === null) return "working agents";
  if (workingAgents === 0) return "no agent is working";
  if (workingAgents === 1) return "1 working agent";
  return `${workingAgents} working agents`;
}

/** Whether the line as typed can be sent right now. */
export function canSendDraft(draft: string, sending: boolean, workingAgents: number | null): boolean {
  return !sending && draft.trim() !== "" && workingAgents !== 0;
}

/** moon writes this in its Messages: `you → @a, @b: line`, and names who it did not reach. */
export function describeSentLine(told: WireToldResult, sent: string): string {
  const handles = told.told.map((handle) => `@${handle}`).join(", ");
  const said = `you → ${handles}: ${sent}`;
  return told.untold.length ? `${said} - the line did not reach ${told.untold.join("; ")}` : said;
}
