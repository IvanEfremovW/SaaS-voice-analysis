import { Link, useSearchParams } from 'react-router';

/** How many items a list page shows. */
export const PAGE_SIZE = 50;

/** The page in the URL (?page=2), counted from 1; anything else is page 1. */
export function pageFromUrl(url: URL): number {
  const page = Number(url.searchParams.get('page'));
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

/** The backend's paging for a page: ?offset=50&limit=50 for page 2. */
export function pageQuery(page: number): { offset: string; limit: string } {
  return { offset: String((page - 1) * PAGE_SIZE), limit: String(PAGE_SIZE) };
}

/**
 * "← Назад · Страница 2 из 7 · всего 312 · Вперёд →" under a list. Its links keep the rest of the URL
 * (filters, sorting) and change only ?page. Nothing is drawn while everything fits on one page.
 */
export function Pager({ page, total }: { page: number; total: number }) {
  const [searchParams] = useSearchParams();
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (pages === 1 && page === 1) return null;

  const to = (target: number) => {
    const next = new URLSearchParams(searchParams);
    if (target === 1) next.delete('page');
    else next.set('page', String(target));
    return `?${next}`;
  };

  return (
    <nav className="pager row">
      {page > 1 ? <Link to={to(Math.min(page - 1, pages))}>← Назад</Link> : <span className="muted">← Назад</span>}
      <span>
        Страница {page} из {pages} · всего {total}
      </span>
      {page < pages ? <Link to={to(page + 1)}>Вперёд →</Link> : <span className="muted">Вперёд →</span>}
    </nav>
  );
}
