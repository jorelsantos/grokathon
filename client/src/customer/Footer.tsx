import { EnvelopeSimple, InstagramLogo, TiktokLogo } from "@phosphor-icons/react";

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
        <nav className="footer-links" aria-label="Footer navigation">
          <a href="#" className="footer-link">ABOUT</a>
          <a href="#" className="footer-link">JOBS</a>
          <a href="#" className="footer-link">CONTACT</a>
        </nav>
        <div className="footer-social">
          <a href="#" className="footer-icon" aria-label="TikTok">
            <TiktokLogo size={20} weight="fill" aria-hidden="true" />
          </a>
          <a href="#" className="footer-icon" aria-label="Instagram">
            <InstagramLogo size={20} aria-hidden="true" />
          </a>
          <a href="mailto:" className="footer-icon" aria-label="Email us">
            <EnvelopeSimple size={20} weight="fill" aria-hidden="true" />
          </a>
        </div>
      </div>
    </footer>
  );
}
