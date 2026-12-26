// Model ids are published, and private ones can carry names: fine-tunes include
// the organisation, local models a file path, Azure deployments whatever someone
// typed. Only ids from a known public family are kept.

const FAMILY =
  /^(?:claude|gpt|chatgpt|codex|o\d|gemini|gemma|grok|qwen|qwq|deepseek|llama|codellama|mistral|mixtral|ministral|magistral|codestral|devstral|kimi|glm|minimax|nemotron|phi|composer)(?![a-z])/;

/** The id to store and show for a toktrack model key, or "other". */
export function publicModel(key) {
  const id = key
    .toLowerCase()
    .split("::")[0] // toktrack appends "::provider" for some sources
    .replace(/^(?:[a-z0-9._-]+\/)+/, ""); // "openrouter/anthropic/claude-…"
  return id.length <= 64 && /^[a-z0-9.:-]+$/.test(id) && FAMILY.test(id) ? id : "other";
}
