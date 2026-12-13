const themeKey = "reprobox.theme";
const root = document.documentElement;
root.classList.toggle(
  "dark",
  (localStorage.getItem(themeKey) ??
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) ===
    "dark",
);
export function toggleTheme() {
  localStorage.setItem(
    themeKey,
    root.classList.toggle("dark") ? "dark" : "light",
  );
  void chrome.storage.local.set({ [themeKey]: localStorage.getItem(themeKey) });
}
if (localStorage.getItem(themeKey))
  void chrome.storage.local.set({ [themeKey]: localStorage.getItem(themeKey) });
