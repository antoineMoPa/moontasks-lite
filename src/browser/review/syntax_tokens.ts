// A small, language-agnostic highlighter for diff lines: comments, strings, numbers, keywords,
// types and calls, in moon's syntax inks. Lines are highlighted one at a time.

const KEYWORDS = new Set(
  ("as async await break case catch class const continue def default do else enum export extends false fn for from func " +
    "function if impl import in interface let loop match mod mut new nil null pub return self static struct super switch " +
    "this throw trait true try type typeof undefined use var void where while with yield").split(" "),
);

const TOKEN = /(\/\/.*$|#(?!\[).*$|\/\*.*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d[\d_.xXa-fA-F]*\b)|([A-Za-z_][A-Za-z0-9_]*)(\s*\()?|([{}()[\];:,.<>=&|!?+\-*/%]+)/g;

export function highlightCodeLine(text: string, target: HTMLElement): void {
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const index = match.index ?? 0;
    if (index > last) target.append(text.slice(last, index));
    const [whole, comment, string, number, word, call, punct] = match;
    let kind: string | null = null;
    let shown = whole;
    if (comment) kind = "t-comment";
    else if (string) kind = "t-string";
    else if (number) kind = "t-number";
    else if (word) {
      shown = word;
      kind = KEYWORDS.has(word) ? "t-keyword" : /^[A-Z]/.test(word) ? "t-type" : call ? "t-function" : null;
    } else if (punct) kind = "t-punct";
    appendToken(target, shown, kind);
    if (word && call) target.append(call);
    last = index + whole.length;
  }
  if (last < text.length) target.append(text.slice(last));
}

function appendToken(target: HTMLElement, text: string, kind: string | null): void {
  if (!kind) {
    target.append(text);
    return;
  }
  const span = document.createElement("span");
  span.className = kind;
  span.textContent = text;
  target.append(span);
}
