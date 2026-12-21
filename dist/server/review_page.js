// A review opened from a card: its commit message, its pull request, and the change itself -
// the commit it names, or else the repo's working tree against HEAD.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { UserError } from "../store/board_file.js";
import { listReviews } from "../store/reviews.js";
const DIFF_LIMIT_BYTES = 2 * 1024 * 1024;
const UNTRACKED_FILE_LIMIT_BYTES = 200 * 1024;
export function renderReviewPage(repoPath, status, fileName) {
    const review = listReviews(repoPath).find((candidate) => candidate.status === status && candidate.fileName === fileName);
    if (!review)
        throw new UserError("no such review");
    const reviewRepo = resolve(repoPath, review.repo ?? ".");
    if (relative(repoPath, reviewRepo).startsWith(".."))
        throw new UserError("the review's repo is outside the board");
    const prUrl = review.pr ? findPullRequestUrl(reviewRepo, review.pr) : null;
    const diff = readReviewDiff(reviewRepo, review);
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(review.subject)}</title>
<style>
body{margin:0;background:#0f1115;color:#e6e8ee;font:14px/1.5 -apple-system,system-ui,sans-serif}
main{max-width:1100px;margin:0 auto;padding:24px}
h1{font-size:20px;margin:0 0 6px}.meta{color:#8b93a5;font-size:13px;display:flex;gap:14px;flex-wrap:wrap}
a{color:#7aa2ff}.status{padding:0 8px;border-radius:9px;background:#1f2430}
.body{white-space:pre-wrap;background:#171a21;border:1px solid #2a2f3a;border-radius:8px;padding:12px 14px;margin:14px 0}
pre{background:#0b0d12;border:1px solid #2a2f3a;border-radius:8px;padding:12px;overflow:auto;font:12.5px/1.5 ui-monospace,Menlo,monospace}
.add{color:#5ccf8a}.del{color:#ff7b7b}.hunk{color:#7aa2ff}.file{color:#f0b35a;font-weight:600}
</style></head><body><main>
<h1>${escapeHtml(review.subject)}</h1>
<div class="meta"><span class="status">${escapeHtml(review.status)}</span><span>${escapeHtml(review.repo ?? ".")}</span>
${review.branch ? `<span>branch ${escapeHtml(review.branch)}</span>` : ""}
${review.commit ? `<span>commit ${escapeHtml(review.commit)}</span>` : "<span>working tree</span>"}
${prUrl ? `<a href="${escapeHtml(prUrl)}" target="_blank">PR ${escapeHtml(review.pr)}</a>` : review.pr ? `<span>PR ${escapeHtml(review.pr)}</span>` : ""}</div>
<div class="body">${escapeHtml(review.body)}</div>
<pre>${colorDiff(diff)}</pre>
</main></body></html>`;
}
function readReviewDiff(reviewRepo, review) {
    const git = (args) => execFileSync("git", ["-C", reviewRepo, ...args], { encoding: "utf8", maxBuffer: DIFF_LIMIT_BYTES, stdio: ["ignore", "pipe", "ignore"] });
    try {
        if (review.commit)
            return git(["show", "--stat", "--patch", "--format=fuller", review.commit]);
        const tracked = git(["diff", "--stat", "--patch", "HEAD"]);
        const untracked = git(["ls-files", "--others", "--exclude-standard"]).split("\n").filter(Boolean);
        const shown = untracked.map((path) => describeUntrackedFile(reviewRepo, path)).join("");
        return `${tracked}${untracked.length ? `\n${untracked.length} new file(s):\n${shown}` : ""}` || "No changes.";
    }
    catch (error) {
        return `git could not read this change: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
    }
}
function describeUntrackedFile(reviewRepo, path) {
    const full = join(reviewRepo, path);
    if (!existsSync(full) || !statSync(full).isFile())
        return "";
    const size = statSync(full).size;
    if (size > UNTRACKED_FILE_LIMIT_BYTES)
        return `\n+++ ${path} (new, ${Math.round(size / 1024)} KB, not shown)\n`;
    const text = readFileSync(full, "utf8");
    if (text.includes("\u0000"))
        return `\n+++ ${path} (new, binary)\n`;
    return `\n+++ ${path} (new)\n${text.split("\n").map((line) => `+${line}`).join("\n")}\n`;
}
/** A GitHub pull request URL from the repo's origin remote, or null for other hosts. */
function findPullRequestUrl(reviewRepo, pr) {
    try {
        const remote = execFileSync("git", ["-C", reviewRepo, "remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
        const match = /github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/.exec(remote);
        return match ? `https://github.com/${match[1]}/${match[2]}/pull/${encodeURIComponent(pr)}` : null;
    }
    catch {
        return null;
    }
}
function colorDiff(diff) {
    return diff
        .split("\n")
        .map((line) => {
        const safe = escapeHtml(line);
        if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git"))
            return `<span class="file">${safe}</span>`;
        if (line.startsWith("@@"))
            return `<span class="hunk">${safe}</span>`;
        if (line.startsWith("+"))
            return `<span class="add">${safe}</span>`;
        if (line.startsWith("-"))
            return `<span class="del">${safe}</span>`;
        return safe;
    })
        .join("\n");
}
function escapeHtml(text) {
    return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}
