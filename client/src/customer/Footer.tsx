import { EnvelopeSimple } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";

type FooterPanel = "about" | "jobs" | "contact";

const MAIL = "mailto:hello@spiffycleanups.com";

const PANELS: Record<FooterPanel, { title: string; paragraphs: readonly string[] }> = {
  about: {
    title: "About",
    paragraphs: [
      "Spiffy Cleanups is the morning-after crew for Ann Arbor parties. You book a flat-rate quote, pick an arrival window, and we leave the place ready for class.",
      "One employed crew. Transparent prices. Next-morning windows.",
    ],
  },
  jobs: {
    title: "Jobs",
    paragraphs: [
      "Spiffy hires students for early-morning cleanup shifts around Ann Arbor. You walk a set route with the crew. We bring the supplies.",
      "Write with your year and the mornings you can start.",
    ],
  },
  contact: {
    title: "Contact",
    paragraphs: ["Email the crew. We reply the same school day."],
  },
};

function BubbleCluster() {
  return (
    <svg width="80" height="60" viewBox="0 0 80 60" fill="none" aria-hidden="true">
      <circle cx="20" cy="43" r="16" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="15" cy="33" r="2" fill="currentColor" />
      <circle cx="42" cy="19" r="14" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="37" cy="11" r="1.7" fill="currentColor" />
      <circle cx="63" cy="52" r="7.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="60" cy="47" r="0.9" fill="currentColor" />
    </svg>
  );
}

export function SiteFooter() {
  const [panel, setPanel] = useState<FooterPanel | null>(null);
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const copy = panel ? PANELS[panel] : null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!panel || !dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [panel]);

  return (
    <footer className="site-footer">
      <div className="footer-wave-wrap" aria-hidden="true">
        <div className="footer-wave" />
        <span className="footer-bubbles footer-bubbles-l">
          <BubbleCluster />
        </span>
        <span className="footer-bubbles footer-bubbles-r">
          <BubbleCluster />
        </span>
      </div>
      <div className="footer-body">
        <img src="/logo.png" alt="Spiffy" className="footer-logo" />
        <span className="footer-copy">© 2026 SPIFFY CLEANUPS, LLC</span>
        <nav className="footer-links" aria-label="Footer">
          <button className="footer-link" type="button" onClick={() => setPanel("about")}>
            About
          </button>
          <button className="footer-link" type="button" onClick={() => setPanel("jobs")}>
            Jobs
          </button>
          <button className="footer-link" type="button" onClick={() => setPanel("contact")}>
            Contact
          </button>
        </nav>
        <a className="footer-icon" href={MAIL} aria-label="Email hello@spiffycleanups.com">
          <EnvelopeSimple size={20} weight="fill" aria-hidden="true" />
        </a>
      </div>
      {copy ? (
        <dialog
          ref={dialogRef}
          className="sheet"
          aria-labelledby={titleId}
          onClose={() => setPanel(null)}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPanel(null);
          }}
        >
          <h2 id={titleId}>{copy.title}</h2>
          {copy.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
          <a href={MAIL}>hello@spiffycleanups.com</a>
          <button className="btn primary sheet-close" type="button" onClick={() => setPanel(null)}>
            Close
          </button>
        </dialog>
      ) : null}
    </footer>
  );
}
