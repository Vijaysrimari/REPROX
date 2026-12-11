import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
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
function Shop() {
  const [path, setPath] = useState(location.pathname);
  const [query, search] = useState("");
  const [product, setProduct] = useState("");
  const [stock, setStock] = useState(0);
  const [qty, setQty] = useState(1);
  const [changed, setChanged] = useState(false);
  const [coupon, setCoupon] = useState("");
  const [message, setMessage] = useState("");
  const [blank, setBlank] = useState(false);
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
      variables: { query },
      query: "query ProductSearch { products { name price } }",
    })
      .then((r) => r.json())
      .then((data) => {
        if (active) setProduct(data.data.products[0].name);
      })
      .catch(() => {
        if (active) setProduct("");
      });
    return () => {
      active = false;
    };
  }, [query]);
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
    const data = await response.json();
    if (!response.ok && variant !== "buggy") {
      setMessage("Coupon expired");
      return;
    }
    if (!response.ok) setBlank(true);
    setMessage("Discount applied: $" + data.discount.discountCents / 100);
  }
  if (blank) return null;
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
        <strong>Field Supply</strong>
        <button onClick={() => go("/cart")}>Cart</button>
      </header>
      <main>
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
            {product && product.toLowerCase().includes(query.toLowerCase()) && (
              <article>
                <h2>{product}</h2>
                <p>Grid paper · 96 pages</p>
                <strong>$18.00</strong>
                <button
                  data-testid="view-product"
                  onClick={() => go("/product")}
                >
                  View notebook
                </button>
              </article>
            )}
          </>
        )}
        {path === "/product" && (
          <>
            <h1>Field notebook</h1>
            <p>Grid paper · 96 pages</p>
            <p>{stock} in stock</p>
            <button className="px-4" onClick={() => go("/cart")}>
              Add to cart
            </button>
          </>
        )}
        {(path === "/cart" || path === "/checkout") && (
          <>
            <h1>{path === "/cart" ? "Your cart" : "Checkout"}</h1>
            <p>Field notebook · $18.00</p>
            <label>
              Quantity
              <select
                id="qty-12345"
                value={qty}
                onChange={(e) => {
                  setQty(Number(e.target.value));
                  setChanged(true);
                }}
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <h2 data-testid="total">
              Total: $
              {variant === "buggy" && changed ? "NaN" : (qty * 18).toFixed(2)}
            </h2>
            {path === "/cart" ? (
              <button onClick={() => go("/checkout")}>Checkout</button>
            ) : (
              <>
                <label>
                  Coupon
                  <input
                    value={coupon}
                    onChange={(e) => setCoupon(e.target.value)}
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
                <p role="status">{message}</p>
                <label>
                  Delivery address
                  <input placeholder="Street address" />
                </label>
                <button onClick={() => setMessage("Order received")}>
                  Pay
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
