import { catalogAssignment, type CatalogSource } from './commerceCatalog';

export const DEVICE_PAGE_SIZE = 50;
export type DevicePageSize = 30 | 50 | 100 | 'all';
export function devicePageSize(value: string | null): DevicePageSize {
  return value === 'all' ? 'all' : value === '30' ? 30 : value === '100' ? 100 : DEVICE_PAGE_SIZE;
}

/** Promote devices without changing the existing order within either group. */
export function devicesFirst<T extends CatalogSource>(items: readonly T[]): T[] {
  const devices: T[] = [];
  const others: T[] = [];
  for (const item of items) {
    (catalogAssignment(item).main === 'Geräte' ? devices : others).push(item);
  }
  return [...devices, ...others];
}

export function devicePage<T>(items: readonly T[], requested: number, size: DevicePageSize = DEVICE_PAGE_SIZE) {
  const limit = size === 'all' ? Math.max(1, items.length) : size;
  const pages = Math.max(1, Math.ceil(items.length / limit));
  const page = Math.min(pages, Math.max(1, Number.isSafeInteger(requested) ? requested : 1));
  const offset = (page - 1) * limit;
  return { page, pages, items: items.slice(offset, offset + limit), start: items.length ? offset + 1 : 0, end: Math.min(offset + limit, items.length) };
}