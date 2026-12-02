import { DateSwitch } from "./DateSwitch.tsx";
import { isShiftJob, progressActions } from "./model.ts";
import { PasscodeGate } from "./PasscodeGate.tsx";
import { useOpsBoard } from "./useOpsBoard.ts";

type CrewBoardProps = { go: (path: string) => void };

export function CrewBoard({ go }: CrewBoardProps) {
  const { board, error, busy, needsPasscode, passcodeError, apply, chooseDate, submitPasscode } = useOpsBoard();
  const jobs = board?.jobs.filter((job) => isShiftJob(job.status)) ?? [];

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
          <span>Crew</span>
        </a>
        <a
          className="nav-link"
          href="/ops"
          onClick={(event) => {
            if (modifiedClick(event)) return;
            event.preventDefault();
            go("/ops");
          }}
        >
          Ops
        </a>
      </header>
      {needsPasscode ? <PasscodeGate error={passcodeError} onSubmit={submitPasscode} /> : null}
      {needsPasscode ? null : (
        <main className="crew">
          <h1>{board?.serviceDateLabel ?? "Today"}</h1>
          {board ? <DateSwitch dates={board.dates} selected={board.serviceDate} onChoose={chooseDate} /> : null}
          {error ? (
            <p className="warn" role="alert">
              {error}
            </p>
          ) : null}
          {!board && !error ? <p className="quiet-status">Loading the day.</p> : null}
          {board && jobs.length === 0 ? <p className="quiet-status">No jobs are out yet.</p> : null}
          {jobs.map((job) => {
            const actions = progressActions(job.status);
            const lead = job.crew.find((person) => person.lead);
            const pay = job.pay.crewPay ? `$${job.pay.crewPay} crew · $${job.pay.perCleaner} each` : `$${job.pay.perCleaner} each`;
            return (
              <article className="crew-card" key={job.id}>
                <h2>{job.address}</h2>
                <p className="job-meta">
                  {job.arrivalWindow}
                  {lead ? ` · ${lead.name} leads` : ""}
                </p>
                {job.routeNote.length > 0 ? (
                  <ol className="route">
                    {job.routeNote.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ol>
                ) : null}
                {job.supplies.length > 0 ? <p className="aside-line">Supplies: {job.supplies.join(", ")}.</p> : null}
                <p className="aside-line">Crew pay {pay}</p>
                {actions.onTheWay || actions.done ? (
                  <div className="acts">
                    {actions.onTheWay ? (
                      <button
                        className="btn sm"
                        type="button"
                        disabled={busy}
                        onClick={() => void apply(`/api/jobs/${encodeURIComponent(job.id)}/progress`, { step: "on_the_way" })}
                      >
                        On my way
                      </button>
                    ) : null}
                    {actions.done ? (
                      <button
                        className="btn primary sm"
                        type="button"
                        disabled={busy}
                        onClick={() => void apply(`/api/jobs/${encodeURIComponent(job.id)}/progress`, { step: "done" })}
                      >
                        Done
                      </button>
                    ) : null}
                  </div>
                ) : null}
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
              </article>
            );
          })}
        </main>
      )}
    </>
  );
}

function modifiedClick(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; button: number }): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}
