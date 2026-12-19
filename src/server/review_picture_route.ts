// GET /api/review/picture: one side of a picture a review changes, as bytes for an <img>.

import type { IncomingMessage, ServerResponse } from "node:http";
import { readReviewPicture } from "../review/review_pictures.js";
import { UserError } from "../store/board_file.js";
import { sendPicture } from "./file_routes.js";

/** Answers a review's picture request; false when the request is for something else. */
export function answerReviewPictureRequest(repoPath: string, request: IncomingMessage, response: ServerResponse, url: URL): boolean {
  if (request.method !== "GET" || url.pathname !== "/api/review/picture") return false;
  const path = url.searchParams.get("path") ?? "";
  const side = url.searchParams.get("side") === "before" ? "before" : "after";
  try {
    const review = { repo: url.searchParams.get("repo") ?? ".", commit: url.searchParams.get("commit") };
    sendPicture(response, path, readReviewPicture(repoPath, review, path, side));
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    response.writeHead(error instanceof UserError ? 404 : 500, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    response.end(error instanceof UserError ? error.message : "internal error");
  }
  return true;
}
