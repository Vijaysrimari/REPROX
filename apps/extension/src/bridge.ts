import { gcm } from "@noble/ciphers/aes";
function encode(data: Uint8Array) {
  let text = "";
  for (let i = 0; i < data.length; i += 4096)
    text += String.fromCharCode(...data.subarray(i, i + 4096));
  return btoa(text);
}
export function seal(key: Uint8Array, data: unknown) {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const bytes = new TextEncoder().encode(JSON.stringify(data));
  return encode(nonce) + "." + encode(gcm(key, nonce).encrypt(bytes));
}
export function openEvent(key: Uint8Array, input: string): unknown {
  const parts = input.split(".");
  if (parts.length !== 2 || parts[0].length !== 16)
    throw new Error("Invalid envelope");
  const [nonce, ciphertext] = parts.map((part) =>
    Uint8Array.from(atob(part), (c) => c.charCodeAt(0)),
  );
  return JSON.parse(
    new TextDecoder().decode(gcm(key, nonce).decrypt(ciphertext)),
  );
}
