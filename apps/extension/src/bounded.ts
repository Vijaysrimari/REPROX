export async function boundedText(
  stream: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<string | null> {
  if (!stream) return null;
  const reader = stream.getReader(),
    decoder = new TextDecoder();
  let length = 0,
    body = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return body + decoder.decode();
      length += chunk.value.byteLength;
      if (length > limit) {
        void reader.cancel().catch(() => {});
        return null;
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}
