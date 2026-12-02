import { useRef, useState } from "react";
import { ADD_ON_IDS, GUEST_TIERS, HOME_SIZES, homeHint, homeLabel, type AddOnId } from "../../../domain/types.ts";
import { postInquiry } from "./api.ts";
import { CheckIcon, ChevronIcon, ImageIcon, PlusIcon, UpIcon } from "./icons.tsx";
import {
  ARRIVALS,
  INCLUDED_LINE,
  SAMPLE_LABEL,
  addOnDetail,
  addOnSummary,
  appendPhotos,
  emptyDraft,
  guestLabel,
  inquiryGap,
  mentionedAddOns,
  recallDraft,
  rememberDraft,
  sampleDraft,
  selectedAddOns,
  toWire,
  toggleMode,
  type InquiryDraft,
} from "./model.ts";

type InquiryScreenProps = { go: (path: string) => void };

export function InquiryScreen({ go }: InquiryScreenProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<InquiryDraft>(() => recallDraft() ?? emptyDraft());
  const [trayOpen, setTrayOpen] = useState(() => trayStartsOpen(recallDraft() ?? emptyDraft()));
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const selected = selectedAddOns(draft.note, draft.modes);
  const mentioned = mentionedAddOns(draft.note);
  const hint = draft.homeSize ? homeHint(draft.homeSize) : "";

  function commit(next: InquiryDraft, openTray = trayOpen) {
    setDraft(next);
    rememberDraft(next);
    setTrayOpen(openTray);
    setError("");
  }

  function openPhotos() {
    setTrayOpen(true);
    fileRef.current?.click();
  }

  function onFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const incoming = [...list].map((file) => ({ name: file.name, type: file.type }));
    commit({ ...draft, photos: appendPhotos(draft.photos, incoming) }, true);
    if (fileRef.current) fileRef.current.value = "";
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
    <main className="stage fadein">
      <h1 className="hero">
        <span>Last night was fun.</span>
        Let us handle this morning.
      </h1>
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
            <button className="addphoto" type="button" onClick={openPhotos}>
              <PlusIcon />
              Add photos
            </button>
            <button className="send" type="submit" disabled={pending}>
              Get instant quote
              <span className="ar" aria-hidden="true">
                <UpIcon />
              </span>
            </button>
          </div>
        </div>
        <button
          className="sample"
          type="button"
          onClick={() => {
            const next = sampleDraft();
            commit(next, true);
          }}
        >
          {SAMPLE_LABEL}
        </button>
        <div className="quick">
          <div className="row" role="group" aria-label="Home size">
            <span className="l">Home size</span>
            {HOME_SIZES.map((id) => (
              <button
                key={id}
                className={draft.homeSize === id ? "opt sel" : "opt"}
                type="button"
                aria-pressed={draft.homeSize === id}
                onClick={() => commit({ ...draft, homeSize: id })}
              >
                {homeLabel(id)}
              </button>
            ))}
            {hint ? <span className="s">{hint}</span> : null}
          </div>
          <div className="row" role="group" aria-label="Guest count">
            <span className="l">Guest count</span>
            {GUEST_TIERS.map((id) => (
              <button
                key={id}
                className={draft.guestTier === id ? "opt sel" : "opt"}
                type="button"
                aria-pressed={draft.guestTier === id}
                onClick={() => commit({ ...draft, guestTier: id })}
              >
                {guestLabel(id)}
              </button>
            ))}
          </div>
          <div className="row">
            <label className="l" htmlFor="address">
              Address
            </label>
            <input
              id="address"
              className="addr"
              autoComplete="street-address"
              value={draft.address}
              onChange={(event) => commit({ ...draft, address: event.target.value })}
            />
          </div>
          <div className="row" role="group" aria-label="Arrival">
            <span className="l">Arrival</span>
            {ARRIVALS.map((arrival) => (
              <button
                key={arrival.id}
                className={draft.arrivalId === arrival.id ? "opt sel" : "opt"}
                type="button"
                aria-pressed={draft.arrivalId === arrival.id}
                onClick={() => commit({ ...draft, arrivalId: arrival.id })}
              >
                {arrival.label}
              </button>
            ))}
          </div>
        </div>
        <div className={trayOpen ? "tray open" : "tray"}>
          <button
            className="th"
            type="button"
            aria-expanded={trayOpen}
            onClick={() => setTrayOpen((open) => !open)}
          >
            <span className="t">Add-ons & photos</span>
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
                <div className="drop-col">
                  <button className="drop" type="button" onClick={openPhotos}>
                    <b>
                      <ImageIcon />
                      Drop photos here
                    </b>
                    <span>Helps us spot hazards and extras</span>
                  </button>
                  {draft.photos.length > 0 ? <p className="files">{draft.photos.map((photo) => photo.name).join(", ")}</p> : null}
                </div>
                <p className="included">{INCLUDED_LINE}</p>
              </div>
            </div>
          </div>
        </div>
        <input
          ref={fileRef}
          className="file"
          type="file"
          accept="image/*"
          multiple
          aria-label="Photos"
          onChange={(event) => onFiles(event.target.files)}
        />
      </form>
      {error ? (
        <p className="warn" role="alert">
          {error}
        </p>
      ) : null}
    </main>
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
