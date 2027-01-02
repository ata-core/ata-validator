/**
 * The 2.0 Validator, `ata-validator/v2` on npm: the Validator a browser or
 * worker bundle gets from the package root, by a name that resolves to the
 * same file everywhere. It interprets the schema and generates no code. A
 * schema that needs a piece (`formats`, `uri`, `pattern`, `uniqueItems`,
 * `deepEqual`, `defaults` and others) is refused by name until the piece is
 * registered with
 * `Validator.use`, imported from `ata-validator/features/<name>` on npm.
 *
 * ```ts
 * import { Validator } from "jsr:@ata/validator/v2";
 *
 * const v = new Validator({ type: "object", required: ["id"] });
 * console.log(v.validate({ id: 1 }).valid);
 * ```
 *
 * @module
 */
export * from "npm:ata-validator@2.0.0-rc.12/v2";
