import { computeAccessibleName, getRole } from "dom-accessibility-api";
import type { ReproBundle } from "../../../packages/shared/src/schema.js";
type Locator = ReproBundle["actions"][number]["locators"][number];
const text = (node: Element) =>
  node.textContent?.trim().replace(/\s+/g, " ").slice(0, 60) ?? "";
export function identify(el: Element) {
  const root = el.getRootNode() as Document | ShadowRoot,
    tag = el.tagName.toLowerCase();
  const result: Locator[] = [];
  const unique = (selector: string) =>
    root.querySelectorAll(selector).length === 1;
  for (const attr of ["data-testid", "data-test", "data-cy", "data-qa"]) {
    const v = el.getAttribute(attr);
    if (v && unique("[" + attr + "=" + CSS.escape(v) + "]")) {
      result.push(
        attr === "data-testid"
          ? { strategy: "testid", value: v }
          : { strategy: "css", value: "[" + attr + "=" + CSS.escape(v) + "]" },
      );
      break;
    }
  }
  const role = getRole(el) ?? "",
    name = computeAccessibleName(el);
  if (
    role &&
    [...root.querySelectorAll("*")].filter(
      (n) => getRole(n) === role && computeAccessibleName(n) === name,
    ).length === 1
  )
    result.push({ strategy: "role", role, name });
  if (
    el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement
  ) {
    const label = el.labels?.[0];
    if (
      label &&
      text(label) &&
      [...root.querySelectorAll("label")].filter((n) => text(n) === text(label))
        .length === 1
    )
      result.push({ strategy: "label", value: text(label) });
  }
  const placeholder = el.getAttribute("placeholder");
  if (placeholder && unique("[placeholder=" + CSS.escape(placeholder) + "]"))
    result.push({ strategy: "placeholder", value: placeholder });
  if (
    el.id &&
    !/:r\w+:|[a-f\d]{8,}|\d{4}/i.test(el.id) &&
    unique("#" + CSS.escape(el.id))
  )
    result.push({ strategy: "id", value: el.id });
  const visible = text(el);
  if (
    visible &&
    [...root.querySelectorAll(tag)].filter((n) => text(n) === visible)
      .length === 1
  )
    result.push({ strategy: "text", tag, value: visible });
  let css = tag,
    node = el;
  for (let i = 0; i < 4; i++) {
    if (unique(css)) {
      result.push({ strategy: "css", value: css });
      break;
    }
    const parent = node.parentElement;
    if (!parent) break;
    const parts = css.split(" > ");
    parts[0] += ":nth-child(" + ([...parent.children].indexOf(node) + 1) + ")";
    css = parent.tagName.toLowerCase() + " > " + parts.join(" > ");
    node = parent;
  }
  return {
    locators: result.slice(0, 5),
    fingerprint: { tag, text: visible, role },
  };
}
