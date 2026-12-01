import "./theme.js";
import { getServerUrl } from "./server-config.js";

const field = document.querySelector<HTMLInputElement>("#server")!;
field.value = await getServerUrl();
document.querySelector("form")!.onsubmit = async (event) => {
  event.preventDefault();
  const url = new URL(field.value);
  if (!["http:", "https:"].includes(url.protocol)) return;
  await chrome.storage.local.set({ server: url.origin });
  document.querySelector("[role=status]")!.textContent = "Saved";
};
export {};
