import type { ReactNode } from 'react';

// Syntax tokens for hand-written snippets inside <Code>: keyword/call, string, comment.
export const K = ({ children }: { children: ReactNode }) => <span className="k">{children}</span>;
export const S = ({ children }: { children: ReactNode }) => <span className="s">{children}</span>;
export const C = ({ children }: { children: ReactNode }) => <span className="c">{children}</span>;
