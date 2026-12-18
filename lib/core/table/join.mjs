// joinFeatures(): the features for a page with several validators, from
// featuresFor() of each (ata-validator/features). It reads the measured
// format table (features/format-sizes.mjs) and the names of the built-in
// formats (lib/groups.js), and nothing of any engine.
import groups from '../../groups.js'
import { OWN, PART, PARTS, GROUP, SHARE } from '../../../features/format-sizes.mjs'

const URI = new Set(['uri', 'uri-reference', 'iri', 'iri-reference'].map(groups.featureOf));
const ORDER = groups.NAMES.map(groups.featureOf);
const GROUP_FROM = 14;
export function joinFeatures (...sets) {
  const rest = []; const fm = new Set(); const forced = new Set();
  for (const set of sets) {
    for (const n of set) {
      if (Object.hasOwn(OWN, n)) fm.add(n);
      else if (n === 'formats' || n === 'uri') forced.add(n);
      else if (!rest.includes(n)) rest.push(n);
    }
  }
  const fam = { formats: [], uri: [] };
  for (const n of ORDER) if (fm.has(n)) fam[URI.has(n) ? 'uri' : 'formats'].push(n);
  // Every choice of group or names per family, the families a present group
  // fixes left fixed; ties go to the names. As ES modules the names are the
  // smaller page for every set of up to thirteen formats-family names, so the
  // formats group is only weighed from fourteen, and the uri group, which
  // reads the formats group's module, only beside it.
  let best = null;
  for (const gf of forced.has('formats') ? [true] : fam.formats.length >= GROUP_FROM ? [false, true] : [false]) {
    for (const gu of forced.has('uri') ? [true] : fam.uri.length && gf ? [false, true] : [false]) {
      const one = (gf ? [] : fam.formats).concat(gu ? [] : fam.uri);
      const parts = new Set(); let n = 0;
      for (const f of one) { n += OWN[f]; for (const p of PARTS[f]) parts.add(p); }
      for (const p of parts) n += PART[p];
      if (one.length) n -= SHARE * (one.length + parts.size - 1);
      n += gf && gu ? GROUP.both : gf ? GROUP.formats : gu ? GROUP.uri : 0;
      const pick = (gf ? ['formats'] : []).concat(gu ? ['uri'] : [], one);
      if (best === null || n < best[0]) best = [n, pick];
    }
  }
  return rest.concat(best[1]);
}
