import { useEffect, useState } from "react";

type RosterPerson = {
  id: string;
  name: string;
  sunday: "assigned" | "bench" | "off";
  shortPlace: string | null;
  pay: { perCleaner: string; hourly: string } | null;
};

type Job = {
  id: string;
  address: string;
  status: string;
  quote: { total: string };
  bumpMessage: string | null;
  arrivalWindow: string;
  homeLabel: string;
  guestTier: string;
};

type Board = {
  serviceDateLabel: string;
  needsReview: number;
  roster: RosterPerson[];
  jobs: Job[];
};

const sundayLabel: Record<RosterPerson["sunday"], string> = {
  assigned: "Assigned",
  bench: "Bench",
  off: "Off",
};

function statusLabel(status: string): string {
  switch (status) {
    case "quoted":
      return "Quoted";
    case "needs_review":
      return "Needs review";
    case "confirmed":
      return "Confirmed";
    case "dispatched":
      return "Dispatched";
    case "held":
      return "On hold";
    default:
      return status;
  }
}

export function App() {
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState("");

  async function load() {
    const [healthResponse, stateResponse] = await Promise.all([fetch("/api/health"), fetch("/api/state")]);
    if (!healthResponse.ok || !stateResponse.ok) throw new Error("The API did not answer.");
    const healthBody = (await healthResponse.json()) as { ok?: boolean };
    if (!healthBody.ok) throw new Error("The API did not answer.");
    setBoard((await stateResponse.json()) as Board);
  }

  useEffect(() => {
    load().catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : "The API did not answer.");
    });
  }, []);

  async function resetDemo() {
    setError("");
    const response = await fetch("/api/demo/reset", { method: "POST" });
    if (!response.ok) {
      setError("Reset did not finish.");
      return;
    }
    setBoard((await response.json()) as Board);
  }

  const job = board?.jobs[0];

  return (
    <>
      <header className="nav">
        <div className="wordmark">Spiffy</div>
        <div className="market">Ann Arbor, MI</div>
      </header>
      <main>
        <h1>Sunday crew</h1>
        <p className="lede">{board?.serviceDateLabel ?? "Sunday"} indoor party cleanup.</p>
        {error ? <p className="error">{error}</p> : null}
        {job ? (
          <section className="card">
            <div className="row">
              <div>
                <div>{job.address}</div>
                <div className="muted">
                  {job.homeLabel}, {job.guestTier} guests · {job.arrivalWindow}
                </div>
              </div>
              <div className="price">${job.quote.total}</div>
            </div>
            <p>{job.bumpMessage}</p>
            <p className="muted">
              {statusLabel(job.status)} · {board?.needsReview ?? 0} waiting for review
            </p>
          </section>
        ) : null}
        <div className="row">
          <h2>Roster</h2>
          <button className="button" type="button" onClick={() => void resetDemo()}>
            Reset demo
          </button>
        </div>
        <table>
          <thead>
            <tr>
              <th>Cleaner</th>
              <th>Sunday</th>
              <th>Job</th>
              <th>Pay</th>
            </tr>
          </thead>
          <tbody>
            {board?.roster.map((person) => (
              <tr key={person.id}>
                <td>{person.name}</td>
                <td>{sundayLabel[person.sunday]}</td>
                <td>{person.shortPlace ?? "—"}</td>
                <td>{person.pay ? `$${person.pay.perCleaner} ~$${person.pay.hourly}/hr` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </main>
    </>
  );
}
