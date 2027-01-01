'use strict';

// What a module of `serverModuleFor` (ata-validator/build) takes from the
// package: validate() as the runtime's Validator answers it, over a verdict and
// error programs written at build time. The verdict is asked first, and an
// error program is built at the first rejection whose errors are read.
// tests/test_server_module.js holds it to the runtime.
//
// Loading it is part of a server's start, so what only errors need is loaded
// with the first of them (lib/server-errors.js).
const EMPTY = Object.freeze([]);
// LazyRejection of lib/rejections.js with what a module needs of it: an object
// of five fields cost a caller that stops at the first error a nanosecond more.
// `read(data, issues)` lists the errors, or the issues of `~standard`.
class ServerRejection {
  #read; #data; #errors = null;
  constructor (read, data) {
    this.valid = false;
    this.#read = read;
    this.#data = data;
  }
  get errors () {
    if (this.#errors === null) this.#errors = this.#read(this.#data, false);
    return this.#errors;
  }
  toJSON () { return { valid: false, errors: this.errors }; }
  _ataRaw (issues) { return issues === true ? this.#read(this.#data, true) : this.errors; }
}
Object.defineProperty(ServerRejection.prototype, 'errors', { enumerable: true });

function server (verdict, parts) {
  let lister = null;
  const list = (data, wantsIssues) => {
    if (lister === null) lister = require('./server-errors').lister(parts);
    return lister(data, wantsIssues);
  };
  return (data) => verdict(data) ? { valid: true, data, errors: EMPTY } : new ServerRejection(list, data);
}

module.exports = { server };
