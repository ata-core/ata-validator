// ata-validator/v2/web: compile() on the keyword-table core
// (lib/core/table/web.mjs), for the integrations' wrappers (@rjsf/validator-ata
// and the like). It is not an entry for applications: the Validator of
// `ata-validator` is. Each call builds on a registry of its own, so it never
// changes the page's Validator. The caller hands over every piece a schema may
// need, and a schema that needs one it was not handed is refused with an Error
// whose message starts with "ata2:". It fills no defaults, coerces nothing and
// removes nothing.

import type { Feature } from '../../features/index.js';

/** A format check: true where the string is in the format. */
export type FormatCheck = (value: string) => boolean;

/**
 * One error of a rejection, in the plain shape. In the order of the schema and
 * with `branchErrors` where the `order` and `branches` pieces are handed over,
 * as 2.0.0-rc.1 always reported them; in the table's order and without
 * `branchErrors` where they are not.
 */
export interface WebError {
  keyword: string;
  instancePath: string;
  schemaPath: string;
  params: Record<string, unknown>;
  message: string;
  /** On a failed anyOf or oneOf with no passing branch: the closest branch's errors. */
  branchErrors?: WebError[];
  code?: string;
  path?: string;
}

export interface WebOptions {
  /** The caller's documents: a list, each with an `$id`, or an object of id to document. */
  schemas?: readonly unknown[] | Readonly<Record<string, unknown>>;
  /** The official meta-schemas as [id, document] pairs, for a schema that references one. */
  meta?: Iterable<readonly [string, unknown]>;
  /** The caller's own format checks, which stand before the built-in ones. */
  formats?: Readonly<Record<string, FormatCheck>>;
  /** The built-in format checks handed over, by format name. */
  checks?: Readonly<Record<string, FormatCheck>>;
  /** The linear pattern engine's compile, for a pattern the platform RegExp does not run in linear time. */
  safe?: (source: string) => { test(value: string): boolean };
  /** The uniqueItems duplicate search: the indexes of two equal items, or null. */
  dup?: (items: readonly unknown[]) => readonly [number, number] | null;
  /** True where the caller rewrites the messages of a schema with the `errorMessage` keyword, which is refused otherwise. */
  em?: boolean;
  /**
   * Pieces from `ata-validator/features/<name>` for this call alone: `pattern`,
   * `deepEqual`, `more`, `unevaluated`, `dynamic`, `resources`, `draft7` and
   * the others a schema may need, and `order`, `branches` and `lax` for the
   * rejections of 2.0.0-rc.1.
   */
  pieces?: readonly Feature[];
}

export type WebResult = { valid: true; data: unknown; errors: [] } | { valid: false; errors: WebError[] };

export interface WebValidator {
  isValid(value: unknown): boolean;
  validate(value: unknown): WebResult;
}

export declare function compile(schema: unknown, options?: WebOptions): WebValidator;
