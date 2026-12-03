import { Select } from "../Select.tsx";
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
      <label className="l" id="ops-date-label" htmlFor="ops-date">
        Service date
      </label>
      <Select
        id="ops-date"
        labelledBy="ops-date-label"
        value={selected}
        options={dates.map((day) => ({ value: day.date, label: day.label }))}
        onChange={onChoose}
      />
    </div>
  );
}
