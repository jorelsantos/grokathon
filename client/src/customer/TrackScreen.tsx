import { formatPrice } from "../../../domain/money.ts";
import { noticeLines, trackHeadline, whenLine } from "./model.ts";
import { MissingBooking } from "./QuoteScreen.tsx";
import { useCustomerJob } from "./useJob.ts";

type TrackScreenProps = { jobId: string; go: (path: string) => void };

export function TrackScreen({ jobId, go }: TrackScreenProps) {
  const loaded = useCustomerJob(jobId);
  if (loaded.missing) return <MissingBooking go={go} />;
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

  const showNotes = job.status === "needs_review" || job.status === "held";
  const notes = showNotes ? noticeLines(job, job.quote.totalCents) : [];

  return (
    <main className="track fadein">
      <h1>{trackHeadline(job.status)}</h1>
      <p className="where">{job.address || "Ann Arbor"}</p>
      <p className="when">{whenLine(job)}</p>
      <p className="price">
        ${formatPrice(job.quote.totalCents)} <span>flat price</span>
      </p>
      {notes.map((line) => (
        <p className="note" key={line}>
          {line}
        </p>
      ))}
    </main>
  );
}
