import { Dialog } from "@/components/ui/overlay/Dialog";

import { Button } from "@/components/ui/form/Button";

import type { TextEncoding } from "@/lib/api/types";

export function EncodingPickerDialog({
  open,
  title,
  description,
  closeLabel,
  options,
  current,
  onClose,
  onChoose,
}: {
  open: boolean;
  title: string;
  description: string;
  closeLabel: string;
  options: Array<{ value: TextEncoding; label: string }>;
  current: TextEncoding;
  onClose: () => void;
  onChoose: (encoding: TextEncoding) => void;
}) {
  return (
    <Dialog
      open={open}
      title={title}
      closeLabel={closeLabel}
      onClose={onClose}
      width={420}
      footer={
        <Button variant="ghost" onClick={onClose}>
          {closeLabel}
        </Button>
      }
    >
      <p className="td-field__hint">{description}</p>
      <div className="encoding-picker" role="list">
        {options.map((option) => (
          <Button
            key={option.value}
            variant={option.value === current ? "secondary" : "ghost"}
            aria-pressed={option.value === current}
            onClick={() => onChoose(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </Dialog>
  );
}
