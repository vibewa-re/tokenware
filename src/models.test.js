import { expect, test } from "bun:test";
import { publicModel } from "./models.js";

test.each([
  ["claude-opus-5-5", "claude-opus-5-5"],
  ["gpt-5-3-codex::github-copilot", "gpt-5-3-codex"],
  ["openrouter/anthropic/claude-sonnet-5.5", "claude-sonnet-5.5"],
  ["o4-mini", "o4-mini"],
  ["Qwen3:8b", "qwen3:8b"],
])("keeps public model %s", (key, id) => {
  expect(publicModel(key)).toBe(id);
});

test.each([
  "ft:gpt-4o-mini:acme-corp:jane:abc123",
  "/home/jane/models/llama-3.gguf",
  "C:\\Users\\jane\\models\\llama-3.gguf",
  "~/models/llama-3.gguf",
  "jane@example.com",
  "claude jane@example.com",
  "gptjane",
  "janes-deployment",
  "",
])("hides private model %s", (key) => {
  expect(publicModel(key)).toBe("other");
});

test("drops the owner from a hosted model", () => {
  expect(publicModel("jane/llama-3-8b")).toBe("llama-3-8b");
});
