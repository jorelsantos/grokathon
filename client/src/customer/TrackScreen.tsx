import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { crisp } from "../craft.tsx";
import { useCustomerJob } from "./useJob.ts";
import {
  TRACK_STEPS,
  bookingFacts,
  companionLine,
  dialHref,
  leadContact,
  trackStep,
  trackTitle,
} from "./model.ts";

type TrackScreenProps = { jobId: string; go: (path: string) => void };

export function TrackScreen({ jobId, go }: TrackScreenProps) {
  const loaded = useCustomerJob(jobId, true);
  const [policyOpen, setPolicyOpen] = useState(false);
  const [freshUpdate, setFreshUpdate] = useState("");
  const seenUpdate = useRef("");
  const topUpdate = loaded.job?.updates[0]?.text ?? "";
  useEffect(() => {
    const previous = seenUpdate.current;
    seenUpdate.current = topUpdate;
    if (previous && previous !== topUpdate) setFreshUpdate(topUpdate);
  }, [topUpdate]);
  if (loaded.missing) {
    return (
      <main className="track fadein">
        <h1>This demo was reset. Start a new booking.</h1>
        <a
          className="btn primary"
          href="/"
          onClick={(event) => {
            if (modifiedClick(event)) return;
            event.preventDefault();
            go("/");
          }}
        >
          Start a new booking
        </a>
      </main>
    );
  }
  const job = loaded.job;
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

  const title = trackTitle(job);
  const step = trackStep(job.status);
  const lead = leadContact(job.crew);
  const withCrew = companionLine(job.crew);
  const facts = bookingFacts(job, { includeArrival: title.secondary === null });

  return (
    <div className="live fadein">
      <section className="live-main">
        <h1>
          {title.primary}
          {title.secondary ? (
            <>
              {" "}
              <br />
              {title.secondary}
            </>
          ) : null}
        </h1>
        {title.secondary
          ? null
          : job.reviewMessages.map((line) => (
              <p className="live-sub" key={line}>
                {line}
              </p>
            ))}
        <div className="prog">
          <TrackerLine step={step} count={TRACK_STEPS.length} />
          <ol className="steps">
            {TRACK_STEPS.map((label, index) => {
              const complete = index < step || job.status === "done";
              const current = index === step;
              return (
                <li
                  key={label}
                  className={current ? "on" : complete ? "done" : undefined}
                  aria-current={current ? "step" : undefined}
                >
                  {complete ? <StepCheck /> : null}
                  {label}
                </li>
              );
            })}
          </ol>
        </div>
        {job.status === "confirmed" ? <p className="live-sub">Waiting for Grok Bot crew assignment…</p> : null}
        {lead ? (
          <div className="crew-row">
            <div>
              <div className="n">{lead.phone ? `${lead.name} · ${lead.phone}` : lead.name}</div>
              <div className="p">Crew lead</div>
              {withCrew ? <div className="w">{withCrew}</div> : null}
            </div>
            {lead.phone ? (
              <div className="a">
                <a className="btn primary sm" href={dialHref(lead.phone, "tel")}>
                  Call
                </a>
                <a className="btn sm" href={dialHref(lead.phone, "sms")}>
                  Message
                </a>
              </div>
            ) : null}
          </div>
        ) : null}
        {job.updates.length > 0 ? (
          <div className="up">
            <div className="h">Updates</div>
            {job.updates.map((update) => (
              <div className={update.text === freshUpdate ? "e fadein" : "e"} key={`${update.label}:${update.text}`}>
                <span>{update.label}</span>
                <span>{update.text}</span>
              </div>
            ))}
          </div>
        ) : null}
      </section>
      <aside className="live-side">
        <h2>Booking</h2>
        {facts.map((fact) => (
          <div className="kv" key={fact.label}>
            <span>{fact.label}</span>
            <span>{fact.value}</span>
          </div>
        ))}
        <h2 className="later">Need help?</h2>
        <div className="help">
          {job.dispatchPhone ? (
            <a href={dialHref(job.dispatchPhone, "sms")}>Text dispatch · {job.dispatchPhone}</a>
          ) : null}
          <button type="button" onClick={() => setPolicyOpen((open) => !open)} aria-expanded={policyOpen}>
            Reschedule or cancel
          </button>
          {policyOpen ? <p className="policy">{job.cancelPolicy}</p> : null}
        </div>
      </aside>
    </div>
  );
}

function modifiedClick(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; button: number }): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}

const NODE = 13;

function TrackerLine({ step, count }: { step: number; count: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const next = el.getBoundingClientRect().width;
      setWidth((current) => (Math.abs(current - next) < 0.5 ? current : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const visible = step >= 0;
  const last = Math.max(1, count - 1);
  const ratio = visible ? Math.min(1, Math.max(0, step / last)) : 0;
  const x = nodeX(width, ratio);
  return (
    <div className="line" ref={ref} aria-hidden="true">
      {visible ? (
        <motion.span className="line-fill" style={{ originX: 0 }} initial={false} animate={{ scaleX: ratio }} transition={crisp} />
      ) : null}
      {visible ? <motion.span className="line-node" initial={false} animate={{ x }} transition={crisp} /> : null}
    </div>
  );
}

function nodeX(width: number, ratio: number): number {
  if (width <= 0) return 0;
  if (ratio >= 1) return Math.max(0, width - NODE);
  if (ratio <= 0) return 0;
  return Math.max(0, width * ratio - NODE / 2);
}

function StepCheck() {
  const reduce = useReducedMotion() === true;
  return (
    <svg className="step-check mark" viewBox="0 0 14 14" aria-hidden="true">
      <motion.path
        d="M2.6 7.3 5.5 10.2 11.4 3.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: reduce ? 1 : 0 }}
        animate={{ pathLength: 1 }}
        transition={reduce ? { duration: 0 } : { duration: 0.28, ease: [0.32, 0.72, 0, 1] }}
      />
    </svg>
  );
}
