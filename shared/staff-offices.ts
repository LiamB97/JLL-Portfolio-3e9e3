const apacOfficeLabels = {
  singapore: 'Singapore',
  'kuala-lumpur': 'Kuala Lumpur',
  beijing: 'Beijing',
  shanghai: 'Shanghai',
  'hong-kong': 'Hong Kong',
} as const;

export const staffOfficeLabels = {
  ...apacOfficeLabels,
  uk: 'UK',
  'uk-apac': 'UK APAC',
} as const;

export const staffOfficeGroupLabels = {
  apac: 'APAC · all five offices',
  'uk-all': 'UK · including UK APAC',
  unassigned: 'Unassigned',
} as const;

export type StaffOffice = keyof typeof staffOfficeLabels;

export function isStaffOffice(value: unknown): value is StaffOffice {
  return typeof value === 'string' && Object.hasOwn(staffOfficeLabels, value);
}

export function matchesStaffOffice(office: unknown, filter: string) {
  if (!filter) return true;
  if (filter === 'apac') return typeof office === 'string' && Object.hasOwn(apacOfficeLabels, office);
  if (filter === 'uk-all') return office === 'uk' || office === 'uk-apac';
  if (filter === 'unassigned') return !isStaffOffice(office);
  return office === filter;
}
