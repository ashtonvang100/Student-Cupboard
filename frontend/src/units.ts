export const stockUnits = [
  {value: 'each', label: 'Each'},
  {value: 'pack', label: 'Pack'},
  {value: 'case', label: 'Case'},
  {value: 'lb', label: 'Pound (lb)'},
  {value: 'kg', label: 'Kilogram (kg)'},
] as const;

const unitAliases = new Map<string, string>([
  ['each', 'each'], ['piece', 'each'], ['pieces', 'each'],
  ['item', 'each'], ['items', 'each'], ['unit', 'each'], ['units', 'each'],
  ['pack', 'pack'], ['packs', 'pack'], ['package', 'pack'], ['packages', 'pack'],
  ['case', 'case'], ['cases', 'case'],
  ['lb', 'lb'], ['lbs', 'lb'], ['pound', 'lb'], ['pounds', 'lb'],
  ['kg', 'kg'], ['kilogram', 'kg'], ['kilograms', 'kg'],
]);

export function standardStockUnit(unit: string | null | undefined): string | undefined {
  return unitAliases.get(unit?.trim().toLowerCase() ?? '');
}

export function displayStockCount(quantity: number, unit?: string): string {
  const standard = standardStockUnit(unit);
  if (standard === 'pack' || standard === 'case') {
    return `${quantity} ${standard}${quantity === 1 ? '' : 's'}`;
  }
  return `${quantity} ${standard ?? (unit || 'each')}`;
}
