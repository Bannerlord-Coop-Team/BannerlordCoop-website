import Image from 'next/image';
import { equipmentItemName, type EquipmentPreviewSet } from '@/lib/equipment-preview';
import { EQUIPMENT_SLOTS } from '@/lib/character-options';
import { withBasePath } from '@/lib/base-path';

interface EquipmentPreviewProps {
  sets: EquipmentPreviewSet[];
}

/** Inventory images and names for the chosen items of each set, read from /public/equipment and the catalog. */
export function EquipmentPreview({ sets }: EquipmentPreviewProps) {
  return (
    <div className="outfit-preview" aria-label="Selected outfit preview">
      <div className="outfit-preview-heading">
        <strong>Selected outfit preview</strong>
        <span>Bannerlord&apos;s inventory images; pieces are shown individually.</span>
      </div>
      {sets.map((set) => {
        const selected = EQUIPMENT_SLOTS.flatMap(({ key, label }) => {
          const itemId = set.equipment[key];
          return itemId ? [{ itemId, label }] : [];
        });
        return (
          <section className="outfit-preview-set" key={set.label} aria-label={set.label}>
            <h4>{set.label}</h4>
            {selected.length > 0 ? (
              <div className="outfit-preview-grid">
                {selected.map(({ itemId, label }) => {
                  const name = equipmentItemName(itemId);
                  return (
                    <figure className="equipment-preview-card" key={`${label}-${itemId}`}>
                      <div className="equipment-preview-image">
                        <Image
                          src={withBasePath(`/equipment/${itemId}.png`)}
                          alt={`${name} ${label.toLowerCase()} preview`}
                          width={256}
                          height={120}
                          unoptimized
                        />
                      </div>
                      <figcaption>
                        <span>{label}</span>
                        <strong>{name}</strong>
                        <code>{itemId}</code>
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
            ) : (
              <p className="outfit-preview-empty">Choose gear above to see its preview.</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
