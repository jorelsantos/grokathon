import { useEffect, useRef, useState } from "react";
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
  const marker = step < 0 ? null : markerAt(step, TRACK_STEPS.length);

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
          <div className="line" aria-hidden="true">
            {marker ? (
              <>
                <i style={{ width: marker.width }} />
                <b style={{ left: marker.left }} />
              </>
            ) : null}
          </div>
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
                  {complete ? (
                    <span className="mark" aria-hidden="true">
                      ✓
                    </span>
                  ) : null}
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

function markerAt(step: number, count: number): { width: string; left: string } {
  const last = count - 1;
  const pct = last === 0 ? 0 : (step / last) * 100;
  const left = pct >= 100 ? "calc(100% - 13px)" : pct <= 0 ? "0px" : `calc(${pct}% - 6px)`;
  return { width: `${pct}%`, left };
}
