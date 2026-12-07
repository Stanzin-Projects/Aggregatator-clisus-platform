import { useEffect, useRef, useState } from "react";

const STYLES = `
.dp-root {
  --dp-brand: #ec4710;
  --dp-cream: #fffaf3;
  --dp-asphalt: #201b18;
  --dp-van: #f4eee2;
  --dp-glass: #282521;
  --dp-ease: cubic-bezier(.22, 1, .36, 1);
  display: block;
  width: 100%;
  max-width: 356px;
  font-family: inherit;
}
.dp-cta {
  position: relative;
  display: grid;
  width: 100%;
  height: 62px;
  place-items: center;
  overflow: hidden;
  isolation: isolate;
  padding: 0;
  border: 0;
  border-radius: 999px;
  color: var(--dp-cream);
  font: inherit;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: transform 180ms var(--dp-ease);
}
.dp-cta::before, .dp-cta::after {
  position: absolute;
  z-index: 0;
  inset: 0;
  border-radius: inherit;
  content: "";
}
.dp-cta::before {
  background: linear-gradient(180deg, #39312b, var(--dp-asphalt));
}
.dp-cta::after {
  background: linear-gradient(180deg, #b83a12, #70240c);
  opacity: 0;
  transition: opacity 240ms var(--dp-ease);
}
.dp-cta:focus-visible {
  outline: 2px solid var(--dp-brand);
  outline-offset: 3px;
}
.dp-cta[aria-disabled="true"] { cursor: default; }
.dp-cta[aria-disabled="true"]:hover, .dp-cta[aria-disabled="true"]:active { transform: none; }
@media (hover: hover) {
  .dp-cta:not([aria-disabled="true"]):hover { transform: translateY(-1px); }
}
.dp-cta:active { transform: scale(.99); }
.dp-labels {
  position: relative;
  z-index: 3;
  display: grid;
  grid-template-areas: "label";
  place-items: center;
}
.dp-label {
  grid-area: label;
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 15px;
  font-weight: 750;
  letter-spacing: -.01em;
  white-space: nowrap;
  transition: opacity 180ms linear, transform 240ms var(--dp-ease), visibility 180ms linear;
}
.dp-label--done { visibility: hidden; opacity: 0; transform: translateY(8px); }
.dp-tick {
  width: 19px;
  height: 19px;
  fill: none;
  stroke: #9af0c1;
  stroke-width: 2.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.dp-scene {
  position: absolute;
  z-index: 1;
  inset: 0;
  opacity: 0;
  transition: opacity 180ms linear;
}
.dp-scene svg { display: block; width: 100%; height: 100%; }
.dp-road { stroke: rgb(255 255 255 / .2); stroke-width: 1; }
.dp-dash { stroke: rgb(255 255 255 / .18); stroke-width: 1.5; stroke-linecap: round; }
.dp-van { transform: translate(-140px, 3px); }
.dp-van-body { fill: var(--dp-van); }
.dp-van-roof { fill: #fffdf8; }
.dp-van-stripe { fill: var(--dp-brand); }
.dp-van-glass { fill: var(--dp-glass); }
.dp-van-detail { fill: none; stroke: #7d7165; stroke-width: 1; }
.dp-wheel { fill: #171411; }
.dp-rim { fill: #e9dfd0; }
.dp-wheel-spoke { stroke: #51483f; stroke-width: 1; }
.dp-shutter { fill: #c9bdab; transform-box: fill-box; transform-origin: top; }
.dp-shutter-line { stroke: #968a78; stroke-width: 1; }
.dp-parcel { transform: translate(88px, -12px); }
.dp-parcel-box { fill: #c98a4b; }
.dp-parcel-tape { stroke: #f2a93b; stroke-width: 1.5; }
.dp-parcel-label { fill: #fffaf3; }
.dp-root[data-phase="submitting"] .dp-label--go { opacity: 1; visibility: visible; transform: none; }
.dp-root[data-phase="running"] .dp-scene { opacity: 1; }
.dp-root[data-phase="running"] .dp-label--go,
.dp-root[data-phase="done"] .dp-label--go {
  visibility: hidden;
  opacity: 0;
  transform: translateY(-8px);
}
.dp-root[data-phase="running"] .dp-van { animation: dp-van 3.55s cubic-bezier(.22, 1, .36, 1) forwards; }
.dp-root[data-phase="running"] .dp-wheel-spin { animation: dp-wheel 3.55s linear forwards; }
.dp-root[data-phase="running"] .dp-shutter { animation: dp-shutter 3.55s linear forwards; }
.dp-root[data-phase="running"] .dp-parcel { animation: dp-parcel 3.55s ease-in-out forwards; }
.dp-root[data-phase="done"] .dp-cta::after { opacity: 1; }
.dp-root[data-phase="done"] .dp-label--done { visibility: visible; opacity: 1; transform: none; }
.dp-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
@keyframes dp-van {
  0% { transform: translate(-140px, 3px); }
  28% { transform: translate(38px, 3px); }
  64% { transform: translate(38px, 3px); }
  100% { transform: translate(350px, 3px); }
}
@keyframes dp-wheel {
  0%, 25% { transform: rotate(0); }
  32% { transform: rotate(850deg); }
  62% { transform: rotate(850deg); }
  100% { transform: rotate(1940deg); }
}
@keyframes dp-shutter {
  0%, 35% { transform: scaleY(1); }
  45%, 60% { transform: scaleY(0); }
  72%, 100% { transform: scaleY(1); }
}
@keyframes dp-parcel {
  0% { transform: translate(88px, -12px); opacity: 1; }
  14% { transform: translate(88px, 36px); opacity: 1; }
  42% { transform: translate(88px, 36px); opacity: 1; }
  52% { transform: translate(96px, 17px); opacity: 1; }
  64% { transform: translate(96px, 17px); opacity: 1; }
  72%, 100% { transform: translate(96px, 17px); opacity: 0; }
}
@media (max-width: 420px) {
  .dp-cta { height: 58px; }
  .dp-label { font-size: 14px; }
}
@media (prefers-reduced-motion: reduce) {
  .dp-scene { display: none; }
  .dp-cta, .dp-cta:hover, .dp-cta:active { transform: none; transition: none; }
  .dp-label { transform: none !important; transition: opacity 180ms linear, visibility 180ms linear; }
}
@media (forced-colors: active) {
  .dp-cta { border: 1px solid ButtonText; }
}
`;

