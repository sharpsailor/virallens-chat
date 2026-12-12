/** Name of the stored object: the original name (made safe for storage keys) plus the upload time. */
export function storedName(name: string, at = new Date()): string {
  const dot = name.lastIndexOf('.');
  const stem = name.slice(0, dot).replace(/[^\w.-]+/g, '_').slice(0, 80);
  const stamp = at.toISOString().replace(/[-:]/g, '').slice(0, 15);
  return `${stem}_${stamp}${name.slice(dot).toLowerCase()}`;
}
