import { useEffect, useState, type CSSProperties } from "react";
import {
  ListTree,
  Network,
  SquareTerminal,
  MousePointer2,
  Globe,
  TextCursorInput,
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  FileDown,
  CircleAlert,
  ShoppingBag,
  Globe2,
} from "lucide-react";
import raw from "../../../../fixtures/golden/checkout.repro?raw";
import type { ReproBundle } from "@reprobox/shared";
const demo: ReproBundle = JSON.parse(raw);
const stepDuration = 1250;
const steps = [
  "View notebook",
  "Open product",
  "Add to cart",
  "Open cart",
  "Checkout",
  "Open checkout",
  "Enter EXPIRED",
  "Apply coupon",
];
const frames = import.meta.glob<string>("../sample/*.jpg", {
  eager: true,
  import: "default",
});
const tabs = [
  ["Timeline", ListTree],
  ["Network", Network],
  ["Console", SquareTerminal],
] as const;

export function SampleReplay({
  playing,
  setPlaying,
}: {
  playing: boolean;
  setPlaying: (value: boolean) => void;
}) {
  const [index, select] = useState(playing ? 0 : 4);
  const [tab, setTab] = useState(0);

  const screenshot =
    frames["../sample/step-" + [1, 1, 3, 3, 5, 5, 7, 8][index] + ".jpg"];
  const path = [
    "product",
    "product",
    "cart",
    "cart",
    "checkout",
    "checkout",
    "checkout",
    "checkout",
  ][index];
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (index === 7) setPlaying(false);
      else select(index + 1);
    }, stepDuration);
    return () => clearTimeout(timer);
  }, [index, playing, setPlaying]);
  function jump(i: number) {
    setPlaying(false);
    select(i);
  }
  return (
    <section id="sample" aria-label="Sample checkout replay" className="sample">
      <div className="tabstrip">
        <div role="tablist" aria-label="Sample inspector">
          {tabs.map(([name, Icon], i) => (
            <button
              key={name}
              role="tab"
              tabIndex={tab === i ? 0 : -1}
              aria-selected={tab === i}
              onClick={() => setTab(i)}
              onKeyDown={(e) => {
                if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
                const next = (i + (e.key === "ArrowLeft" ? 2 : 1)) % 3;
                setTab(next);
                (
                  e.currentTarget.parentElement?.children[next] as HTMLElement
                ).focus();
              }}
            >
              <Icon size={16} />
              {name}
            </button>
          ))}
        </div>
        <a
          download="checkout.repro"
          href={
            "data:application/json;charset=utf-8," + encodeURIComponent(raw)
          }
          aria-label="Download sample recording"
        >
          <FileDown size={16} />
          <span>Download sample</span>
        </a>
      </div>
      <div className="inspector">
        <div
          key={tab}
          className="rail"
          role="tabpanel"
          aria-label={tabs[tab][0]}
        >
          <div className="sample-title">
            <span className="shop-icon">
              <ShoppingBag size={18} />
            </span>
            <div>
              <strong>Checkout crash</strong>
              <small>Demo shop · 8 steps</small>
            </div>
          </div>
          {tab === 0 && (
            <div
              className="step-list"
              style={
                {
                  "--current": index,
                  "--count": demo.actions.length,
                } as CSSProperties
              }
            >
              {demo.actions.map((a, i) => {
                const Icon =
                  a.type === "navigate"
                    ? Globe
                    : a.type === "fill"
                      ? TextCursorInput
                      : MousePointer2;
                return (
                  <button
                    key={a.id}
                    onClick={() => jump(i)}
                    aria-current={i === index ? "step" : undefined}
                  >
                    <small>{String(i + 1).padStart(2, "0")}</small>
                    <Icon size={15} />
                    {steps[i]}
                    {i === 7 && <CircleAlert size={15} className="failure" />}
                  </button>
                );
              })}
            </div>
          )}
          {tab === 1 &&
            demo.networkStubs.map((stub) => (
              <div className="event" key={stub.key}>
                <strong>
                  {stub.method} {stub.urlPattern}
                </strong>
                {stub.sequence.map((item, i) => (
                  <small key={i}>
                    {item.status} · {Math.round(item.latencyMs)} ms
                  </small>
                ))}
              </div>
            ))}
          {tab === 2 && (
            <div className="event">
              <strong className="failure">Step 8 · TypeError</strong>
              <p>{demo.failureOracle.signature}</p>
              <button className="help" onClick={() => jump(7)}>
                View failed step
              </button>
            </div>
          )}
        </div>
        <div className="screen">
          <div className="browser">
            <div className="address">
              <i />
              <i />
              <i />
              <span>
                <Globe2 size={11} />
                127.0.0.1:4000/{path}
              </span>
            </div>
            <div className="frame">
              <img
                key={screenshot}
                src={screenshot}
                alt={"Demo shop after " + steps[index]}
              />
              {index === 7 && (
                <div className="crash">
                  <CircleAlert size={23} />
                  Checkout went blank
                  <small>{demo.failureOracle.signature}</small>
                </div>
              )}
              {playing && (
                <div
                  key={index}
                  aria-hidden="true"
                  className="step-timer"
                  style={{ animationDuration: stepDuration + "ms" }}
                />
              )}
            </div>
          </div>
          <div className="transport">
            <button
              aria-label="Previous step"
              disabled={index === 0}
              onClick={() => jump(index - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <button
              id="play-sample"
              aria-label={playing ? "Pause replay" : "Play replay"}
              onClick={() => {
                if (!playing && index === 7) select(0);
                setPlaying(!playing);
              }}
            >
              {playing ? (
                <Pause size={16} />
              ) : (
                <Play size={15} fill="currentColor" />
              )}
            </button>
            <button
              aria-label="Next step"
              disabled={index === 7}
              onClick={() => jump(index + 1)}
            >
              <ChevronRight size={17} />
            </button>
            <input
              type="range"
              min={1}
              max={8}
              aria-label="Replay step"
              value={index + 1}
              onChange={(e) => jump(Number(e.target.value) - 1)}
            />
            <span>Step {index + 1} of 8</span>
          </div>
        </div>
      </div>
    </section>
  );
}
