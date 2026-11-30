import { useEffect, useRef, useState } from 'react';
import { Button } from '~/components/ui/primitives';

// In-app replacements for window.confirm / prompt / alert, on the native <dialog> (focus trap,
// Escape and the backdrop come from the browser). showModal focuses the first control: the
// field in a prompt, Cancel in a confirm, so Enter never confirms a destructive action by accident. One <DialogHost /> is mounted at the root.

interface Request {
  message: string;
  ok: string;
  danger?: boolean;
  /** Present for a prompt: the starting value of the text field. */
  input?: string;
  cancel: boolean;
  done: (value: string | null) => void;
}

let show: ((r: Request) => void) | null = null;

/** Resolves with the field value (or '' without a field), or null when cancelled. */
const ask = (r: Omit<Request, 'done'>) =>
  new Promise<string | null>((done) => (show ? show({ ...r, done }) : done(null)));

export const confirmDialog = async (message: string, ok = 'OK', danger = false) =>
  (await ask({ message, ok, danger, cancel: true })) !== null;

export const promptDialog = (message: string, value = '', ok = 'Save', danger = false) =>
  ask({ message, ok, danger, input: value, cancel: true });

export const alertDialog = async (message: string) => {
  await ask({ message, ok: 'OK', cancel: false });
};

export function DialogHost() {
  const ref = useRef<HTMLDialogElement>(null);
  const [req, setReq] = useState<Request | null>(null);
  const [value, setValue] = useState('');

  useEffect(() => {
    show = (r) => {
      setValue(r.input ?? '');
      setReq((prev) => {
        prev?.done(null);
        return r;
      });
    };
    return () => {
      show = null;
    };
  }, []);

  useEffect(() => {
    if (req && !ref.current?.open) ref.current?.showModal();
  }, [req]);

  const close = (result: string | null) => {
    req?.done(result);
    setReq(null);
    ref.current?.close();
  };

  return (
    <dialog
      ref={ref}
      className="ask"
      onCancel={(e) => {
        e.preventDefault();
        close(req?.cancel ? null : '');
      }}
    >
      {req && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            close(req.input === undefined ? '' : value);
          }}
        >
          <p>{req.message}</p>
          {req.input !== undefined && (
            <input
              className="inp"
              aria-label={req.message}
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          )}
          <footer>
            {req.cancel && (
              <Button size="sm" onClick={() => close(null)}>
                Cancel
              </Button>
            )}
            <Button
              size="sm"
              type="submit"
              variant="primary"
              className={req.danger ? 'danger' : undefined}
            >
              {req.ok}
            </Button>
          </footer>
        </form>
      )}
    </dialog>
  );
}
