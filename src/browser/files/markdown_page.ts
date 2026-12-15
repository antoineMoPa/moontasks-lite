// The rendered page a markdown file opens on (moon's markdown_page.rs): the tab's text,
// unsaved edits included, rendered by marked and sanitized by DOMPurify before it touches the
// page. Pictures of the repo come through /api/files/raw; links to repo files open in a tab.

import DOMPurify from "dompurify";
import { Marked } from "marked";
import { hasUrlScheme, resolvePathBesideFile } from "../../files/file_names.js";

const markdownParser = new Marked({ gfm: true, breaks: false });

/** The page's HTML, safe to put in the document: no script, no handler, no style, no form. */
export function renderSanitizedMarkdown(markdownText: string): string {
  const raw = markdownParser.parse(markdownText, { async: false });
  return DOMPurify.sanitize(raw, {
    FORBID_TAGS: ["style", "form", "button", "textarea", "select", "iframe", "object", "embed"],
    FORBID_ATTR: ["style", "srcset"],
    ALLOW_DATA_ATTR: false,
  });
}

/** A path written in the text, without its `#fragment` or `?query`, decoded as markdown writes it. */
function readWrittenPath(written: string): string {
  const cut = written.split(/[#?]/)[0] ?? "";
  try {
    return decodeURIComponent(cut);
  } catch {
    return cut;
  }
}

export function describePictureUrl(repoPath: string): string {
  return `/api/files/raw?path=${encodeURIComponent(repoPath)}`;
}

/**
 * Fill `page` with the rendered markdown of `filePath`. Pictures and links written as paths
 * are read against the file's folder; `openRepoFile` opens a linked repo file in a tab.
 */
export function fillMarkdownPage(page: HTMLElement, filePath: string, markdownText: string, openRepoFile: (path: string) => void): void {
  const scroll = page.scrollTop;
  const main = document.createElement("main");
  main.innerHTML = renderSanitizedMarkdown(markdownText);
  for (const picture of main.querySelectorAll("img")) {
    const written = picture.getAttribute("src") ?? "";
    if (!written || hasUrlScheme(written)) continue;
    const path = resolvePathBesideFile(filePath, readWrittenPath(written));
    if (path) picture.src = describePictureUrl(path);
    else picture.removeAttribute("src");
  }
  for (const link of main.querySelectorAll("a")) {
    const written = link.getAttribute("href") ?? "";
    if (!written || written.startsWith("#")) continue;
    if (hasUrlScheme(written)) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      continue;
    }
    const path = resolvePathBesideFile(filePath, readWrittenPath(written));
    if (!path) continue;
    link.title = path;
    link.addEventListener("click", (event) => {
      event.preventDefault();
      openRepoFile(path);
    });
  }
  page.replaceChildren(main);
  page.scrollTop = scroll;
}
