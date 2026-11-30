import { promptDialog } from '~/components/dialog';

/** Deleting a domain cannot be undone, so the owner types its name. */
export const confirmDeleteDomain = async (name: string) =>
  (
    await promptDialog(
      `Delete ${name}? Cloudflare removes its sending records and every key limited to it stops working. Type the domain to confirm.`,
      '',
      'Delete',
      true,
    )
  )?.trim() === name;
