import { buildApp } from "./app.js";

const port = Number(process.env.PORT ?? 8787);
const host =
  process.env.HOST ??
  (process.env.ALLOW_PRIVATE_TARGETS === "true" ? "127.0.0.1" : "0.0.0.0");

const { app } = await buildApp();
await app.listen({ port, host });
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void app.close().catch(() => {
      process.exitCode = 1;
    });
  });
}
