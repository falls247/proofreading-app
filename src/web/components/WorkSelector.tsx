import type { WorkProfile } from "../../shared/schema";

interface Props {
  works: WorkProfile[];
  value: string | null;
  disabled?: boolean;
  onChange: (workId: string | null) => void;
}

const NONE = "__none__";

export function WorkSelector({ works, value, disabled, onChange }: Props) {
  return (
    <label>
      作品
      <select
        value={value ?? NONE}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === NONE ? null : e.target.value)}
      >
        {works.map((w) => (
          <option key={w.id} value={w.id}>
            {w.title}
          </option>
        ))}
        <option value={NONE}>作品なし（一般の校正）</option>
      </select>
    </label>
  );
}