export default function DepotOrderButton({
  label = "Place order",
  doneLabel = "Order placed",
  doneMessage = "Your order is placed and awaiting verification.",
  onOrder,
  onOrderComplete,
  onOrderError,
  disabled = false,
  className = "",
}) {
  const [phase, setPhase] = useState("idle");
  const [said, setSaid] = useState("");
  const phaseRef = useRef("idle");
  const callbacks = useRef({ doneMessage, onOrder, onOrderComplete, onOrderError });
  const timer = useRef(null);
  const finishRef = useRef(null);
  const mounted = useRef(false);

  useEffect(() => {
    callbacks.current = { doneMessage, onOrder, onOrderComplete, onOrderError };
  }, [doneMessage, onOrder, onOrderComplete, onOrderError]);

  const changePhase = (next) => {
    phaseRef.current = next;
    setPhase(next);
  };

  useEffect(() => {
    mounted.current = true;
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onMotionChange = (event) => {
      if (event.matches) finishRef.current?.();
    };
    motionQuery.addEventListener("change", onMotionChange);
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
      motionQuery.removeEventListener("change", onMotionChange);
    };
  }, []);

  const press = async () => {
    if (disabled || phaseRef.current === "submitting" || phaseRef.current === "running") return;
    if (phaseRef.current === "done") {
      clearTimeout(timer.current);
      finishRef.current = null;
      changePhase("idle");
      setSaid("");
      return;
    }

    changePhase("submitting");
    setSaid("Placing your order…");
    let order;
    try {
      order = await callbacks.current.onOrder?.();
    } catch (error) {
      if (!mounted.current) return;
      changePhase("idle");
      setSaid("Order could not be placed.");
      callbacks.current.onOrderError?.(error);
      return;
    }
    if (!mounted.current) return;

    changePhase("running");
    setSaid("Preparing your order for dispatch.");
    let finished = false;
    const finish = () => {
      if (finished || !mounted.current) return;
      finished = true;
      clearTimeout(timer.current);
      finishRef.current = null;
      changePhase("done");
      setSaid(callbacks.current.doneMessage);
      callbacks.current.onOrderComplete?.(order);
    };
    finishRef.current = finish;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) finish();
    else timer.current = window.setTimeout(finish, 3550);
  };

  const busy = phase === "submitting" || phase === "running";
  const name = phase === "submitting"
    ? "Submitting your order"
    : phase === "running"
      ? "Preparing your order for dispatch"
      : phase === "done"
        ? `${doneLabel} — start another order`
        : undefined;

  return (
    <div className={`dp-root ${className}`} data-phase={phase}>
      <style>{STYLES}</style>
      <button
        type="button"
        className="dp-cta"
        aria-label={name}
        aria-disabled={busy || disabled || undefined}
        aria-busy={busy || undefined}
        onClick={press}
      >
        <span className="dp-scene" aria-hidden="true">
          <svg viewBox="0 0 332 62" preserveAspectRatio="xMidYMid slice" focusable="false">
            <line className="dp-road" x1="-10" y1="47.5" x2="342" y2="47.5" />
            <g className="dp-dash">
              <line x1="20" y1="54" x2="38" y2="54" />
              <line x1="85" y1="54" x2="103" y2="54" />
              <line x1="150" y1="54" x2="168" y2="54" />
              <line x1="215" y1="54" x2="233" y2="54" />
              <line x1="280" y1="54" x2="298" y2="54" />
            </g>
            <g className="dp-van">
              <path className="dp-van-body" d="M4 34V9Q4 4 9 4H80V12H97L108 22H113Q117 22 117 28V34Z" />
              <path className="dp-van-roof" d="M9 5H79V8H9Z" />
              <path className="dp-van-stripe" d="M4 26H117V30H4Z" />
              <rect className="dp-van-glass" x="83" y="14" width="7" height="7" />
              <path className="dp-van-glass" d="M93 14H97L104 21H93Z" />
              <path className="dp-van-detail" d="M81 12V33M84 24H88" />
              <rect className="dp-shutter" x="31" y="9" width="30" height="22" />
              <path className="dp-shutter-line" d="M31 14H61M31 20H61M31 26H61" />
              <g className="dp-wheel-spin">
                <circle className="dp-wheel" cx="26" cy="36.5" r="7.5" />
                <circle className="dp-rim" cx="26" cy="36.5" r="4" />
                <path className="dp-wheel-spoke" d="M26 33V40M23 36.5H29" />
              </g>
              <g className="dp-wheel-spin">
                <circle className="dp-wheel" cx="99" cy="36.5" r="7.5" />
                <circle className="dp-rim" cx="99" cy="36.5" r="4" />
                <path className="dp-wheel-spoke" d="M99 33V40M96 36.5H102" />
              </g>
              <circle cx="115" cy="25" r="1.5" fill="#ffd08a" />
              <text x="8" y="20" fill="#3a332c" fontSize="5.4" fontWeight="800" letterSpacing=".5">DEPOT</text>
            </g>
            <g className="dp-parcel">
              <rect className="dp-parcel-box" x="-7.5" y="-7.5" width="15" height="15" rx="1.5" />
              <path className="dp-parcel-tape" d="M-7.5 -1.5H7.5M1.5 -7.5V7.5" />
              <rect className="dp-parcel-label" x="-5.5" y="-6" width="5" height="3.5" rx=".7" />
            </g>
          </svg>
        </span>
        <span className="dp-labels">
          <span className="dp-label dp-label--go">{label}</span>
          <span className="dp-label dp-label--done">
            <svg className="dp-tick" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path d="M4.6 12.7L9.6 17.6L19.4 7.2" />
            </svg>
            {doneLabel}
          </span>
        </span>
      </button>
      <p className="dp-sr" role="status" aria-live="polite">{said}</p>
    </div>
  );
}
