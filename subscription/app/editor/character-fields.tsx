'use client';

import { EQUIPMENT_SLOTS, type EquipmentSlotKey } from '@/lib/character-options';
import { CHARACTER_NAME_MAX_LENGTH } from '@/lib/character-rules';

type Equipment = Record<EquipmentSlotKey, string>;

/** The subscriber reference shown beside every editor's introduction. */
export function ReferenceCard({ reference }: { reference: string }) {
  return (
    <div className="reference-card">
      <span>Campaign record</span>
      <code>{reference}</code>
      <small>Assigned from your subscriber record</small>
    </div>
  );
}

interface DisplayNameFieldProps {
  value: string;
  placeholder: string;
  onChange: (displayName: string) => void;
}

/** The in-game name, shown with its unlocalised `{=!}` prefix and a character counter. */
export function DisplayNameField({ value, placeholder, onChange }: DisplayNameFieldProps) {
  return (
    <label className="field field-wide">
      <span>Display name</span>
      <div className="prefixed-input">
        <span aria-hidden="true">{'{=!}'}</span>
        <input
          value={value}
          onChange={(event) => onChange(event.target.value.slice(0, CHARACTER_NAME_MAX_LENGTH))}
          placeholder={placeholder}
          maxLength={CHARACTER_NAME_MAX_LENGTH}
          required
        />
      </div>
      <p className="field-help">
        {value.length}/{CHARACTER_NAME_MAX_LENGTH} characters
      </p>
    </label>
  );
}

interface SexSelectProps {
  isFemale: boolean;
  onChange: (isFemale: boolean) => void;
}

/** The Male/Female select shared by every editor, mapped to the XML's `is_female` boolean. */
export function SexSelect({ isFemale, onChange }: SexSelectProps) {
  return (
    <label className="field">
      <span>Character sex</span>
      <select
        value={isFemale ? 'true' : 'false'}
        onChange={(event) => onChange(event.target.value === 'true')}
      >
        <option value="false">Male</option>
        <option value="true">Female</option>
      </select>
    </label>
  );
}

interface EquipmentSlotSelectsProps {
  equipment: Equipment;
  options: Record<EquipmentSlotKey, readonly string[]>;
  renderLabel: (itemId: string) => string;
  onChange: (equipment: Equipment) => void;
}

/** One optional item select per equipment slot; None leaves the slot out of the XML. */
export function EquipmentSlotSelects({
  equipment,
  options,
  renderLabel,
  onChange,
}: EquipmentSlotSelectsProps) {
  return (
    <div className="equipment-grid">
      {EQUIPMENT_SLOTS.map(({ key, label }) => (
        <label className="field" key={key}>
          <span>{label}</span>
          <select
            value={equipment[key]}
            onChange={(event) => onChange({ ...equipment, [key]: event.target.value })}
          >
            <option value="">None</option>
            {options[key].map((itemId) => (
              <option value={itemId} key={itemId}>{renderLabel(itemId)}</option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}
