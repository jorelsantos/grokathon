import { AnimatePresence, motion } from "motion/react";
import { GraduationCap, Sparkle, ThumbsUp } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { checkAddress, confirmLine } from "../../../domain/address.ts";
import { dateLabel, serviceDateChoices } from "../../../domain/dates.ts";
import { ADD_ON_IDS, GUEST_TIERS, HOME_SIZES, homeHint, homeLabel, type AddOnId } from "../../../domain/types.ts";
import { Select } from "../Select.tsx";
import { crisp, press, reveal } from "../craft.tsx";
import { postInquiry } from "./api.ts";
import { SiteFooter } from "./Footer.tsx";
import { CheckIcon, ChevronIcon, UpIcon } from "./icons.tsx";
import {
  APARTMENT_DEMO_LABEL,
  ARRIVALS,
  FRAT_DEMO_LABEL,
  INCLUDED_LINE,
  addOnDetail,
  addOnSummary,
  apartmentDemo,
  emptyDraft,
  fratDemo,
  guestLabel,
  guestTierHint,
  inquiryGap,
  mentionedAddOns,
  recallDraft,
  rememberDraft,
  selectedAddOns,
  toWire,
  toggleMode,
  type InquiryDraft,
} from "./model.ts";

type InquiryScreenProps = { go: (path: string) => void };

export function InquiryScreen({ go }: InquiryScreenProps) {
  const [draft, setDraft] = useState<InquiryDraft>(() => recallDraft() ?? emptyDraft());
  const [trayOpen, setTrayOpen] = useState(() => trayStartsOpen(recallDraft() ?? emptyDraft()));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const selected = selectedAddOns(draft.note, draft.modes);
  const mentioned = mentionedAddOns(draft.note);
  const hint = draft.homeSize ? homeHint(draft.homeSize) : "";
  const dates = serviceDateChoices(draft.serviceDate, new Date());
  const address = checkAddress(draft.address);
  const guestHint = guestTierHint(draft.note, draft.guestTier);

  function commit(next: InquiryDraft, openTray = trayOpen) {
    setDraft(next);
    rememberDraft(next);
    setTrayOpen(openTray);
    setError("");
  }

  async function submit() {
    const gap = inquiryGap(draft);
    if (gap) {
      setError(gap);
      return;
    }
    const body = toWire(draft);
    if (!body || pending) return;
    setPending(true);
    setError("");
    const result = await postInquiry(body);
    setPending(false);
    if (!result.ok) {
      if (!result.aborted) setError(result.error);
      return;
    }
    go(`/quote/${encodeURIComponent(result.job.id)}`);
  }

  return (
    <>
    <main className="stage fadein">
      <div className="hero-split">
        <div className="hero-left">
          <h1 className="hero">
            <span>WE CLEAN.</span>
            YOU DON'T LIFT A FINGER.
          </h1>
          <p className="hero-sub">Party tonight. Spiffy tomorrow. We're the college cleanup service that handles the aftermath so you don't have to.</p>
        </div>
        <div className="hero-right">
          <div className="mascot-frame">
            <img src="/mascot.png" alt="Spiffy mascot" />
          </div>
        </div>
      </div>
      <section className="features">
        <div className="feat">
          <div className="feat-icon">
            <GraduationCap size={30} weight="fill" aria-hidden="true" />
          </div>
          <h3 className="feat-title">campus trusted</h3>
          <p className="feat-sub">always reliable</p>
        </div>
        <div className="feat">
          <div className="feat-icon">
            <Sparkle size={30} weight="fill" aria-hidden="true" />
          </div>
          <h3 className="feat-title">truly spotless</h3>
          <p className="feat-sub">we don't miss a thing</p>
        </div>
        <div className="feat">
          <div className="feat-icon">
            <ThumbsUp size={30} weight="fill" aria-hidden="true" />
          </div>
          <h3 className="feat-title">no stress</h3>
          <p className="feat-sub">focus on the party</p>
        </div>
      </section>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="box">
          <textarea
            aria-label="Describe the party and the cleanup"
            placeholder="Describe the party, the place, and when you need us…"
            spellCheck={false}
            value={draft.note}
            onChange={(event) => commit({ ...draft, note: event.target.value })}
          />
          <div className="bar">
            <motion.button className="send" type="submit" disabled={pending} {...press}>
              Get instant quote
              <span className="ar" aria-hidden="true">
                <UpIcon />
              </span>
            </motion.button>
          </div>
        </div>
        <div className="samples">
          <button
            className="sample"
            type="button"
            onClick={() => {
              commit(fratDemo(), true);
            }}
          >
            {FRAT_DEMO_LABEL}
          </button>
          <button
            className="sample"
            type="button"
            onClick={() => {
              commit(apartmentDemo(), true);
            }}
          >
            {APARTMENT_DEMO_LABEL}
          </button>
        </div>
        <div className="quick">
          <Segmented
            label="Home size"
            layoutId="home-size"
            value={draft.homeSize}
            options={HOME_SIZES.map((id) => ({ id, label: homeLabel(id) }))}
            onPick={(homeSize) => commit({ ...draft, homeSize })}
            aside={hint ? <span className="s">{hint}</span> : null}
          />
          <Segmented
            label="Guest count"
            layoutId="guest-count"
            value={draft.guestTier}
            options={GUEST_TIERS.map((id) => ({ id, label: guestLabel(id) }))}
            onPick={(guestTier) => commit({ ...draft, guestTier })}
          />
          <AnimatePresence initial={false}>
            {guestHint ? (
              <motion.p
                key="guest-hint"
                className="field-hint"
                initial={reveal.initial}
                animate={reveal.animate}
                transition={reveal.transition}
              >
                {guestHint.message}{" "}
                <button
                  className="inline-action"
                  type="button"
                  onClick={() => commit({ ...draft, guestTier: guestHint.tier })}
                >
                  {guestHint.action}
                </button>
              </motion.p>
            ) : null}
          </AnimatePresence>
          <div className="row">
            <label className="l" htmlFor="address">
              Address
            </label>
            <input
              id="address"
              className="addr"
              autoComplete="street-address"
              value={draft.address}
              onChange={(event) => commit({ ...draft, address: event.target.value, addressConfirmed: false })}
            />
          </div>
          <AnimatePresence initial={false}>
            {address.ready ? (
              <motion.button
                key="address-confirm"
                className="confirm-line"
                type="button"
                role="checkbox"
                aria-checked={draft.addressConfirmed}
                initial={reveal.initial}
                animate={reveal.animate}
                transition={reveal.transition}
                onClick={() => commit({ ...draft, addressConfirmed: !draft.addressConfirmed })}
              >
                <span className={draft.addressConfirmed ? "cb on" : "cb"} aria-hidden="true">
                  <CheckIcon />
                </span>
                <span>{confirmLine(address.serviceAddress)}</span>
              </motion.button>
            ) : null}
          </AnimatePresence>
          {!address.ready && draft.address.trim() ? <p className="field-hint">{address.hint}</p> : null}
          <div className="row">
            <label className="l" htmlFor="service-date">
              Service date
            </label>
            <Select
              id="service-date"
              value={draft.serviceDate}
              options={dates.map((iso) => ({ value: iso, label: dateLabel(iso) }))}
              onChange={(serviceDate) => commit({ ...draft, serviceDate })}
            />
          </div>
          <div className="row">
            <label className="l" htmlFor="arrival">
              Arrival
            </label>
            <Select
              id="arrival"
              value={draft.arrivalId ?? ""}
              options={ARRIVALS.map((arrival) => ({ value: arrival.id, label: arrival.label }))}
              onChange={(value) => {
                const arrivalId = ARRIVALS.find((item) => item.id === value)?.id ?? null;
                commit({ ...draft, arrivalId });
              }}
              placeholder="Choose a window"
            />
          </div>
        </div>
        <div className={trayOpen ? "tray open" : "tray"}>
          <button
            className="th"
            type="button"
            aria-expanded={trayOpen}
            onClick={() => setTrayOpen((open) => !open)}
          >
            <span className="t">Add-ons</span>
            <span className="s">{addOnSummary(selected)}</span>
            <span className="g" />
            <span className="chev">
              <ChevronIcon />
            </span>
          </button>
          <div className={trayOpen ? "collapse open" : "collapse"}>
            <div className="inner">
              <div className="tb">
                {ADD_ON_IDS.map((id) => (
                  <AddOnChoice
                    key={id}
                    id={id}
                    on={selected.includes(id)}
                    mentioned={mentioned.includes(id)}
                    onToggle={() => commit({ ...draft, modes: toggleMode(draft.note, draft.modes, id) })}
                  />
                ))}
                <p className="included">{INCLUDED_LINE}</p>
              </div>
            </div>
          </div>
        </div>
      </form>
      {error ? (
        <p className="warn" role="alert">
          {error}
        </p>
      ) : null}
    </main>
    <SiteFooter />
    </>
  );
}

