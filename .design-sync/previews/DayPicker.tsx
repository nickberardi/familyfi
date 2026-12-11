import { useState } from "react";
import { DayPicker } from "familyfi-design-system";
export const SchoolNights = () => {
  const [days, set] = useState([1, 2, 3, 4, 5]);
  return <DayPicker days={days} onToggle={(day) => set(days.includes(day) ? days.filter((d) => d !== day) : [...days, day])} />;
};
export const Disabled = () => <DayPicker days={[0, 6]} onToggle={() => {}} disabled />;
