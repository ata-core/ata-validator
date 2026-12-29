// The checks of a format feature that names an idn format, as getters for
// those: idn-hostname and idn-email are checks only where IDNA2008 is loaded,
// and the engine refuses a schema that names a format it has no check for.
export const idn = (f) => {
  const checks = {}
  for (const k of Object.keys(f.checks)) Object.defineProperty(checks, k, { get: () => { if (k.startsWith('idn-')) try { f.idna(k) } catch { return } return f.checks[k] }, enumerable: true, configurable: true })
  return { name: f.name, checks, e: 0 }
}
