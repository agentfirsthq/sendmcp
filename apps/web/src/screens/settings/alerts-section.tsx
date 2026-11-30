import { type FormEvent, useState } from 'react';
import { FormError } from '~/components/states';
import { Button, Card } from '~/components/ui/primitives';
import { useUpdateSettings } from '~/lib/queries';
import type { Alerts } from '~/lib/types';

const FIELDS: { key: keyof Alerts; label: string }[] = [
  { key: 'bounceWarn', label: 'Hard bounces: warn at' },
  { key: 'bouncePause', label: 'Hard bounces: pause at' },
  { key: 'complaintWarn', label: 'Complaints: warn at' },
  { key: 'complaintPause', label: 'Complaints: pause at' },
];

/** Bounce and complaint thresholds, in percent. The worker checks warn < pause. */
export function AlertsSection({ alerts }: { alerts: Alerts }) {
  const update = useUpdateSettings();
  const [draft, setDraft] = useState(() => ({ ...alerts }));
  const dirty = FIELDS.some(({ key }) => draft[key] !== alerts[key]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    update.mutate({ alerts: draft });
  };

  return (
    <Card className="p-4">
      <form className="flex flex-wrap items-end gap-3" onSubmit={submit}>
        {FIELDS.map(({ key, label }) => (
          <label key={key} className="fld w-[150px]">
            {label}
            <span className="flex items-center gap-1.5">
              <input
                className="inp num"
                type="number"
                min={0.01}
                max={100}
                step={0.01}
                required
                value={draft[key]}
                onChange={(e) => setDraft({ ...draft, [key]: e.target.valueAsNumber })}
              />
              %
            </span>
          </label>
        ))}
        <Button variant="primary" size="sm" type="submit" disabled={!dirty || update.isPending}>
          {update.isPending ? 'Saving…' : 'Save'}
        </Button>
      </form>
      {update.error && (
        <div className="pt-3">
          <FormError error={update.error} />
        </div>
      )}
    </Card>
  );
}
