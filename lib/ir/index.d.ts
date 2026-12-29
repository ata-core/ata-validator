// ata-validator/ir: the IR compiler's two backends and the table backend.
// Experimental within 1.x (docs/STABILITY.md); docs/ir.md describes them.
import { JSONSchema, ValidationResult } from '../../index';
import { Plan } from '../kernels/plan';

/** Options both backends take. */
export interface IROptions {
  /** ata's rich error shape (default true), or the plain one. */
  richErrors?: boolean;
  /** Fill defaults (default false: a `default` is an annotation unless this is true). */
  useDefaults?: boolean;
  /** Assert `format` (default true). */
  assertFormat?: boolean;
  /** Other documents a `$ref` may name, by `$id`. */
  schemas?: JSONSchema[] | Record<string, JSONSchema>;
  /** The base URI the schema's references resolve against. */
  baseURI?: string;
  /**
   * `'reject'` throws for a schema, or a document in `schemas`, with a pattern that would run on the platform RegExp
   * without the proof that it runs in linear time there, naming the pattern and its location. Default `'platform'`.
   * A function cannot be written into a module and throws a TypeError. `compileClosures` takes only `'platform'`:
   * any other value throws an `ir:` error, and the Validator with the patternFallback feature honours it.
   */
  patternFallback?: 'platform' | 'reject';
}

/** Options `specialize` takes beyond IROptions. */
export interface SpecializeOptions extends IROptions {
  /** Prefer smaller format and string length checks. Verdict-only modules also omit the plain-object shortcut. May cost throughput. */
  prefer?: 'size' | 'speed';
  /** Build tables for eligible linear patterns. Default: 'auto'. */
  patternTables?: 'auto' | 'always' | 'never';
  /** A function of the schema returning the body of a default fill as source, or null; `defaultsSource` from `ata-validator/build` is one. */
  fillSource?: (schema: JSONSchema) => string | null;
  /** Name the smaller check of a format where there is one (`email`, `uri`, `uri-reference`): the same answers from a regular expression, fewer bytes in a bundle, slower by tens of nanoseconds a check. Off by default. */
  smallFormats?: boolean;
  /**
   * With `holes: true`, a format given here as a function is a call in the module: the module exports
   * `setFormats(formats)` and `formatHoles` (the names), and a check that reaches a format before
   * `setFormats()` has given its function throws. Without `holes`, a function here is refused.
   */
  formats?: Record<string, unknown>;
  holes?: boolean;
  /** A `$ref` or `$dynamicRef` that resolves to nothing throws an `ir:` error instead of failing every value that reaches it. */
  strictRefs?: boolean;
  /**
   * Also write the verdict procedure (a function that only answers true or false) and run `isValid` on it, where
   * without it `isValid` runs the errors procedure with no list. Both methods are exported. The forms `only` writes
   * (the verdict as the export, its own-name test as one call, module constants) are not applied here.
   */
  verdict?: boolean;
  /**
   * A module of one export for a page that calls one method: `'isValid'` writes the verdict procedure alone,
   * `'validate'` writes `validate` alone, gathering its errors in one pass where the module allows it. Without it
   * the module exports both. A verdict written for `'isValid'` is kept small enough for V8 to inline at its call on
   * small objects (the required names tested by one call over a list, `Object.prototype` and the known-name tests as
   * module constants, `var` locals where it walks a closed object's names), for a caller that needs only the answer.
   * Only `'isValid'` writes this inlinable form; `'validate'` and `verdict: true` are written without it.
   */
  only?: 'isValid' | 'validate';
  /**
   * With `richErrors: false`, the fields each error carries, in this order of the plain shape. Default: the first five.
   * `missingProperty`, on a `required` error alone, is the name `params.missingProperty` has: a caller that reads
   * `params` for nothing else asks for it instead.
   */
  fields?: Array<'keyword' | 'instancePath' | 'schemaPath' | 'params' | 'message' | 'missingProperty'>;
  /**
   * With `schemaPath` in `fields`, the paths the caller has a table for: an error's `schemaPath` is then its index in
   * this list, a number, and -1 where the list does not have it. Refused (an `ir:` error) where the module orders its
   * errors by their paths or makes a path while it runs.
   */
  schemaPaths?: string[];
  /**
   * A module of one export, `parse(data)`: an Error named AtaValidationError for a document the schema refuses,
   * otherwise a new object holding only the declared properties. Needs `cloneSource`; refused (an `ir:` error) with
   * `only`, `fields`, `schemas` or a default to fill.
   */
  parse?: boolean;
  /** For `parse`: a function of the schema returning the copy as an expression over `data`, or null. `cloneExprFor` of lib/clone-emit.js is one. */
  cloneSource?: (schema: JSONSchema) => string | null;
}

/** Options the closures take beyond IROptions: what a module cannot carry. */
export interface ClosureOptions extends IROptions {
  coerceTypes?: boolean | 'array';
  removeAdditional?: boolean | 'all' | 'failing';
  verbose?: boolean;
  abortEarly?: boolean;
  keywords?: Record<string, unknown>;
  formats?: Record<string, RegExp | ((value: string) => boolean)>;
}

