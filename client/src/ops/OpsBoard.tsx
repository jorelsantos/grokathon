import { useEffect, useRef, useState } from "react";
import {
  automationLine,
  dotKind,
  dropTargetId,
  operatorLog,
  parseOpsState,
  postureLabel,
  reviewActions,
  sundayLabel,
  type BoardJob,
  type OpsBoardView,
  type RosterRow,
} from "./model.ts";

const OPS_POLL_MS = 3000;

type OpsBoardProps = { go: (path: string) => void };

export function OpsBoard({ go }: OpsBoardProps) {
  const [board, setBoard] = useState<OpsBoardView | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<ReadonlySet<string>>(new Set());
  const seen = useRef(new Map<string, string>());
  const ticket = useRef(0);
  const loaded = useRef(false);

  useEffect(() => {
    let ignore = false;
    const pull = (background: boolean) => {
      if (background && document.visibilityState === "hidden") return;
      const generation = ticket.current;
      void (async () => {
        try {
          const response = await fetch("/api/state", { headers: { accept: "application/json" } });
          const payload = await readJson(response);
          if (ignore || generation !== ticket.current) return;
          const parsed = response.ok ? parseOpsState(payload) : null;
          if (!parsed) {
            if (!loaded.current) {
              setError(response.ok ? "We couldn't read Sunday." : errorText(payload, "The API did not answer."));
            }
            return;
          }
          loaded.current = true;
          setError("");
          setBoard(parsed);
        } catch {
          if (!ignore && generation === ticket.current && !loaded.current) setError("The API did not answer.");
        }
      })();
    };
    pull(false);
    const timer = window.setInterval(() => pull(true), OPS_POLL_MS);
    const wake = () => pull(true);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      ignore = true;
      ticket.current += 1;
      window.clearInterval(timer);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, []);

  useEffect(() => {
    if (!board) return;
    const changed = new Set<string>();
    for (const person of board.roster) {
      const signature = `${person.sunday}|${person.shortPlace ?? ""}|${person.pay?.perCleaner ?? ""}`;
      const previous = seen.current.get(person.id);
      if (previous !== undefined && previous !== signature) changed.add(person.id);
      seen.current.set(person.id, signature);
    }
    if (changed.size === 0) return;
    setFlash(changed);
    const timer = window.setTimeout(() => setFlash(new Set()), 900);
    return () => window.clearTimeout(timer);
  }, [board]);

  async function apply(path: string, body: unknown) {
    if (busy) return;
    const current = ++ticket.current;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = await readJson(response);
      if (current !== ticket.current) return;
      if (!response.ok) {
        setError(errorText(payload, "That did not go through."));
        return;
      }
      const parsed = parseOpsState(payload);
      if (!parsed) {
        setError("We couldn't read Sunday.");
        return;
      }
      setBoard(parsed);
    } catch {
      if (current === ticket.current) setError("The API did not answer.");
    } finally {
      if (current === ticket.current) setBusy(false);
    }
  }

  const droppable = board?.jobs.filter((job) => dropTargetId(job)) ?? [];
  const headerDrop = droppable.length === 1 ? droppable[0] : null;

  function dropJob(job: BoardJob) {
    const target = dropTargetId(job);
    if (!target) return;
    void apply(`/api/jobs/${encodeURIComponent(job.id)}/simulate-drop`, { cleanerId: target });
  }

  return (
    <>
      <header className="nav">
        <a
          className="wm"
          href="/"
          onClick={(event) => {
            if (modifiedClick(event)) return;
            event.preventDefault();
            go("/");
          }}
        >
          Spiffy
          <span>Operations</span>
        </a>
        <button className="nav-quiet" type="button" disabled={busy} onClick={() => void apply("/api/demo/reset", {})}>
          Reset demo
        </button>
      </header>
      <div className="board">
        <section className="board-q">
          <div className="pane-h">
            <h1>
              Needs review <span className="count">{board?.needsReview ?? ""}</span>
            </h1>
          </div>
          {error ? (
            <p className="warn pad" role="alert">
              {error}
            </p>
          ) : null}
          {!board && !error ? <p className="quiet-status pad">Loading Sunday.</p> : null}
          {board?.jobs.map((job) => (
            <JobCard
              key={job.id}
              job={job}
              busy={busy}
              showDrop={!headerDrop && dropTargetId(job) !== null}
              go={go}
              onReview={(decision) => void apply(`/api/jobs/${encodeURIComponent(job.id)}/review`, { decision })}
              onDrop={() => {
                const target = dropTargetId(job);
                if (!target) return;
                void apply(`/api/jobs/${encodeURIComponent(job.id)}/simulate-drop`, { cleanerId: target });
              }}
            />
          ))}
        </section>
        <section>
          <div className="pane-h roster-pane">
            <h2>{board?.serviceDateLabel ?? "Sunday"}</h2>
            {headerDrop ? (
              <button className="quiet-link" type="button" disabled={busy} onClick={() => dropJob(headerDrop)}>
                Simulate drop
              </button>
            ) : null}
          </div>
          <div className="roster-head">
            <span>Cleaner</span>
            <span>Status</span>
            <span>Job</span>
            <span>Pay</span>
          </div>
          {board?.roster.map((person) => (
            <RosterLine key={person.id} person={person} flash={flash.has(person.id)} />
          ))}
        </section>
      </div>
    </>
  );
}

