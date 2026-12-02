import { Download, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { api, type Query, toApiError } from '../lib/api.ts';
import { useAction } from '../lib/hooks.ts';
import { toast } from '../lib/toast.ts';
import { Button } from './ui.tsx';

type Props = {
  path: string;
  query?: Query;
  children: ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'md' | 'sm';
  icon?: LucideIcon;
  disabled?: boolean;
  /** Read out instead of the visible text, when that alone would be unclear (for example "PDF" in a table row). */
  label?: string;
};

/** Downloads a PDF or CSV file. The file is fetched with the sign-in token, which a plain link cannot send. */
export function DownloadButton({ path, query, children, variant = 'secondary', size = 'md', icon = Download, disabled, label }: Props) {
  const download = useAction(async () => {
    try {
      const name = await api.download(path, query);
      toast.success(`Downloaded ${name}`);
    } catch (error) {
      toast.error(toApiError(error).message);
    }
  });
  return (
    <Button variant={variant} size={size} icon={icon} busy={download.busy} disabled={disabled} onClick={() => void download.run()} aria-label={label}>
      {children}
    </Button>
  );
}