/** Options the table backend takes: nothing else is accepted, and `tableModule` and `tablePlan` return null for any other option. */
export interface TableOptions {
  richErrors?: boolean;
  useDefaults?: boolean;
  assertFormat?: boolean;
  /** As in IROptions: `'reject'` throws rather than return null, and so does a function. */
  patternFallback?: 'platform' | 'reject';
  /** `tableModule` with `holes: true`: a function here is its step's check, bound by the module's `setFormats(formats)`, before which every check throws. Null without `holes`, and from `tablePlan`. */
  formats?: Record<string, unknown>;
  holes?: boolean;
  /** Null for a `$ref` that resolves to nothing. */
  strictRefs?: boolean;
}

/** What `compileClosures` builds: the two methods a compiled module exports. */
export interface CompiledClosures {
  isValid(data: unknown): boolean;
  validate(data: unknown): ValidationResult<unknown>;
}

/** Writes a JavaScript module that imports its helpers from `ata-validator/kernels`. */
export function specialize(schema: JSONSchema, options?: SpecializeOptions): string;

/** Builds the validator as closures in memory, with no `eval` or `new Function`. */
export function compileClosures(schema: JSONSchema, options?: ClosureOptions): CompiledClosures;

/** Writes the schema as a plan of steps for the interpreter in `ata-validator/kernels`, or null where the table backend does not cover it. */
export function tableModule(schema: JSONSchema, options?: TableOptions): string | null;
/**
 * The closure backend: the schema as calls that build one closure per node, for a browser bundle of several forms.
 * Plain errors only: `richErrors` must be `false`. Covers objects, arrays and value keywords; returns null for
 * anything else (references, branches, a default to fill), and the caller writes the plan or the module instead.
 */
export function closureModule(schema: JSONSchema, options: { richErrors: false; assertFormat?: boolean; useDefaults?: false; patternFallback?: 'platform' | 'reject' }): string | null;

/** The same plan as JSON, for `fromPlan` in `ata-validator/plan`, or null where the table backend does not cover the schema. */
export function tablePlan(schema: JSONSchema, options?: TableOptions): Plan | null;

export const PLAN_VERSION: 1;

/** One schema's source as `pickModules` wrote it, and by which backend. */
export interface PickedSource { kind: 'module' | 'table' | 'closures'; source: string }
/**
 * The backend that makes the smallest browser bundle for a set of schemas: written modules, plans or closures,
 * one choice for the set. `size(text)` is the gzipped length of a text (node:zlib where there is one).
 * `sources[i]` is null where the module writer refuses `schemas[i]`.
 */
export function pickModules(
  schemas: JSONSchema[],
  options: { richErrors?: boolean; useDefaults?: boolean; assertFormat?: boolean; patternFallback?: 'platform' | 'reject' } | undefined,
  size: (text: string) => number,
  moduleOptions?: Record<string, unknown>,
): { backend: 'module' | 'table' | 'closures'; saving: number; sources: Array<PickedSource | null> };
export const TABLE_COST: number;
export const CLOSURE_COST: number;

/** Options of the nodes form. */
export interface NodeOptions {
  /** Build tables for eligible linear patterns. Default: 'auto'. */
  patternTables?: 'auto' | 'always' | 'never';
  /** Fill each `default` (a primitive) before the checks, as the Validator with `useDefaults: true`. */
  useDefaults?: boolean;
  assertFormat?: boolean;
  patternFallback?: 'platform' | 'reject';
  /** The error fields the caller reads; any but `instancePath` and `message` refuses the schema. */
  fields?: string[];
  /** Must not be true: a nodes module gives each error's `instancePath` and `message` only. */
  richErrors?: false;
  /** Where the module imports the kernel from (default `ata-validator/nodes`, every check on). */
  kernel?: string;
  /** The `url` format by the platform's parser alone: fewer bytes, slower on a common address. */
  smallFormats?: boolean;
  /** nodeChunk only: the schemas as data in place of text, `{ nodes, roots, uses, formats, refused }`, each node a list of codes and operands. */
  tree?: boolean;
  /** `'isValid'`: the module exports the verdict alone, and its flags leave the errors out of the kernel. */
  only?: 'isValid';
  /** A closed object's verdict in one walk of its own keys: an accepted document is checked faster, the kernel is about 150 B larger gzipped. */
  fast?: boolean;
}
/** The kernel's flags, each true where a schema needs that part of the kernel. */
export type NodeFlags = Record<string, boolean>;
/**
 * The nodes form: the schema as a line of calls to one shared kernel, for a browser bundle of many schemas.
 * The module exports `validate(data)`, returning `{ valid, data, errors }` where each error has `instancePath` and
 * `message` (in the Validator's order) and no keyword, schemaPath or params, and `isValid(data)`.
 * `source` is null where the form does not cover the schema or an option, and `refused` says why.
 */
export function nodeModule(schema: JSONSchema, options?: NodeOptions): { source: string; flags: NodeFlags; uses: string[]; formats: string[]; refused: null } | { source: null; refused: string };
/** Several schemas in one text, `const S<i>=R(...)` each; a schema of the set inside another is its variable. `hoist` (2, 4 or 8) names a node written that many times. */
export function nodeChunk(schemas: JSONSchema[], options?: NodeOptions & { hoist?: number }): { lines: string[]; uses: string[]; formats: string[]; flags: NodeFlags; refused: Map<number, string> };
/** The kernel's text with each flag replaced by its value (a flag left out is false), for a page's build. */
export function nodesKernel(flags?: NodeFlags): string;
export const NODE_FLAGS: string[];
export const NODE_KERNEL_FLAGS: string[];
export const NODE_FIELDS: string[];
