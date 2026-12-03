import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

export type SelectOption = { value: string; label: string };

type SelectProps = {
  id?: string;
  labelledBy: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
};

export function Select({ id, labelledBy, value, options, onChange, placeholder }: SelectProps) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const choices: SelectOption[] = placeholder ? [{ value: "", label: placeholder }, ...options] : [...options];
  const selectedIndex = Math.max(0, choices.findIndex((option) => option.value === value));
  const selected = choices[selectedIndex];

  useEffect(() => {
    if (!open) return;
    function onPointer(event: globalThis.MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    return () => document.removeEventListener("mousedown", onPointer);
  }, [open]);

  function choose(index: number) {
    const next = choices[index];
    if (!next) return;
    onChange(next.value);
    setOpen(false);
  }

  function move(key: string) {
    setOpen(true);
    setActive((current) => {
      const start = open ? current : selectedIndex;
      if (key === "Home") return 0;
      if (key === "End") return Math.max(0, choices.length - 1);
      const delta = key === "ArrowDown" ? 1 : -1;
      return (start + delta + choices.length) % choices.length;
    });
  }

  function onKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      event.preventDefault();
      move(event.key);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (!open) {
        setActive(selectedIndex);
        setOpen(true);
        return;
      }
      choose(active);
    }
  }

  return (
    <div ref={rootRef} className="custom-select">
      <button
        id={id}
        type="button"
        className="pick-btn"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={labelledBy}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onClick={() => {
          setActive(selectedIndex);
          setOpen((current) => !current);
        }}
        onKeyDown={onKey}
      >
        <span className={value === "" ? "pick-placeholder" : undefined}>{selected?.label ?? ""}</span>
        <svg className="pick-chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>
      <ul id={listId} className="pick-list" role="listbox" hidden={!open}>
        {choices.map((option, index) => {
          const selectedOption = option.value === value;
          const className = selectedOption ? "pick-option sel" : index === active ? "pick-option active" : "pick-option";
          return (
            <li
              id={`${listId}-${index}`}
              key={`${option.value}:${index}`}
              role="option"
              aria-selected={selectedOption}
              className={className}
              onClick={() => choose(index)}
            >
              {option.label}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
