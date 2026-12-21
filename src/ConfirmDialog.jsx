import React, { useEffect, useRef } from 'react';

export function ConfirmDialog({ config, onResult }) {
  const dialogRef = useRef(null);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      const value = dialog.returnValue || 'cancel';
      dialog.returnValue = '';
      onResultRef.current(value);
    };

    dialog.addEventListener('close', handleClose);
    return () => {
      dialog.removeEventListener('close', handleClose);
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (config && !dialog.open) {
      dialog.returnValue = '';
      dialog.showModal();
      const safeBtn = dialog.querySelector('[data-safe-action="true"]');
      if (safeBtn) {
        safeBtn.focus();
      }
    } else if (!config && dialog.open) {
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
          <p className="confirm-dialog-message">{config.message}</p>
          <div className="confirm-dialog-actions">
            {config.actions.map((action) => (
              <button
                key={action.value}
                type="submit"
                value={action.value}
                className={`box-button ${action.variant || ''}`.trim()}
                data-safe-action={action.safe ? 'true' : undefined}
              >
                {action.label}
              </button>
            ))}
          </div>
        </form>
      )}
    </dialog>
  );
}
