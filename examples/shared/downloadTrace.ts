export function downloadTrace(name: string, samples: readonly unknown[]): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ name, samples }, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'inspection.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
