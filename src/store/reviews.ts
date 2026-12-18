// Review requests: `.moontasks/reviews/<status>/<name>.md`, the folder being the status.

import { existsSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import type { ReviewView } from "../board_types.js";
import { findTasksRoot, UserError } from "./board_file.js";

export interface StoredReview extends ReviewView {
  task: string;
  /** Its place among its task's reviews (`order:`), when it names one. */
  order?: number;
  /** The commit message the person will use: everything after the front matter. */
  body: string;
}

/** Every review file of every status folder, parsed. Files that name no task are skipped. */
export function listReviews(repoPath: string): StoredReview[] {
  const reviewsRoot = join(findTasksRoot(repoPath), "reviews");
  if (!existsSync(reviewsRoot)) return [];
  const reviews: StoredReview[] = [];
  for (const status of readdirSync(reviewsRoot, { withFileTypes: true })) {
    if (!status.isDirectory()) continue;
    for (const file of readdirSync(join(reviewsRoot, status.name))) {
      if (!file.endsWith(".md")) continue;
      const parsed = parseReviewFile(readFileSync(join(reviewsRoot, status.name, file), "utf8"));
      if (!parsed.fields.task) continue;
      reviews.push({
        fileName: file,
        status: status.name,
        task: parsed.fields.task,
        subject: parsed.subject || file.replace(/\.md$/, ""),
        ...(parsed.fields.repo ? { repo: parsed.fields.repo } : {}),
        ...(parsed.fields.branch ? { branch: parsed.fields.branch } : {}),
        ...(parsed.fields.pr ? { pr: parsed.fields.pr } : {}),
        ...(parsed.fields.commit ? { commit: parsed.fields.commit } : {}),
        ...(Number.isFinite(Number(parsed.fields.order)) && parsed.fields.order ? { order: Number(parsed.fields.order) } : {}),
        body: parsed.body,
      });
    }
  }
  return reviews;
}

/** Front matter fields (`key: value`, comments after `#` dropped) and the body's first line. */
export function parseReviewFile(text: string): { fields: Record<string, string>; subject: string; body: string } {
  const fields: Record<string, string> = {};
  const lines = text.split("\n");
  let bodyStart = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if (end > 0) {
      for (const line of lines.slice(1, end)) {
        const match = /^([A-Za-z_]+):\s*(.*?)\s*(#.*)?$/.exec(line);
        if (match?.[1] && match[2]) fields[match[1]] = match[2];
      }
      bodyStart = end + 1;
    }
  }
  const subject = lines.slice(bodyStart).find((line) => line.trim())?.trim() ?? "";
  return { fields, subject, body: lines.slice(bodyStart).join("\n").trim() };
}

/** moon's × on a review row: the review file goes. Names are checked to stay in their folder. */
export function dismissReviewFile(repoPath: string, status: string, fileName: string): void {
  const safe = /^[^/\\]+$/;
  if (!safe.test(status) || !safe.test(fileName) || status.startsWith(".") || !fileName.endsWith(".md")) {
    throw new UserError("no such review");
  }
  const path = join(findTasksRoot(repoPath), "reviews", status, fileName);
  if (!existsSync(path)) throw new UserError("that review is gone");
  unlinkSync(path);
}
