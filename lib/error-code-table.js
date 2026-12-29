'use strict';
// TRIAL: keyword and format to code, the lookups of lib/error-codes.js without its texts. To be generated and held in step by a test.
const un = (s) => { const o = Object.create(null); for (const p of s.split(',')) { const i = p.lastIndexOf(':'); o[p.slice(0, i)] = 'ATA' + p.slice(i + 1); } return o; };
const K = un('type:1001,minLength:2001,maxLength:2002,minimum:2003,maximum:2004,exclusiveMinimum:2005,exclusiveMaximum:2006,multipleOf:2007,minItems:2008,maxItems:2009,minProperties:2010,maxProperties:2011,uniqueItems:2012,pattern:2013,format:3001,oneOf:4001,anyOf:4003,allOf:4004,not:4005,if:4006,$ref:5001,enum:6001,const:6002,required:7001,additionalProperties:7002,unevaluatedProperties:7003,unevaluatedItems:7004,dependentRequired:7005,propertyNames:7006,contains:7007,__abort_early__:9000,__parse__:9001,__compile__:9002');
const F = un('email:3001,date:3002,date-time:3003,time:3004,uri:3005,uri-reference:3006,ipv4:3007,ipv6:3008,uuid:3009,hostname:3010');
module.exports = { codeFor: (keyword, format) => keyword === 'format' && format ? F[format] || 'ATA3099' : K[keyword] || null };
