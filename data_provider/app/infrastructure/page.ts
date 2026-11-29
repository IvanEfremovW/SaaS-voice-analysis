// Offset/limit paging of the list routes: ?offset=100&limit=50 gives items 101 to 150, with the total
// of all items that match, so a page can say "page 3 of 7".

/** What a list gives when a page is not asked for (calls), and the most one request gets. */
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

export type Page = { offset: number; limit: number };

/** offset and limit from the URL; unset ones stay undefined, wrong ones are left for checkPage to refuse. */
export function readPage(url: URL): { offset?: number; limit?: number } {
  const value = (name: string) => (url.searchParams.has(name) ? Number(url.searchParams.get(name)) : undefined);
  const offset = value('offset');
  const limit = value('limit');
  return { ...(offset !== undefined && { offset }), ...(limit !== undefined && { limit }) };
}

/**
 * A checked page: offset a whole number from 0, limit from 1 to MAX_LIMIT. A missing limit is DEFAULT_LIMIT,
 * a missing offset 0. fail turns a message into the module's own error.
 */
export function checkPage(query: { offset?: unknown; limit?: unknown }, fail: (message: string) => never): Page {
  const { offset = 0, limit = DEFAULT_LIMIT } = query;
  if (!Number.isInteger(offset) || (offset as number) < 0) fail('Поле "offset" должно быть целым числом от 0');
  if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > MAX_LIMIT) {
    fail(`Поле "limit" должно быть целым числом от 1 до ${MAX_LIMIT}`);
  }
  return { offset: offset as number, limit: limit as number };
}
