import { useState } from 'react';
import { SidePanel } from '~/components/side-panel';
import { FormError } from '~/components/states';
import { Button } from '~/components/ui/primitives';
import { useAddSuppression } from '~/lib/queries';

export function AddSuppressionPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const add = useAddSuppression();
  const [email, setEmail] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await add.mutateAsync(email.trim());
      setEmail('');
      onClose();
    } catch {
      // The error message is rendered from the mutation state below.
    }
  };

  return (
    <SidePanel
      open={open}
      title="Add address"
      onClose={onClose}
      footer={
        <>
          <span className="end" />
          <Button
            variant="primary"
            size="sm"
            type="submit"
            form="add-suppression"
            disabled={add.isPending}
          >
            Add address
          </Button>
        </>
      }
    >
      <form id="add-suppression" className="flex flex-col gap-4" onSubmit={submit}>
        <label className="fld">
          Email
          <input
            type="email"
            required
            className="inp"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="x@y.com"
          />
        </label>
        <div className="muted">
          Cloudflare stops every send to this address, from all your domains, until you remove it.
        </div>
        <FormError error={add.error} fallback="Could not add the address." />
      </form>
    </SidePanel>
  );
}
