import { ledgerCsv, type Row } from './sadhanaXpAdmin';

/** Keyset pages refer to a DB-owned snapshot of immutable event IDs. */
export async function streamLedgerCsv(
  page: (after: string | null) => Promise<{ rows: Row[]; next: string | null }>,
  write: (chunk: string) => Promise<void>,
  expected: number,
) {
  let after: string | null = null, count = 0;
  await write(ledgerCsv([]) + '\r\n');
  for (;;) {
    const result = await page(after);
    if (!result.rows.length) break;
    if (!result.next || result.next === after) throw new Error('Export cursor did not advance.');
    const csv = ledgerCsv(result.rows);
    await write(csv.slice(csv.indexOf('\r\n') + 2) + '\r\n');
    count += result.rows.length;
    if (count > expected) throw new Error('Export snapshot count mismatch.');
    after = result.next;
  }
  if (count !== expected) throw new Error('Incomplete export; retry from a fresh snapshot.');
  return count;
}
