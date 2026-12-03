import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { assertNever } from "../../../domain/types.ts";
import { PriceFlow, Wordmark, centsFromPrice, press } from "../craft.tsx";
import { DateSwitch } from "./DateSwitch.tsx";
import {
  automationLine,
  checkedMark,
  crewPayLine,
  dropTargetId,
  operatorLog,
  postureLabel,
  progressActions,
  reviewActions,
  showsCrewDetail,
  sundayLabel,
  type BoardJob,
  type RosterRow,
  type SundayStatus,
} from "./model.ts";
import { PasscodeGate } from "./PasscodeGate.tsx";
import { useOpsBoard } from "./useOpsBoard.ts";

type OpsBoardProps = { go: (path: string) => void };

export function OpsBoard({ go }: OpsBoardProps) {
  const { board, error, busy, needsPasscode, passcodeError, apply, chooseDate, submitPasscode } = useOpsBoard();
  const [flash, setFlash] = useState<ReadonlySet<string>>(new Set());
  const seen = useRef(new Map<string, string>());

  useEffect(() => {
    if (!board) return;
    const changed = new Set<string>();
    for (const person of board.roster) {
      const signature = `${board.serviceDate}|${person.sunday}|${person.shortPlace ?? ""}|${person.pay?.perCleaner ?? ""}`;
      const previous = seen.current.get(person.id);
      if (previous !== undefined && previous !== signature && previous.startsWith(`${board.serviceDate}|`)) changed.add(person.id);
      seen.current.set(person.id, signature);
    }
    if (changed.size === 0) return;
    setFlash(changed);
    const timer = window.setTimeout(() => setFlash(new Set()), 900);
    return () => window.clearTimeout(timer);
  }, [board]);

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
        <div className="brand">
          <a
            className="wm"
            href="/"
            onClick={(event) => {
              if (modifiedClick(event)) return;
              event.preventDefault();
              go("/");
            }}
          >
            <Wordmark />
          </a>
          <span className="ops-mark">Operations</span>
        </div>
        <span className="nav-r">
          <button className="nav-quiet" type="button" disabled={busy} onClick={() => void apply("/api/demo/reset", {})}>
            Reset demo
          </button>
        </span>
      </header>
      {needsPasscode ? <PasscodeGate error={passcodeError} onSubmit={submitPasscode} /> : null}
      {needsPasscode ? null : (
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
            {!board && !error ? <p className="quiet-status pad">Loading the day.</p> : null}
            {board?.jobs.map((job) => (
              <JobCard
                key={job.id}
                job={job}
                busy={busy}
                showDrop={!headerDrop && dropTargetId(job) !== null}
                go={go}
                onReview={(decision) => void apply(`/api/jobs/${encodeURIComponent(job.id)}/review`, { decision })}
                onDrop={() => dropJob(job)}
                onProgress={(step) => void apply(`/api/jobs/${encodeURIComponent(job.id)}/progress`, { step })}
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
            {board ? <DateSwitch dates={board.dates} selected={board.serviceDate} onChoose={chooseDate} /> : null}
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
      )}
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
  onProgress,
}: {
  job: BoardJob;
  busy: boolean;
  showDrop: boolean;
  go: (path: string) => void;
  onReview: (decision: "approve" | "hold") => void;
  onDrop: () => void;
  onProgress: (step: "on_the_way" | "done") => void;
}) {
  const actions = reviewActions(job.status);
  const progress = progressActions(job.status);
  const posture = postureLabel(job.status);
  const shift = showsCrewDetail(job.status);
  const pay = shift ? crewPayLine(job.pay) : null;
  const why = job.guestReviewNote ?? job.reviewMessages[0] ?? null;
  const extra = job.guestReviewNote ? job.reviewMessages : job.reviewMessages.slice(1);
  const log = operatorLog(job.updates);
  const checked = checkedMark(job.updates);
  const held = job.status === "held";
  const showActs = actions.approve || posture || held || showDrop || progress.onTheWay || progress.done;

  return (
    <article className="job-item">
      <header className="job-id">
        <h2>{job.street}</h2>
        <p className="job-meta">
          {job.homeLabel} · {job.guestLabel} guests · ${job.total}
        </p>
      </header>
      {job.guestReviewNote ? <p className="mismatch">Note mismatch</p> : null}
      {showActs ? (
        <div className="acts">
          {actions.approve ? (
            <motion.button className="btn primary sm" type="button" disabled={busy} onClick={() => onReview("approve")} {...press}>
              Approve & dispatch
            </motion.button>
          ) : null}
          {actions.hold ? (
            <button className="textlink" type="button" disabled={busy} onClick={() => onReview("hold")}>
              Hold
            </button>
          ) : null}
          {held ? <span className="held">On hold</span> : null}
          {posture ? <span className="held">{posture}</span> : null}
          {progress.onTheWay ? (
            <motion.button className="btn" type="button" disabled={busy} onClick={() => onProgress("on_the_way")} {...press}>
              On my way
            </motion.button>
          ) : null}
          {progress.done ? (
            <motion.button className="btn primary" type="button" disabled={busy} onClick={() => onProgress("done")} {...press}>
              Done
            </motion.button>
          ) : null}
          {showDrop ? (
            <button className="quiet-link" type="button" disabled={busy} onClick={onDrop}>
              Simulate drop
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="job-notes">
        <p className="aside-line">{automationLine(job.automation)}</p>
        {checked ? <p className="micro">{checked}</p> : null}
        {why ? <p className="aside-line">{why}</p> : null}
        {shift && job.routeNote.length > 0 ? (
          <ol className="route">
            {job.routeNote.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
        ) : null}
        {job.crewNote ? <p className="aside-line">{job.crewNote}</p> : null}
        {extra.map((line) => (
          <p className="aside-line" key={line}>
            {line}
          </p>
        ))}
      </div>
      <div className="job-kit">
        {pay && job.pay.crewPay ? (
          <p className="aside-line pay-strong nums">
            <PriceFlow cents={centsFromPrice(job.pay.crewPay)} /> crew · <PriceFlow cents={centsFromPrice(job.pay.perCleaner)} /> each
          </p>
        ) : (
          <p className="aside-line nums">
            ${job.pay.perCleaner} each · ${job.pay.hourly}/hr
          </p>
        )}
        {job.supplies.length > 0 ? <p className="aside-line">Supplies: {job.supplies.join(", ")}.</p> : null}
      </div>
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
      <span className="nm">{person.name}</span>
      <span className={statusClass(person.sunday)}>{sundayLabel(person.sunday)}</span>
      <span className={assigned ? "roster-place" : "faint"}>{person.shortPlace ?? "—"}</span>
      <span className={assigned ? "roster-pay nums" : "faint nums"}>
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

function statusClass(status: SundayStatus): string {
  switch (status) {
    case "assigned":
      return "micro ink";
    case "bench":
    case "off":
      return "micro";
    default:
      return assertNever(status);
  }
}

function modifiedClick(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; button: number }): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}
