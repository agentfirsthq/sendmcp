import type { ReactNode } from 'react';
import { ErrorState } from '~/components/states';
import { fmtNum } from '~/lib/format';
import { cn } from '~/lib/utils';

export type Column<T> = {
  /** Header text; also the React key. */
  head: string;
  cell: (row: T) => ReactNode;
  /** Right-aligned, tabular numbers. */
  num?: boolean;
  muted?: boolean;
  className?: string;
  /** Hidden at ≤640px (secondary info). */
  hide?: 'sm';
};

/**
 * The `.tbl` table every list screen uses. Handles loading, error and empty in one place.
 * `empty` renders inside a full-width cell (use <Empty>). `total` adds the "1–50 of N" footer.
 * The `.tbl-wrap` wrapper scrolls sideways on narrow screens instead of the page.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRow,
  selected,
  total,
  isLoading,
  error,
  retry,
  empty,
  flat,
}: {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  onRow?: (row: T) => void;
  selected?: string | undefined;
  total?: number | undefined;
  isLoading?: boolean;
  error?: unknown;
  retry?: () => void;
  empty?: ReactNode;
  /** No frame of its own, for a table inside a <Card>. */
  flat?: boolean;
}) {
  const span = columns.length;
  const full = (node: ReactNode) => (
    <tbody>
      <tr>
        <td className="e0" colSpan={span}>
          {node}
        </td>
      </tr>
    </tbody>
  );
  const cls = (c: Column<T>) =>
    cn(c.num && 'num', c.muted && 'muted', c.hide === 'sm' && 'hide-sm', c.className);
  return (
    <div className="tbl-wrap">
      <table className={cn('tbl', flat && 'flat')}>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.head} className={cn(c.num && 'num', c.hide === 'sm' && 'hide-sm')}>
                {c.head}
              </th>
            ))}
          </tr>
        </thead>
        {error ? (
          full(<ErrorState error={error} {...(retry ? { retry } : {})} />)
        ) : !rows ? (
          <tbody aria-busy>
            {[0, 1, 2, 3, 4].map((i) => (
              <tr key={i}>
                {columns.map((c, j) => (
                  <td key={c.head} className={cls(c)}>
                    <span
                      className="skel"
                      style={{ width: c.num ? '3ch' : `${[70, 45, 60, 35][(i + j) % 4]}%` }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        ) : rows.length === 0 ? (
          full(empty)
        ) : (
          <tbody className={cn(isLoading && 'opacity-60')}>
            {rows.map((r) => {
              const key = rowKey(r);
              return (
                <tr
                  key={key}
                  className={cn(onRow && 'link', selected === key && 'sel')}
                  {...(onRow && {
                    tabIndex: 0,
                    onClick: () => onRow(r),
                    onKeyDown: (e) => e.key === 'Enter' && onRow(r),
                  })}
                >
                  {columns.map((c) => (
                    <td key={c.head} className={cls(c)}>
                      {c.cell(r)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        )}
        {rows && rows.length > 0 && total !== undefined && (
          <tfoot>
            <tr>
              <td colSpan={span}>
                1–{rows.length} of {fmtNum(total)}
              </td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
