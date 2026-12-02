/**
 * Contract tests for the object helpers the records engine is built on (foundry.utils in the stand-in).
 * Each rule follows Foundry's documented behaviour for update data.
 */
import assert from "node:assert/strict";
import {test} from "node:test";
import * as U from "../utils.mjs";

test("expandObject turns dotted keys into nested objects", () => {
  assert.deepEqual(U.expandObject({"system.health.value": 3, name: "A"}), {system: {health: {value: 3}}, name: "A"});
});

test("expandObject keeps -=key deletion markers as nested keys", () => {
  assert.deepEqual(U.expandObject({"flags.wodx.-=old": null}), {flags: {wodx: {"-=old": null}}});
});

test("expandObject expands dotted keys inside nested values too", () => {
  assert.deepEqual(U.expandObject({system: {"a.b": 1}}), {system: {a: {b: 1}}});
});

test("flattenObject is the inverse of expandObject for plain data", () => {
  const flat = {"system.health.value": 3, "system.list": [1, 2], name: "A"};
  assert.deepEqual(U.flattenObject(U.expandObject(flat)), flat);
});

test("getProperty and setProperty walk dotted paths", () => {
  const o = {};
  assert.equal(U.setProperty(o, "a.b.c", 5), true);
  assert.equal(U.getProperty(o, "a.b.c"), 5);
  assert.equal(U.getProperty(o, "a.x.c"), undefined);
  assert.equal(U.hasProperty(o, "a.b"), true);
});

test("mergeObject merges nested objects instead of replacing them", () => {
  const a = {system: {health: {value: 3, max: 7}, name: "x"}};
  U.mergeObject(a, {system: {health: {value: 1}}});
  assert.deepEqual(a, {system: {health: {value: 1, max: 7}, name: "x"}});
});

test("mergeObject accepts dotted keys", () => {
  const a = {system: {health: {value: 3, max: 7}}};
  U.mergeObject(a, {"system.health.max": 9});
  assert.deepEqual(a.system.health, {value: 3, max: 9});
});

test("mergeObject replaces arrays whole", () => {
  const a = {list: [1, 2, 3]};
  U.mergeObject(a, {list: [9]});
  assert.deepEqual(a.list, [9]);
});

test("mergeObject with performDeletions removes -=key and keeps the marker otherwise", () => {
  const a = {flags: {wodx: {old: 1, keep: 2}}};
  U.mergeObject(a, {flags: {wodx: {"-=old": null}}}, {performDeletions: true});
  assert.deepEqual(a.flags.wodx, {keep: 2});
  const b = {x: {old: 1}};
  U.mergeObject(b, {x: {"-=old": null}});
  assert.deepEqual(b.x, {old: 1, "-=old": null});
});

test("mergeObject with performDeletions replaces a ==key value whole", () => {
  const a = {system: {stats: {a: 1, b: 2}}};
  U.mergeObject(a, {system: {"==stats": {c: 3}}}, {performDeletions: true});
  assert.deepEqual(a.system.stats, {c: 3});
});

test("mergeObject options: insertKeys false, overwrite false, inplace false", () => {
  assert.deepEqual(U.mergeObject({a: 1}, {b: 2}, {insertKeys: false}), {a: 1});
  assert.deepEqual(U.mergeObject({a: 1}, {a: 2}, {overwrite: false}), {a: 1});
  const orig = {a: {b: 1}};
  const out = U.mergeObject(orig, {a: {b: 2}}, {inplace: false});
  assert.equal(orig.a.b, 1);
  assert.equal(out.a.b, 2);
});

test("mergeObject does not share nested objects with the update data", () => {
  const upd = {system: {nested: {v: 1}}};
  const a = U.mergeObject({}, upd);
  upd.system.nested.v = 99;
  assert.equal(a.system.nested.v, 1);
});

test("diffObject keeps only changed values, recursing into objects", () => {
  const d = U.diffObject({a: 1, b: {c: 2, d: 3}, e: [1, 2]}, {a: 1, b: {c: 2, d: 4}, e: [1, 2], f: 5});
  assert.deepEqual(d, {b: {d: 4}, f: 5});
});

test("diffObject with deletionKeys keeps -=key only when the key exists", () => {
  const d = U.diffObject({x: {old: 1}}, {x: {"-=old": null, "-=never": null}}, {deletionKeys: true});
  assert.deepEqual(d, {x: {"-=old": null}});
});

test("randomID gives 16 letters and digits", () => {
  const id = U.randomID();
  assert.match(id, /^[A-Za-z0-9]{16}$/);
  assert.notEqual(id, U.randomID());
});

test("deepClone copies deeply and keeps undefined", () => {
  const a = {x: {y: [1, {z: 2}]}};
  const b = U.deepClone(a);
  b.x.y[1].z = 3;
  assert.equal(a.x.y[1].z, 2);
  assert.equal(U.deepClone(undefined), undefined);
});
