import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type InputHTMLAttributes,
  type Ref,
} from "react";
import { Copy, Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "./Button";
import { Input } from "./Field";
import "./passwordInput.css";

export interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  ref?: Ref<HTMLInputElement>;
  revealed?: boolean;
  onRevealedChange?: (revealed: boolean) => void;
  onCopy?: () => void;
  copyLabel?: string;
}

/** The reveal action lives inside the field; the caller still owns password and copy consent. */
export function PasswordInput({
  ref,
  revealed,
  onRevealedChange,
  onCopy,
  copyLabel,
  disabled,
  value,
  defaultValue,
  onChange,
  onInput,
  ...props
}: PasswordInputProps) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current!, []);
  const [localRevealed, setLocalRevealed] = useState(false);
  const [localHasValue, setLocalHasValue] = useState(() => String(defaultValue ?? "").length > 0);
  const hasValue = value !== undefined ? String(value ?? "").length > 0 : localHasValue;
  // Reset during render so a subsequent value cannot inherit local plaintext visibility.
  if (!hasValue && localRevealed) setLocalRevealed(false);
  const shown = hasValue && (revealed ?? localRevealed);
  const wasShown = useRef(false);
  useEffect(() => {
    if (!hasValue && wasShown.current) onRevealedChange?.(false);
    wasShown.current = shown;
  }, [hasValue, shown, onRevealedChange]);

  useEffect(() => {
    const node = input.current;
    const form = node?.form;
    if (!node || !form) return;
    const onReset = (event: Event) => {
      // Native reset updates the value after dispatch, without input/change events.
      queueMicrotask(() => {
        if (event.defaultPrevented || !node.isConnected) return;
        setLocalHasValue(node.value.length > 0);
        setLocalRevealed(false);
        if (revealed ?? wasShown.current) onRevealedChange?.(false);
        wasShown.current = false;
      });
    };
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, [revealed, onRevealedChange]);

  return (
    <span className={`td-password-input${onCopy ? " has-copy" : ""}`}>
      <Input
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        {...props}
        ref={input}
        disabled={disabled}
        value={value}
        defaultValue={defaultValue}
        type={shown ? "text" : "password"}
        onInput={(event) => {
          setLocalHasValue(event.currentTarget.value.length > 0);
          onInput?.(event);
        }}
        onChange={(event) => {
          setLocalHasValue(event.currentTarget.value.length > 0);
          onChange?.(event);
        }}
      />
      <span className="td-password-input__actions">
        {onCopy && copyLabel ? (
          <IconButton size="sm" label={copyLabel} disabled={disabled} onClick={onCopy}>
            <Copy size={14} />
          </IconButton>
        ) : null}
        {hasValue ? (
          <IconButton
            size="sm"
            label={t(shown ? "common.hidePassword" : "common.showPassword")}
            aria-pressed={shown}
            disabled={disabled}
            onPointerDown={(event) => {
              // Keep the insertion point for mouse users, but don't alter keyboard focus.
              if (event.pointerType === "mouse") event.preventDefault();
            }}
            onClick={() => {
              setLocalRevealed(!shown);
              onRevealedChange?.(!shown);
            }}
          >
            {shown ? <EyeOff size={14} /> : <Eye size={14} />}
          </IconButton>
        ) : null}
      </span>
    </span>
  );
}
