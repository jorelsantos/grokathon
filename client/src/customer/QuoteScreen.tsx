import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { formatPrice } from "../../../domain/money.ts";
import { ADD_ON_IDS, type AddOnId } from "../../../domain/types.ts";
import { PriceFlow, press, reveal } from "../craft.tsx";
import { confirmJob, postInquiry } from "./api.ts";
import { CheckIcon, ChevronIcon } from "./icons.tsx";
import {
  addOnDetail,
  crewLine,
  displayQuote,
  draftFromJob,
  forgetDraft,
  homeGuestLine,
  inquiryFromJob,
  intakeStatusLine,
  nextQuotePhase,
  noticeLines,
  policyText,
  rememberDraft,
  sameAddOns,
  tierBumpLine,
  whenLine,
  type QuotePhase,
} from "./model.ts";
import { useCustomerJob } from "./useJob.ts";

type QuoteScreenProps = { jobId: string; go: (path: string) => void };

const QUOTE_POLL_MS = 3000;

export function QuoteScreen({ jobId, go }: QuoteScreenProps) {
  const [followIntake, setFollowIntake] = useState(false);
  const loaded = useCustomerJob(jobId, followIntake ? QUOTE_POLL_MS : false);
  const [phase, setPhase] = useState<QuotePhase>("continue");
  const [accepted, setAccepted] = useState(true);
  const [addOns, setAddOns] = useState<AddOnId[] | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const job = loaded.job;
  const selected = addOns ?? job?.addOnIds ?? [];
  const targetCents = job ? displayQuote(job, selected).totalCents : null;
  const shownCents = useRolledCents(targetCents);

  useEffect(() => {
    setPhase("continue");
    setAccepted(true);
    setAddOns(null);
    setError("");
    setPending(false);
    setFollowIntake(false);
  }, [jobId]);

  useEffect(() => {
    setFollowIntake(loaded.job?.intakeCheck === "waiting");
  }, [loaded.job]);

  useEffect(() => {
    if (job && addOns === null) setAddOns(job.addOnIds);
  }, [job, addOns]);

  if (loaded.missing) return <MissingBooking go={go} />;
  if (!job) {
    return (
      <main className="track fadein">
        {loaded.error ? (
          <>
            <p className="warn" role="alert">
              {loaded.error}
            </p>
            <button className="text-back" type="button" onClick={loaded.reload}>
              Try again
            </button>
          </>
        ) : (
          <p className="quiet-status">Loading your booking.</p>
        )}
      </main>
    );
  }

  const booking = job;
  const price = displayQuote(booking, selected);
  const notices = noticeLines(booking, price.totalCents);
  const guests = tierBumpLine(booking);
  const intakeLine = intakeStatusLine(booking.intakeCheck);

  function edit() {
    rememberDraft(draftFromJob(booking, selected));
    go("/");
  }

  function toggle(id: AddOnId) {
    setAddOns((current) => {
      const list = current ?? booking.addOnIds;
      return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
    });
    setPhase((current) => nextQuotePhase(current, "edit-addons"));
    setError("");
  }

  async function onPrimary() {
    if (pending) return;
    if (phase === "continue") {
      setPhase(nextQuotePhase(phase, "continue"));
      setError("");
      return;
    }
    if (!accepted) {
      setError(policyText(booking));
      return;
    }
    setPending(true);
    setError("");
    let targetId = booking.id;
    if (!sameAddOns(selected, booking.addOnIds)) {
      const created = await postInquiry(inquiryFromJob(booking, selected));
      if (!created.ok) {
        if (!created.aborted) setError(created.error);
        setPending(false);
        return;
      }
      targetId = created.job.id;
    }
    const confirmed = await confirmJob(targetId);
    setPending(false);
    if (!confirmed.ok) {
      if (!confirmed.aborted) setError(confirmed.error);
      return;
    }
    forgetDraft();
    go(`/track/${encodeURIComponent(confirmed.job.id)}`);
  }

  return (
    <div className="page fadein">
      <div>
        <button className="back" type="button" onClick={edit}>
          <span className="chev left">
            <ChevronIcon />
          </span>
          Edit details
        </button>
        <h1 className="title">Review your booking</h1>
        <AnimatePresence initial={false} mode="wait">
          {intakeLine ? (
            <motion.p key={intakeLine} className="intake-status" {...reveal}>
              {intakeLine}
            </motion.p>
          ) : null}
        </AnimatePresence>
        <Detail label="Where" value={booking.address || "Ann Arbor"} />
        <Detail label="Home" value={homeGuestLine(booking.homeSize, booking.guestTier)} />
        {guests ? <Detail label="Guests" value={guests} /> : null}
        <Detail label="When" value={whenLine(booking)} />
        <Detail label="Crew" value={crewLine(price.cleanerCount, price.durationMinutes)} />
        <div className="sec">Add-ons</div>
        {ADD_ON_IDS.map((id) => {
          const detail = addOnDetail(id);
          const on = selected.includes(id);
          return (
            <button key={id} className="ao" type="button" aria-pressed={on} onClick={() => toggle(id)}>
              <span className="n">{detail.label}</span>
              <span className="r">
                <span className="p">+${detail.price}</span>
                <i className={on ? "sw on" : "sw"} aria-hidden="true" />
              </span>
            </button>
          );
        })}
        <button
          className="cancel"
          type="button"
          role="checkbox"
          aria-checked={accepted}
          onClick={() => {
            setAccepted((value) => !value);
            setError("");
          }}
        >
          <span className={accepted ? "cb on" : "cb"} aria-hidden="true">
            <CheckIcon />
          </span>
          <span>{policyText(booking)}</span>
        </button>
      </div>
      <aside className="card">
        <div className="total" aria-label={`$${formatPrice(shownCents ?? price.totalCents)} flat price`}>
          <PriceFlow cents={price.totalCents} />
          <small>flat price</small>
        </div>
        <div className="lines">
          {price.lines.map((line) => (
            <div className="li" key={line.label}>
              <span>{line.label}</span>
              <span>${line.amount}</span>
            </div>
          ))}
        </div>
        {notices.length > 0 ? (
          <>
            <hr className="hl" />
            <div className="notes">
              {notices.map((line) => (
                <p className="note" key={line}>
                  {line}
                </p>
              ))}
            </div>
          </>
        ) : null}
        <motion.button
          className={phase === "confirm" ? "btn primary cta phase-confirm" : "btn primary cta"}
          type="button"
          aria-label={phase === "confirm" ? "Confirm booking" : "Continue"}
          disabled={pending || (phase === "confirm" && !accepted)}
          onClick={() => void onPrimary()}
          {...press}
        >
          <span className="lbl continue" aria-hidden="true">
            Continue
          </span>
          <span className="lbl confirm" aria-hidden="true">
            Confirm booking
          </span>
        </motion.button>
        {phase === "confirm" ? (
          <button
            className="quiet"
            type="button"
            onClick={() => {
              setPhase(nextQuotePhase(phase, "back"));
              setError("");
            }}
          >
            Back
          </button>
        ) : null}
        {error ? (
          <p className="warn" role="alert">
            {error}
          </p>
        ) : null}
      </aside>
    </div>
  );
}

function useRolledCents(cents: number | null): number | null {
  const [shown, setShown] = useState(cents);
  const from = useRef(cents);
  useEffect(() => {
    if (cents === null) return undefined;
    const startValue = from.current;
    if (startValue === null || startValue === cents || !canRoll()) {
      from.current = cents;
      setShown((current) => (current === cents ? current : cents));
      return undefined;
    }
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 480);
      const eased = 1 - (1 - t) ** 3;
      const next = Math.round(startValue / 100 + ((cents - startValue) / 100) * eased) * 100;
      from.current = next;
      setShown(next);
      if (t < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [cents]);
  return shown;
}

function canRoll(): boolean {
  if (typeof HTMLElement === "undefined" || typeof HTMLElement.prototype.animate !== "function") return false;
  return typeof window.matchMedia !== "function" || !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="d">
      <div>
        <div className="k">{label}</div>
        <div className="v">{value}</div>
      </div>
    </div>
  );
}

export function MissingBooking({ go }: { go: (path: string) => void }) {
  return (
    <main className="track fadein">
      <h1>We can't find that booking.</h1>
      <button className="text-back" type="button" onClick={() => go("/")}>
        Start a new inquiry
      </button>
    </main>
  );
}
