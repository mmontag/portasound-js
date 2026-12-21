import React, { useEffect, useRef, useState } from 'react';

export function ConfirmDialog({ config, onResult }) {
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  const [inputValue, setInputValue] = useState('');
  const inputValueRef = useRef('');
  inputValueRef.current = inputValue;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      const value = dialog.returnValue || 'cancel';
      dialog.returnValue = '';
      onResultRef.current(value, inputValueRef.current);
    };

    dialog.addEventListener('close', handleClose);
    return () => {
      dialog.removeEventListener('close', handleClose);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (config) {
      if (config.input) {
        const initial = config.input.defaultValue || '';
        setInputValue(initial);
        inputValueRef.current = initial;
      }
      if (!dialog.open) {
        dialog.returnValue = '';
        dialog.showModal();
      }
      if (config.input && inputRef.current) {
        inputRef.current.focus();
        inputRef.current.select();
      } else {
        const safeBtn = dialog.querySelector('[data-safe-action="true"]');
        if (safeBtn) {
          safeBtn.focus();
        }
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [config]);

  return (
    <dialog
      ref={dialogRef}
      className="confirm-dialog"
      aria-labelledby="confirm-dialog-title"
    >
      {config && (
        <form method="dialog">
          <h1 id="confirm-dialog-title">{config.title}</h1>
          {config.message && <p className="confirm-dialog-message">{config.message}</p>}
          {config.input && (
            <div className="confirm-dialog-field">
              <label htmlFor="confirm-dialog-input" className="confirm-dialog-label">
                {config.input.label}
              </label>
              <input
                ref={inputRef}
                id="confirm-dialog-input"
                type="text"
                className="confirm-dialog-input"
                value={inputValue}
                placeholder={config.input.placeholder || ''}
                onChange={(e) => setInputValue(e.target.value)}
                required
              />
            </div>
          )}
          <div className="confirm-dialog-actions">
            {config.actions.map((action) => {
              const isCancel = action.value === 'cancel';
              if (config.input && isCancel) {
                return (
                  <button
                    key={action.value}
                    type="button"
                    className={`box-button ${action.variant || ''}`.trim()}
                    onClick={() => dialogRef.current?.close('cancel')}
                  >
                    {action.label}
                  </button>
                );
              }
              return (
                <button
                  key={action.value}
                  type="submit"
                  value={action.value}
                  className={`box-button ${action.variant || ''}`.trim()}
                  data-safe-action={action.safe ? 'true' : undefined}
                >
                  {action.label}
                </button>
              );
            })}
          </div>
        </form>
      )}
    </dialog>
  );
}
