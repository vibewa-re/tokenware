import { expect, test } from "bun:test";
import { modelName } from "./models.js";

test.each([
  ["claude-opus-5-5", "claude-opus-5-5"],
  ["zai-glm-5-3-flash::mistral", "zai-glm-5-3-flash"],
  ["Qwen4-35B-A3B (vLLM, 2 GPU)::custom", "Qwen4-35B-A3B (vLLM, 2 GPU)"],
  ["ft:gpt-4o-mini:acme-corp::openai", "ft:gpt-4o-mini:acme-corp"],
  ["openrouter/anthropic/claude-sonnet-5.5", "claude-sonnet-5.5"],
  ["my-deployment", "my-deployment"],
])("names %s", (key, name) => {
  expect(modelName(key)).toBe(name);
});

test.each([
  "/home/jane/models/llama-3.gguf",
  "C:\\Users\\Jane Doe\\models\\llama-3.gguf",
  "~/models/llama-3.gguf",
  "/home/jane/models/llama-3.gguf/",
])("drops the folders from %s", (key) => {
  expect(modelName(key)).toBe("llama-3.gguf");
});

test.each(["", "::openai", "/"])("names a model without a name: %p", (key) => {
  expect(modelName(key)).toBe("unknown");
});