function AddOnChoice({ id, on, mentioned, onToggle }: { id: AddOnId; on: boolean; mentioned: boolean; onToggle: () => void }) {
  const detail = addOnDetail(id);
  return (
    <button className="add" type="button" aria-pressed={on} onClick={onToggle}>
      <span className="n">{detail.label}</span>
      <span className="meta">
        <b>+${detail.price}</b> · adds about {detail.minutes} minutes
      </span>
      {mentioned ? <span className="meta">Mentioned in your note</span> : null}
      <span className={on ? "cb on" : "cb"} aria-hidden="true">
        <CheckIcon />
      </span>
    </button>
  );
}

function trayStartsOpen(draft: InquiryDraft): boolean {
  return selectedAddOns(draft.note, draft.modes).length > 0 || draft.photos.length > 0;
}

function Segmented<T extends string>({
  label,
  layoutId,
  value,
  options,
  onPick,
  aside,
}: {
  label: string;
  layoutId: string;
  value: T | null;
  options: readonly { id: T; label: string }[];
  onPick: (id: T) => void;
  aside?: ReactNode;
}) {
  return (
    <div className="row seg" role="group" aria-label={label}>
      <span className="l">{label}</span>
      <span className="seg-pills">
        {options.map((option) => {
          const on = value === option.id;
          return (
            <button
              key={option.id}
              className={on ? "opt sel" : "opt"}
              type="button"
              aria-pressed={on}
              onClick={() => onPick(option.id)}
            >
              {on ? (
                <motion.span
                  layoutId={layoutId}
                  className="opt-glider"
                  aria-hidden="true"
                  transition={crisp}
                />
              ) : null}
              <span className="opt-label">{option.label}</span>
            </button>
          );
        })}
      </span>
      {aside}
    </div>
  );
}
