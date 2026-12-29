// Type-checked by tests/test_feature_exports.js: the declarations of
// ata-validator/features and ata-validator/features/<name>.
import { featuresFor, joinFeatures, type FeatureName, type Feature } from 'ata-validator/features'
import { formats } from 'ata-validator/features/formats'
import { uri } from 'ata-validator/features/uri'
import { draft7 } from 'ata-validator/features/draft7'
import { defaults } from 'ata-validator/features/defaults'
import { uniqueItems } from 'ata-validator/features/uniqueItems'
import { branchCollapse } from 'ata-validator/features/branchCollapse'
import { richErrors } from 'ata-validator/features/richErrors'
import { verbose } from 'ata-validator/features/verbose'
import { metaschemas } from 'ata-validator/features/metaschemas'
import { errorMessages } from 'ata-validator/features/errorMessages'
import { coerceTypes } from 'ata-validator/features/coerceTypes'
import { formatsOff } from 'ata-validator/features/formatsOff'
import { removeAdditional } from 'ata-validator/features/removeAdditional'
import { codegen } from 'ata-validator/features/codegen'
import { formatDateTime } from 'ata-validator/features/formatDateTime'
import { formatUri } from 'ata-validator/features/formatUri'
import { standardSchema } from 'ata-validator/features/standardSchema'
import { patterns } from 'ata-validator/features/patterns'
import { pattern } from 'ata-validator/features/pattern'
import { deepEqual } from 'ata-validator/features/deepEqual'
import { more } from 'ata-validator/features/more'
import { unevaluated } from 'ata-validator/features/unevaluated'
import { dynamic } from 'ata-validator/features/dynamic'
import { resources } from 'ata-validator/features/resources'
import { lax } from 'ata-validator/features/lax'
import { branches } from 'ata-validator/features/branches'
import { order } from 'ata-validator/features/order'
import { abortEarly } from 'ata-validator/features/abortEarly'
import { patternFallback, type PatternFallback, type PatternMatcher } from 'ata-validator/features/patternFallback'
const names: FeatureName[] = featuresFor({ format: 'date' }, { verbose: true }, [{ $id: 'x' }])
const all: Feature[] = [formats, uri, draft7, defaults, uniqueItems, branchCollapse, richErrors, verbose, metaschemas, errorMessages, coerceTypes, formatsOff, removeAdditional, codegen, formatDateTime, formatUri, standardSchema, patterns, patternFallback]
const pf: Feature<'patternFallback'> = patternFallback
const matcher: PatternMatcher = { test: (s) => s === 'x' }
const modes: PatternFallback[] = ['platform', 'reject', () => matcher, (source, flags) => new RegExp(source, flags)]
// @ts-expect-error: not a patternFallback value
const badMode: PatternFallback = 'off'
const pt: Feature<'patterns'> = patterns
const dt: Feature<'formatDateTime'> = formatDateTime
const one: Feature<'formats'> = formats
// @ts-expect-error: not a feature name
const bad: FeatureName = 'nope'
const joined: FeatureName[] = joinFeatures(names, ['formats'], [])
void pf; void modes; void badMode; void names; void all; void pt; void one; void bad; void dt; void joined
// The names 2.0.0-rc.2 adds, for the table core.
const added: Feature[] = [pattern, deepEqual, more, unevaluated, dynamic, resources, lax, branches, order, abortEarly]
const addedNames: FeatureName[] = ['pattern', 'deepEqual', 'more', 'unevaluated', 'dynamic', 'resources', 'lax', 'branches', 'order', 'abortEarly']
