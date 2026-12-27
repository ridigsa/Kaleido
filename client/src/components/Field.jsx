import { useId } from 'react';

// A labelled input whose hint and error are announced by screen readers
// (aria-describedby) and which is marked invalid when it has an error.
// Pass react-hook-form's register(...) result straight through.
export function TextField({ label, error, hint, id, as: Element = 'input', ...inputProps }) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errorId = error ? `${inputId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <div className="field">
      <label htmlFor={inputId}>{label}</label>
      {hint && (
        <p id={hintId} className="hint">
          {hint}
        </p>
      )}
      <Element id={inputId} aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...inputProps} />
      {error && (
        <p id={errorId} className="field-error">
          {error.message}
        </p>
      )}
    </div>
  );
}
