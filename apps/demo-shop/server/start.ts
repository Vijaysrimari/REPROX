import Fastify from "fastify";
import serve from "@fastify/static";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const variants = ["buggy", "fixed", "drifted"] as const;
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const template = await readFile(dist + "index.html", "utf8");
const chosen = process.env.VARIANT;
if (chosen && !variants.some((v) => v === chosen))
  throw new Error("Unknown VARIANT");
const servers = [];
for (const [i, variant] of variants.entries()) {
  if (chosen && chosen !== variant) continue;
  const app = Fastify();
  servers.push(app);
  let couponState = process.env.COUPON_STATE ?? "expired";
  await app.register(serve, { root: dist, prefix: "/assets/", serve: false });
  app.get<{ Params: { file: string } }>("/assets/:file", (req, reply) =>
    reply.sendFile(req.params.file, dist + "assets/"),
  );
  app.post<{ Body: { couponState?: "valid" | "expired" } | undefined }>(
    "/__reset",
    (req) => {
      couponState =
        req.body?.couponState ?? process.env.COUPON_STATE ?? "expired";
      return { couponState };
    },
  );
  app.get("/api/stock", () => ({ available: 12 }));
  app.post("/graphql", () => ({
    data: { products: [{ name: "Field notebook", price: 18 }] },
  }));
  app.post("/api/coupons/apply", (_req, reply) =>
    couponState === "expired"
      ? reply.code(500).send({ error: "NullDiscountCalculation" })
      : { discount: { discountCents: 200 } },
  );
  app.get<{ Querystring: { auth?: string } }>("/*", (req, reply) =>
    req.query.auth === "required"
      ? reply.redirect("/login")
      : reply
          .type("text/html")
          .send(
            template.replace(
              "<html lang",
              '<html data-variant="' + variant + '" lang',
            ),
          ),
  );
  const host = chosen ? (process.env.HOST ?? "127.0.0.1") : "127.0.0.1";
  const port = chosen ? Number(process.env.PORT) || 4000 + i : 4000 + i;
  console.log(
    variant + " " + (await app.listen({ host, port })),
  );
}
