import type { LanguageFn } from "highlight.js";

const sculta: LanguageFn = h => ({
  name: "Sculta",
  contains: [
    h.HASH_COMMENT_MODE, h.C_LINE_COMMENT_MODE, h.QUOTE_STRING_MODE,
    h.C_NUMBER_MODE, { scope: "built_in", match: /\b[a-zA-Z_]\w*(?=\s*\()/ },
    { scope: "keyword", match: /\b(?:for|in|if|else|true|false|let)\b/ },
  ],
});
export default sculta;