function JobCard({
  job,
  busy,
  showDrop,
  go,
  onReview,
  onDrop,
}: {
  job: BoardJob;
  busy: boolean;
  showDrop: boolean;
  go: (path: string) => void;
  onReview: (decision: "approve" | "hold") => void;
  onDrop: () => void;
}) {
  const actions = reviewActions(job.status);
  const posture = postureLabel(job.status);
  const why = job.guestReviewNote ?? job.reviewMessages[0] ?? null;
  const extra = job.guestReviewNote ? job.reviewMessages : job.reviewMessages.slice(1);
  const log = operatorLog(job.updates);
  const held = job.status === "held";

  return (
    <article className="job-item">
      <h2>{job.street}</h2>
      <p className="job-meta">
        {job.homeLabel} · {job.guestLabel} guests · ${job.total}
      </p>
      <p className="aside-line">{automationLine(job.automation)}</p>
      {why ? (
        <p className="why">
          <i className="dot r" aria-hidden="true" />
          <span>{why}</span>
        </p>
      ) : null}
      {actions.approve || posture || held || showDrop ? (
        <div className="acts">
          {actions.approve ? (
            <button className="btn primary sm" type="button" disabled={busy} onClick={() => onReview("approve")}>
              Approve & dispatch
            </button>
          ) : null}
          {actions.hold ? (
            <button className="textlink" type="button" disabled={busy} onClick={() => onReview("hold")}>
              Hold
            </button>
          ) : null}
          {held ? <span className="held">On hold</span> : null}
          {posture ? <span className="held">{posture}</span> : null}
          {showDrop ? (
            <button className="quiet-link" type="button" disabled={busy} onClick={onDrop}>
              Simulate drop
            </button>
          ) : null}
        </div>
      ) : null}
      {job.crewNote ? <p className="aside-line">{job.crewNote}</p> : null}
      {extra.map((line) => (
        <p className="aside-line" key={line}>
          {line}
        </p>
      ))}
      <p className="aside-line">
        ${job.pay.perCleaner} each · ${job.pay.hourly}/hr
      </p>
      {job.supplies.length > 0 ? <p className="aside-line">Supplies: {job.supplies.join(", ")}.</p> : null}
      <a
        className="textlink blocklink"
        href={`/track/${encodeURIComponent(job.id)}`}
        onClick={(event) => {
          if (modifiedClick(event)) return;
          event.preventDefault();
          go(`/track/${encodeURIComponent(job.id)}`);
        }}
      >
        Customer tracker
      </a>
      {log.length > 0 ? (
        <div className="olog">
          <div className="h">Updates</div>
          {log.map((update) => (
            <div className="e" key={`${update.label}:${update.text}`}>
              <span>{update.label}</span>
              <span>{update.text}</span>
            </div>
          ))}
        </div>
      ) : null}
    </article>
  );
}

function RosterLine({ person, flash }: { person: RosterRow; flash: boolean }) {
  const assigned = person.sunday === "assigned";
  return (
    <div className={flash ? "roster-row flash" : "roster-row"}>
      <span className="nm">
        <i className={`dot ${dotKind(person.sunday)}`} aria-hidden="true" />
        {person.name}
      </span>
      <span>{sundayLabel(person.sunday)}</span>
      <span className={assigned ? undefined : "faint"}>{person.shortPlace ?? "—"}</span>
      <span className={assigned ? undefined : "faint"}>
        {person.pay ? (
          <>
            ${person.pay.perCleaner}
            <span className="pay-sub">~${person.pay.hourly}/hr</span>
          </>
        ) : (
          "—"
        )}
      </span>
    </div>
  );
}

function modifiedClick(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; button: number }): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function errorText(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !("error" in payload)) return fallback;
  const error = payload.error;
  if (typeof error !== "string" || !error.includes(" ")) return fallback;
  return error.trim();
}
