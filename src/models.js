/** The name to store and show for a toktrack model key. */
export function modelName(key) {
  const name = key.split("::")[0]; // toktrack appends "::provider" for some sources
  // "openrouter/anthropic/claude-…" is the model claude-…. Local models can be
  // file paths, whose folders say whose machine it is.
  return name.split(/[\\/]/).findLast((part) => part.trim())?.trim() ?? "unknown";
}
