export function normalizeKccLabel(value: string): string {
  return /^(kcc|konstructum|kcc\s*\/\s*konstructum)$/i.test(value.trim()) ? 'KCC' : value;
}
