import type { ServiceDay } from "./model.ts";

type DateSwitchProps = {
  dates: readonly ServiceDay[];
  selected: string;
  onChoose: (date: string) => void;
};

export function DateSwitch({ dates, selected, onChoose }: DateSwitchProps) {
  if (dates.length === 0) return null;
  return (
    <div className="dates" role="group" aria-label="Service date">
      {dates.map((day) => (
        <button
          key={day.date}
          className={day.date === selected ? "day sel" : "day"}
          type="button"
          aria-pressed={day.date === selected}
          onClick={() => onChoose(day.date)}
        >
          {day.label}
        </button>
      ))}
    </div>
  );
}
