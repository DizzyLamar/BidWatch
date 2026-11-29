export type LegacyInventoryCursor = { createdAt: string; id: string };
export type LegacyInventoryPageOptions = { limit: number; cursor?: LegacyInventoryCursor };
export type LegacyInventoryList<T> = (options: LegacyInventoryPageOptions) => Promise<{
  items: T[];
  nextCursor: LegacyInventoryCursor | null;
}>;

export async function readPagedLegacyInventory<T>(
  list: LegacyInventoryList<T>,
  options: { maxRecords?: number; pageSize?: number } = {},
): Promise<{ items: T[]; complete: boolean }> {
  const maxRecords = Math.max(1, Math.min(Math.trunc(options.maxRecords ?? 5000), 5000));
  const pageSize = Math.max(1, Math.min(Math.trunc(options.pageSize ?? 500), 1000));
  const items: T[] = [];
  let cursor: LegacyInventoryCursor | undefined;
  let complete = false;

  while (items.length < maxRecords) {
    const limit = Math.min(pageSize, maxRecords - items.length);
    const page = await list({ limit, ...(cursor ? { cursor } : {}) });
    items.push(...page.items.slice(0, limit));
    if (!page.nextCursor) {
      complete = true;
      break;
    }
    cursor = page.nextCursor;
  }

  // Reaching the configured cap is complete only when the keyset query says
  // there is no further page. New inserts at the head cannot shift this cursor.
  if (items.length === maxRecords && !complete) {
    const remainder = await list({ limit: 1, ...(cursor ? { cursor } : {}) });
    complete = remainder.items.length === 0 && !remainder.nextCursor;
  }

  return { items, complete };
}
