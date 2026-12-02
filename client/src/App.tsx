import { useEffect, useState } from "react";
import { InquiryScreen } from "./customer/InquiryScreen.tsx";
import { QuoteScreen } from "./customer/QuoteScreen.tsx";
import { TrackScreen } from "./customer/TrackScreen.tsx";
import { PinIcon } from "./customer/icons.tsx";
import { CrewBoard } from "./ops/CrewBoard.tsx";
import { OpsBoard } from "./ops/OpsBoard.tsx";
import { routeFromPath } from "./route.ts";

export function App() {
  const [path, setPath] = useState(() => window.location.pathname);
  const route = routeFromPath(path);

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  function go(next: string) {
    const url = new URL(next, window.location.origin);
    window.history.pushState({}, "", `${url.pathname}${url.search}`);
    setPath(url.pathname);
  }

  return (
    <>
      {route.name === "ops" || route.name === "crew" ? null : (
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
          </a>
          {route.name === "track" ? null : (
            <div className="nav-r">
              <span className="loc">
                <PinIcon />
                Ann Arbor, MI
              </span>
              <a
                className="nav-link"
                href="/crew"
                onClick={(event) => {
                  if (modifiedClick(event)) return;
                  event.preventDefault();
                  go("/crew");
                }}
              >
                Crew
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
            </div>
          )}
        </header>
      )}
      {route.name === "inquiry" ? <InquiryScreen go={go} /> : null}
      {route.name === "quote" ? <QuoteScreen jobId={route.jobId} go={go} /> : null}
      {route.name === "track" ? <TrackScreen jobId={route.jobId} go={go} /> : null}
      {route.name === "ops" ? <OpsBoard go={go} /> : null}
      {route.name === "crew" ? <CrewBoard go={go} /> : null}
    </>
  );
}

function modifiedClick(event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; button: number }): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}
