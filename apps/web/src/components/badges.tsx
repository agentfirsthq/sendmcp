import { Badge, Fav, type Tone } from '~/components/ui/primitives';
import { capitalize } from '~/lib/format';
import type { DnsRecord, DomainStatus, EmailStatus } from '~/lib/types';

type Status = EmailStatus | DomainStatus | DnsRecord['status'];

const STATUS_TONE: Record<Status, Tone> = {
  delivered: 'ok',
  opened: 'ok',
  clicked: 'ok',
  sent: 'info',
  queued: undefined,
  scheduled: 'info',
  canceled: undefined,
  delayed: 'warn',
  bounced: 'bad',
  complained: 'bad',
  failed: 'bad',
  suppressed: 'warn',
  verified: 'ok',
  pending: 'warn',
  off: undefined,
};

const STATUS_LABEL: Partial<Record<Status, string>> = { pending: 'Waiting for DNS' };

/** Email, domain and DNS record status. */
export const StatusBadge = ({ status }: { status: Status }) => (
  <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status] ?? capitalize(status)}</Badge>
);

/** HTTP status code: 2xx green, 429 amber, 501 grey (not built yet), other errors red. */
export const HttpBadge = ({ status }: { status: number }) => (
  <Badge tone={status < 300 ? 'ok' : status === 429 ? 'warn' : status === 501 ? undefined : 'bad'}>
    {status}
  </Badge>
);

/** Project shown by its sending domain, with the hashed favicon. */
export const ProjectTag = ({ domain }: { domain: string }) => (
  <span className="pj">
    <Fav domain={domain} />
    {domain}
  </span>
);
