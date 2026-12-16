import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  displayDate,
  money,
  rules,
  type Order,
  type CouponResult,
} from "./rules.js";
import "./style.css";

const variant = document.documentElement.dataset.variant;
const token =
  localStorage.getItem("sessionToken") ?? "fixture-session-only-reprobox";
localStorage.setItem("sessionToken", token);
function post(url: string, body: object) {
  return fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify(body),
  });
}
type Product = { name: string; price: number };

function localOrders(): Order[] {
  return JSON.parse(sessionStorage.getItem("shop.orders") ?? "[]");
}

function Orders() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [failed, setFailed] = useState(false);
  const [newest, setNewest] = useState(false);
  useEffect(() => {
    fetch("/api/orders")
      .then((r) => {
        if (!r.ok) throw new Error("Orders unavailable");
        return r.json();
      })
      .then((history: Order[]) => setOrders([...history, ...localOrders()]))
      .catch(() => setFailed(true));
  }, []);
  const rows = newest ? [...orders].sort(rules.newest) : orders;
  return (
    <>
      <h1>Order history</h1>
      <button
        onClick={() => setNewest(true)}
        disabled={!orders.length}
        aria-pressed={newest}
      >
        Newest first
      </button>
      {failed && <p role="alert">Couldn’t load orders.</p>}
      {rows.map((order, i) => (
        <article key={order.id}>
          <strong data-testid={i === 0 ? "first-order" : undefined}>
            Order #{order.id} · {displayDate(order.placed)}
          </strong>
          <div>
            {order.name} · {money(order.cents)}
          </div>
        </article>
      ))}
    </>
  );
}

function Shop() {
  const [path, setPath] = useState(location.pathname);
  const [query, search] = useState("");
  const [products, setProducts] = useState<Product[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [stock, setStock] = useState(0);
  const [selected, setSelected] = useState(0);
  const [item, setItem] = useState(0);
  const [line, setLine] = useState<{ qty: number; cents: number } | null>(null);
  const [zip, setZip] = useState("");
  const [shipping, setShipping] = useState<number | null>(null);
  const [receipt, setReceipt] = useState<CouponResult | null>(null);
  const [coupon, setCoupon] = useState("");
  const [message, setMessage] = useState("");
  const [placed, setPlaced] = useState(false);

  useEffect(() => {
    const onBack = () => setPath(location.pathname);
    addEventListener("popstate", onBack);
    const poll = () =>
      fetch("/api/stock?_t=" + Date.now())
        .then((r) => r.json())
        .then((data) => setStock(data.available))
        .catch(() => setStock(0));
    void poll();
    const timer = setInterval(poll, 5000);
    return () => {
      clearInterval(timer);
      removeEventListener("popstate", onBack);
    };
  }, []);
  useEffect(() => {
    let active = true;
    post("/graphql", {
      operationName: "ProductSearch",
      variables: { query: "" },
      query: "query ProductSearch { products { name price } }",
    })
      .then((r) => r.json())
      .then((data) => {
        if (active) setProducts(data.data.products);
      })
      .catch(() => {
        if (active) setLoadError(true);
      });
    return () => {
      active = false;
    };
  }, []);
  function go(next: string) {
    history.pushState(null, "", next);
    setPath(next);
    setMessage("");
  }
  async function apply() {
    const response = await post("/api/coupons/apply", {
      code: coupon,
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
    });
    setReceipt(await response.json());
  }
  const redemption = receipt ? rules.coupon(receipt) : null;
  const matches = products.filter((p) =>
    rules.searchKey(p.name).includes(rules.searchKey(query)),
  );
  const product = products[selected];
  const cart = products[item];
  const unitCents = cart ? Math.round(cart.price * 100) : 0;
  const total =
    (line?.cents ?? unitCents) - (redemption?.discount ?? 0) + (shipping ?? 0);
  function placeOrder() {
    if (placed || !cart || !Number.isSafeInteger(total) || shipping === null)
      return;
    const history = localOrders();
    const order = {
      id: 104 + history.length,
      placed: new Date().toISOString().slice(0, 10),
      name: cart.name,
      cents: total,
    };
    sessionStorage.setItem("shop.orders", JSON.stringify([...history, order]));
    setPlaced(true);
    setMessage("Order #" + order.id + " saved in this tab. No payment taken.");
  }
  if (path === "/login")
    return (
      <main>
        <h1>Sign in</h1>
        <label>
          Password
          <input type="password" />
        </label>
      </main>
    );
  return (
    <>
      <header>
        <a href="/">
          <strong>Field Supply</strong>
        </a>
        <nav>
          <a href="/scenarios">Scenarios</a>
          <button onClick={() => go("/orders")}>Orders</button>
          <button onClick={() => go("/cart")}>Cart</button>
        </nav>
      </header>
      <main>
        {path === "/orders" && <Orders />}
        {path === "/scenarios" && <Scenarios />}
        {loadError && (
          <p role="alert">Couldn’t load the catalog. Reload to try again.</p>
        )}
        {path === "/" && (
          <>
            <h1>Stationery</h1>
            <label>
              Search products
              <input
                type="search"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            {products.length > 0 && (
              <p data-testid="search-count">
                {matches.length} {matches.length === 1 ? "product" : "products"}
              </p>
            )}
            {matches.map((p) => (
              <article key={p.name}>
                <h2>{p.name}</h2>
                <strong>{money(Math.round(p.price * 100))}</strong>
                <button
                  data-testid={
                    "view-" +
                    (products.indexOf(p) === 0
                      ? "product"
                      : p.name.split(" ").at(-1))
                  }
                  onClick={() => {
                    setSelected(products.indexOf(p));
                    go("/product");
                  }}
                >
                  View {p.name.split(" ").at(-1)}
                </button>
              </article>
            ))}
          </>
        )}
        {path === "/product" && product && (
          <>
            <h1>{product.name}</h1>
            <p>
              {money(Math.round(product.price * 100))} · {stock} in stock
            </p>
            <button
              className="px-4"
              onClick={() => {
                setItem(selected);
                setPlaced(false);
                setLine(null);
                setReceipt(null);
                setCoupon("");
                setShipping(null);
                setZip("");
                go("/cart");
              }}
            >
              Add to cart
            </button>
          </>
        )}
        {(path === "/cart" || path === "/checkout") && cart && (
          <>
            <h1>{path === "/cart" ? "Your cart" : "Checkout"}</h1>
            <p>
              {cart.name} · {money(unitCents)}
            </p>
            <label>
              Quantity
              <select
                id="qty-12345"
                value={line?.qty ?? 1}
                onChange={(e) => {
                  const qty = Number(e.target.value);
                  setLine({ qty, cents: rules.lineTotal(unitCents, qty) });
                }}
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <h2 data-testid="total">Total: {money(total)}</h2>
            {path === "/cart" ? (
              <button onClick={() => go("/checkout")}>Checkout</button>
            ) : (
              <>
                <label>
                  Coupon
                  <input
                    value={coupon}
                    onChange={(e) => {
                      setCoupon(e.target.value);
                      setReceipt(null);
                      setMessage("");
                    }}
                  />
                </label>
                {variant === "drifted" ? (
                  <section>
                    <button onClick={apply}>Redeem voucher</button>
                  </section>
                ) : (
                  <button data-testid="apply" onClick={apply}>
                    Apply
                  </button>
                )}
                <p role="status">{message || redemption?.message}</p>
                <label>
                  Delivery address
                  <input placeholder="Street address" />
                </label>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const destination = rules.postalKey(zip);
                    setShipping(destination.startsWith("02") ? 450 : 800);
                  }}
                >
                  <label>
                    ZIP code
                    <input
                      inputMode="numeric"
                      pattern="[0-9]{5}"
                      required
                      value={zip}
                      onChange={(e) => {
                        setZip(e.target.value);
                        setShipping(null);
                      }}
                    />
                  </label>
                  <button type="submit">Estimate shipping</button>
                  {shipping !== null && (
                    <p data-testid="shipping">Shipping: {money(shipping)}</p>
                  )}
                </form>
                <button
                  disabled={
                    placed || shipping === null || !Number.isSafeInteger(total)
                  }
                  onClick={placeOrder}
                >
                  Place demo order
                </button>
              </>
            )}
          </>
        )}
      </main>
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Shop />);

