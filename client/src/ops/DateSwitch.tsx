import type { ServiceDay } from "./model.ts";

type DateSwitchProps = {
  dates: readonly ServiceDay[];
  selected: string;
  onChoose: (date: string) => void;
};

export function DateSwitch({ dates, selected, onChoose }: DateSwitchProps) {
  if (dates.length === 0) return null;
  return (
    <div className="dates">
      <label className="l" htmlFor="ops-date">
        Service date
      </label>
      <select
        id="ops-date"
        className="pick"
        value={selected}
        onChange={(event) => onChoose(event.target.value)}
      >
        {dates.map((day) => (
          <option key={day.date} value={day.date}>
            {day.label}
          </option>
        ))}
      </select>
    </div>
  );
}
