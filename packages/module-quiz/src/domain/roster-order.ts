export function sortStudents<T extends { readonly display: string }>(students: readonly T[], locale: string): T[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base' });
  return [...students].sort((a, b) => collator.compare(a.display, b.display));
}
