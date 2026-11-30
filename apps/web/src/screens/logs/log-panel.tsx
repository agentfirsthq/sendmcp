import { HttpBadge } from '~/components/badges';
import { CopyButton, CopyForAgent } from '~/components/copy';
import { KV, PanelSection } from '~/components/details';
import { SidePanel } from '~/components/side-panel';
import { Gate } from '~/components/states';
import { fmtDateTime } from '~/lib/format';
import { useLog, useSettings } from '~/lib/queries';

export function LogPanel({ id, onClose }: { id: string | undefined; onClose: () => void }) {
  const log = useLog(id);
  const settings = useSettings();
  const data = log.data;
  const body = data?.requestBody ?? '';
  const curl = data
    ? `curl -X ${data.method} ${settings.data?.workerUrl ?? ''}/api${data.path} -H 'Authorization: Bearer $KEY'${
        data.method === 'GET' || !body ? '' : ` -d '${body}'`
      }`
    : '';

  return (
    <SidePanel
      open={Boolean(id)}
      title={data ? `${data.method} ${data.path}` : 'Request'}
      badge={data ? <HttpBadge status={data.status} /> : undefined}
      onClose={onClose}
      footer={
        data && (
          <>
            <CopyButton text={curl}>Copy as cURL</CopyButton>
            <span className="end" />
            {data.status >= 400 && (
              <CopyForAgent prompt={`Fix the request that failed: logs_get("${data.id}")`} />
            )}
          </>
        )
      }
    >
      <Gate q={log}>
        {(d) => (
          <>
            <KV
              rows={[
                [
                  'ID',
                  <span key="id" className="mono">
                    {d.id}
                  </span>,
                ],
                ['Source', d.viaMcp ? 'MCP' : d.source],
                ['Key', d.keyName ?? '—'],
                ['Time', fmtDateTime(d.createdAt)],
                ['Duration', `${d.durationMs} ms`],
              ]}
            />
            <PanelSection title="Request">
              <pre className="code m-0">{d.requestBody || 'No body'}</pre>
            </PanelSection>
            <PanelSection title="Response">
              <pre className="code m-0">{d.responseBody || 'No body'}</pre>
            </PanelSection>
          </>
        )}
      </Gate>
    </SidePanel>
  );
}
