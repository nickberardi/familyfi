import { weekdayName } from "@/i18n/format";
import { useWords } from "@/i18n/WordsProvider";

/**
 * Seven day toggles — 28px squares, accent fill when selected.
 *
 * Shared by the Rules rows and the New rule sheet, which previously carried two
 * separate copies of the same markup.
 */

const DAYS = [0, 1, 2, 3, 4, 5, 6];

export function DayPicker({
  days,
  onToggle,
  disabled = false,
}: {
  days: number[];
  onToggle: (day: number) => void;
  disabled?: boolean;
}) {
  const words = useWords();
  return (
    <div className="flex min-w-0 flex-wrap gap-1" role="group" aria-label={words.t("rules.windowDays")}>
      {DAYS.map((day) => {
        const name = weekdayName(day, "long", words);
        const on = days.includes(day);
        return (
          <button
            key={day}
            type="button"
            aria-pressed={on}
            aria-label={name}
            disabled={disabled}
            onClick={() => onToggle(day)}
            className="flex h-8 w-8 items-center justify-center rounded-[7px] border text-[14px] font-semibold disabled:cursor-not-allowed disabled:opacity-[var(--ff-disabled-opacity)]"
            style={{
              background: on ? "var(--ff-accent)" : "var(--ff-card)",
              color: on ? "var(--ff-ink-on-fill)" : "var(--ff-ink-3)",
              borderColor: on ? "var(--ff-accent)" : "var(--ff-control-line)",
            }}
          >
            {name[0]}
          </button>
        );
      })}
    </div>
  );
}
