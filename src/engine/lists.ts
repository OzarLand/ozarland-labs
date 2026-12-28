/** Filters and pages shared by the list calls of every service. */

const PAGING = new Set(['limit', 'marker', 'sort_key', 'sort_dir', 'sort', 'fields', 'page_reverse']);

/** Keeps the items whose fields match the query, then cuts the page asked for. */
export function filterItems<T extends object>(items: T[], query: URLSearchParams): T[] {
  let result = items;
  const names = new Set([...query.keys()].filter((k) => !PAGING.has(k)));
  for (const name of names) {
    const wanted = query.getAll(name).map((v) => v.toLowerCase());
    result = result.filter((item) => {
      const value = (item as Record<string, unknown>)[name];
      return value !== undefined && wanted.includes(String(value).toLowerCase());
    });
  }
  return page(result, query);
}

/** The items after `marker`, at most `limit` of them. */
export function page<T extends object>(items: T[], query: URLSearchParams, key = 'id'): T[] {
  const marker = query.get('marker');
  const start = marker ? items.findIndex((i) => (i as Record<string, unknown>)[key] === marker) + 1 : 0;
  const limit = Number(query.get('limit') ?? Infinity);
  return items.slice(start, start + limit);
}
