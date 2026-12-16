import Fastify from "fastify";
import serve from "@fastify/static";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const variants = ["buggy", "fixed", "drifted"] as const;
const chosen = process.env.VARIANT;
if (chosen && !variants.some((v) => v === chosen))
  throw new Error("Unknown VARIANT");
const servers = [];
function couponCatalog(state: string) {
  return new Map([
    ["SAVE2", { discountCents: 200, expiresAt: Infinity }],
    [
      "EXPIRED",
      {
        discountCents: 200,
        expiresAt: state === "valid" ? Infinity : Date.UTC(2025, 0, 1),
      },
    ],
  ]);
}
for (const [i, variant] of variants.entries()) {
  if (chosen && chosen !== variant) continue;
  const build = variant === "drifted" ? "fixed" : variant;
  const dist = fileURLToPath(new URL(`../dist/${build}/`, import.meta.url));
  const template = await readFile(dist + "index.html", "utf8");
  const app = Fastify();
  servers.push(app);
  let coupons = couponCatalog(process.env.COUPON_STATE ?? "expired");
  await app.register(serve, { root: dist, prefix: "/assets/", serve: false });
  app.get<{ Params: { file: string } }>("/assets/:file", (req, reply) =>
    reply.sendFile(req.params.file, dist + "assets/"),
  );
  app.post<{ Body: { couponState?: "valid" | "expired" } | undefined }>(
    "/__reset",
    (req) => {
      const couponState =
        req.body?.couponState ?? process.env.COUPON_STATE ?? "expired";
      coupons = couponCatalog(couponState);
      return { couponState };
    },
  );
  app.get("/api/stock", () => ({ available: 12 }));
  app.post("/graphql", () => ({
    data: {
      products: [
        { name: "Field notebook", price: 18 },
        { name: "Graphite pencil", price: 6.5 },
        { name: "Canvas pouch", price: 14 },
      ],
    },
  }));
  app.get("/api/orders", () => [
    { id: 101, placed: "2025-09-12", name: "Graphite pencil", cents: 650 },
    { id: 102, placed: "2025-12-31", name: "Canvas pouch", cents: 1400 },
    { id: 103, placed: "2026-01-02", name: "Field notebook", cents: 1800 },
  ]);
  app.post<{ Body: { code?: string } }>("/api/coupons/apply", (req, reply) => {
    const code = req.body?.code;
    const coupon =
      typeof code === "string" && coupons.get(code.trim().toUpperCase());
    if (!coupon) return reply.code(404).send({ error: "UnknownCoupon" });
    if (coupon.expiresAt <= Date.now())
      return reply.code(500).send({ error: "NullDiscountCalculation" });
    return { discount: { discountCents: coupon.discountCents } };
  });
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
  console.log(variant + " " + (await app.listen({ host, port })));
}
