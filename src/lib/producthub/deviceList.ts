import { catalogAssignment, type CatalogSource } from './commerceCatalog';

export const DEVICE_PAGE_SIZE = 50;

/** Promote devices without changing the existing order within either group. */
export function devicesFirst<T extends CatalogSource>(items: readonly T[]): T[] {
  const devices: T[] = [];
  const others: T[] = [];
  for (const item of items) {
    (catalogAssignment(item).main === 'Geräte' ? devices : others).push(item);
  }
  return [...devices, ...others];
}

export function devicePage<T>(items: readonly T[], requested: number) {
  const pages = Math.max(1, Math.ceil(items.length / DEVICE_PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number.isSafeInteger(requested) ? requested : 1));
  const offset = (page - 1) * DEVICE_PAGE_SIZE;
  return { page, pages, items: items.slice(offset, offset + DEVICE_PAGE_SIZE), start: items.length ? offset + 1 : 0, end: Math.min(offset + DEVICE_PAGE_SIZE, items.length) };
}