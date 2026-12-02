import NumberFlow from "@number-flow/react";
import { type Transition } from "motion/react";
import { formatPrice } from "../../domain/money.ts";

export const crisp: Transition = { type: "spring", stiffness: 420, damping: 32 };

export const press = {
  whileTap: { scale: 0.985 },
  transition: crisp,
};

const roll = { duration: 480, easing: "cubic-bezier(0.22, 1, 0.36, 1)" };

export const reveal = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: 4 },
  transition: { duration: 0.18, ease: [0.32, 0.72, 0, 1] as [number, number, number, number] },
};

export function Wordmark() {
  return (
    <>
      <span className="wm-name">Spiffy</span>
      <sup className="wm-a2">A2</sup>
    </>
  );
}

export function centsFromPrice(text: string): number {
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return 0;
  const sign = match[1] === "-" ? -1 : 1;
  const whole = Number(match[2] ?? "0");
  const frac = Number((match[3] ?? "").padEnd(2, "0") || "0");
  return sign * (whole * 100 + frac);
}

function digitRollReady(): boolean {
  return typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.animate === "function";
}

export function PriceFlow({ cents }: { cents: number }) {
  const text = formatPrice(cents);
  if (!digitRollReady()) return <span className="nums">${text}</span>;
  const whole = cents % 100 === 0;
  return (
    <span className="price-flow">
      <span className="price-face">${text}</span>
      <NumberFlow
        value={cents / 100}
        locales="en-US"
        format={
          whole
            ? { minimumFractionDigits: 0, maximumFractionDigits: 0 }
            : { minimumFractionDigits: 2, maximumFractionDigits: 2 }
        }
        prefix="$"
        transformTiming={roll}
        spinTiming={roll}
        opacityTiming={{ duration: 180, easing: "ease-out" }}
        respectMotionPreference
      />
    </span>
  );
}
