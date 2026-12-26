const { invoke } = window.__TAURI__.core;

const form = document.querySelector("form");
const url = document.querySelector("#url");
const token = document.querySelector("#token");
const button = document.querySelector("button");
const status = document.querySelector("p");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = "Pushing…";
  try {
    const days = await invoke("save", { url: url.value, token: token.value });
    status.textContent = `Pushed ${days} ${days === 1 ? "day" : "days"} of usage.`;
  } catch (error) {
    status.textContent = error;
  }
  button.disabled = false;
});

try {
  const saved = await invoke("settings");
  url.value = saved.url ?? "";
  token.value = saved.token ?? "";
} catch (error) {
  status.textContent = error;
}
