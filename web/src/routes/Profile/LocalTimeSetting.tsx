import { Switch } from "../../components/Switch";
import { timeInZone } from "../../core/dates";
import { useMinuteClock } from "../../hooks/useMinuteClock";

// The profile editor's switch for showing what time it is for the person
// on their profile. The zone is the device's own report, never typed in.
export function LocalTimeSetting({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const now = useMinuteClock();
  return (
    <section className="user-profile-section">
      <h2 className="eyebrow">Local time</h2>
      <label className="toggle-row">
        <Switch
          id="show-local-time"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          aria-describedby="show-local-time-hint"
        />
        <span>Show my local time</span>
      </label>
      <p className="muted small" id="show-local-time-hint">
        Shows what time it is for you on your profile: {timeInZone(now)} right
        now.
      </p>
    </section>
  );
}
