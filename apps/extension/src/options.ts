import "./theme.js";
import { getServerUrl } from "./server-config.js";

const field = document.querySelector<HTMLInputElement>("#server")!;
const save = document.querySelector<HTMLButtonElement>("form button")!;
const status = document.querySelector<HTMLElement>("[role=status]")!;

function busy(value: boolean) {
  field.disabled = save.disabled = value;
}

field.oninput = () => {
  status.textContent = "";
};
document.querySelector("form")!.onsubmit = async (event) => {
  event.preventDefault();
  if (field.disabled) return;
  const url = new URL(field.value);
  if (!["http:", "https:"].includes(url.protocol)) {
    status.textContent = "Enter an HTTP or HTTPS server address.";
    return;
  }
  busy(true);
  try {
    await chrome.storage.local.set({ server: url.origin });
    field.value = url.origin;
    status.textContent = "Saved";
  } catch {
    status.textContent = "Could not save the server address. Try again.";
  } finally {
    busy(false);
  }
};

try {
  field.value = await getServerUrl();
  status.textContent = "";
} catch {
  status.textContent =
    "Could not load the upload server. Enter its address below.";
} finally {
  busy(false);
}
export {};
