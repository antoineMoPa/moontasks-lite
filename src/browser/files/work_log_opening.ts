// The palette's `wl` / `work log` and Tools › Work Log (classic moon's open_work_log): the
// server makes `.moontasks/work-log.org` when the project has none and dates the entry, then the
// file's tab opens (or comes forward) with the entry typed in above `#now#`.

import { api } from "../api_client.js";
import { showError } from "../dom_helpers.js";
import { openFileInTab } from "./file_opening.js";

export function openWorkLogAtNewEntry(): void {
  api.openWorkLog().then(({ path, stamp }) => openFileInTab(path, undefined, stamp), (error: unknown) =>
    showError(new Error(`could not open the work log: ${error instanceof Error ? error.message : String(error)}`)));
}