function Scenarios() {
  const workflows = [
    [
      "Expired coupon",
      "/checkout",
      "Enter EXPIRED and click Apply. The patched checkout explains the expiry and stays open.",
    ],
    [
      "Quantity pricing",
      "/cart",
      "Change Quantity to 2. Two notebooks should cost $36.00.",
    ],
    [
      "Product search",
      "/",
      "Search for Field  notebook with two spaces between the words. The notebook should still appear.",
    ],
    [
      "Delivery estimate",
      "/checkout",
      "Enter ZIP code 02139 and click Estimate shipping. The local rate is $4.50.",
    ],
    [
      "Order history",
      "/orders",
      "Click Newest first. Order #103 from January 2026 should come before December 2025.",
    ],
  ];
  return (
    <>
      <h1>Shop scenarios</h1>
      <strong>
        {variant === "buggy"
          ? "Original"
          : variant === "fixed"
            ? "Patched"
            : "Locator drift"}{" "}
        build · {location.host}
      </strong>
      <p>
        Open a workflow, then choose Reload and record in ReproBox. For a wrong
        result without a crash, select Mark as wrong and click the incorrect
        text before stopping.
      </p>
      <div className="scenarios">
        {workflows.map(([title, path, instructions], i) => (
          <article key={title}>
            <small>0{i + 1}</small>
            <h2>{title}</h2>
            <p>{instructions}</p>
            {["4000", "4001"].includes(location.port) ? (
              <nav>
                <a
                  href={
                    location.protocol +
                    "//" +
                    location.hostname +
                    ":4000" +
                    path
                  }
                >
                  Buggy shop →
                </a>
                <a
                  href={
                    location.protocol +
                    "//" +
                    location.hostname +
                    ":4001" +
                    path
                  }
                >
                  Fixed shop →
                </a>
              </nav>
            ) : (
              <a href={path}>Open workflow →</a>
            )}
          </article>
        ))}
      </div>
    </>
  );
}
