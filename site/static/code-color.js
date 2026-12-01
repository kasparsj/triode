const keywords = new Set(
  "as async await break case catch class const continue debugger default delete do else export extends false finally for from function get if import in instanceof let new null of return set static super switch this throw true try typeof undefined var void while with yield".split(" "),
);
const tokenPattern = /(?<comment>\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*)|(?<string>"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|`(?:\\[\s\S]|[^`\\])*`?)|(?<tag><\/?[A-Z_$][\w$.:\-]*)|(?<number>0(?:x[\da-f]+|b[01]+|o[0-7]+)n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:e[+-]?[\d_]+)?n?)|(?<word>[\p{ID_Start}$_][\p{ID_Continue}$]*(?:-[\p{ID_Continue}]+)*)|[{}>]/giu;

export function colorCode(element, source) {
  const fragment = document.createDocumentFragment();
  let written = 0;
  let braces = 0;
  const tags = [];
  for (const match of source.matchAll(tokenPattern)) {
    const [text] = match;
    const { comment, string, tag, number, word } = match.groups;
    const inTag = tags.at(-1) === braces;
    let style;
    if (tag) {
      tags.push(braces);
      style = "tag";
    } else if (text === "}") {
      if (inTag) tags.pop();
      braces = Math.max(0, braces - 1);
    } else if (text === "{") {
      braces++;
    } else if (text === ">" && inTag) {
      tags.pop();
    } else if (comment || string || number) {
      style = comment ? "comment" : string ? "string" : "number";
    } else if (word && (inTag || keywords.has(word))) {
      style = inTag ? "attribute" : "keyword";
    }

    if (!style) continue;
    const token = document.createElement("span");
    token.className = "code-" + style;
    token.textContent = text;
    fragment.append(source.slice(written, match.index), token);
    written = match.index + text.length;
  }
  fragment.append(source.slice(written));
  element.replaceChildren(fragment);
}
