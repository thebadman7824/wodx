/* Citation gate (B8193): each page ref gets one fixed verdict; only "agrees" passes. Made-up books and lines only. */
import "./win-paths.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import * as C from "../autonomy/cite-gate.mjs";

// Each made-up page carries filler so it is not read as blank OCR (under 200 letters across a page and its neighbours)
const page = t => `${t} ${"filler words ".repeat(20)}`;
const pages = new Map([[10, page("nothing here")], [11, page("The lantern keeper climbs the tower before the ferry crosses the river at midnight")],
  [12, page("closing words")], [40, page("Harvest festival bonfire villagers dancing")], [70, page("x")], [71, page("y")], [72, page("z")]]);
const row = (interleave, suspect = "") => ({id: "made", interleave, suspect, sha256: "a"});
const clean = {grades: ["ok", "re-OCR passed"], noSuspects: true, flaggedPagesFail: true};
const ref = (o = {}) => ({book: "made", page: 11, to: 11, kind: null, pdf: null, text: "The lantern keeper climbs the tower before the ferry", ...o});
const J = (r, b, o = {}) => C.judgeRef(r, b, {rule: clean, offset: null, min: 0.34, ...o});

test("a clean book whose cited page holds the line's words agrees", () => {
  const v = J(ref({kind: "pdf"}), {row: row("ok"), pages});
  assert.equal(v.verdict, "agrees");
  assert.equal(v.pdfPage, 11);
});

test("no book, or a book outside the manifest, is no-book", () => {
  assert.equal(J(ref({book: null}), null).verdict, "no-book");
  assert.equal(J(ref(), null).why, "made is not in the manifest");
});

test("an unclean grade, a several-titles suspect, a flagged page or an unset rule is unclean", () => {
  assert.equal(J(ref({kind: "pdf"}), {row: row("not graded"), pages}).verdict, "unclean");
  assert.equal(J(ref({kind: "pdf"}), {row: row("ok", "same text under several titles"), pages}).verdict, "unclean");
  assert.match(J(ref({kind: "pdf"}), {row: row("ok (pages 11)"), pages}).why, /page 11 is flagged/);
  assert.match(J(ref({kind: "pdf"}), {row: row("ok"), pages}, {rule: null}).why, /decision A/);
});

test("a printed page with no known offset, too few words or too little support is check", () => {
  assert.match(J(ref({kind: "printed"}), {row: row("ok"), pages}).why, /no known offset/);
  assert.equal(J(ref({kind: "printed"}), {row: row("ok"), pages}, {offset: 0}).verdict, "agrees");
  assert.match(J(ref({kind: "pdf", text: "see p. 11"}), {row: row("ok"), pages}).why, /too few words/);
  assert.match(J(ref({kind: "pdf", page: 40, to: 40}), {row: row("ok"), pages}).why, /only 0% of the line's keywords/);
});

test("a bare page that fits as both printed and pdf, far apart, must be pinned; near readings agree", () => {
  const two = new Map([...pages, [41, page("The lantern keeper climbs the tower before the ferry")]]);
  assert.match(J(ref(), {row: row("ok"), pages: two}, {offset: 30}).why, /both page readings fit/);
  assert.equal(J(ref(), {row: row("ok"), pages}, {offset: 1}).verdict, "agrees");
});

test("refs are found on the lines and carry their book within a file", () => {
  const refs = C.refsOf([{file: "a.md", line: 1, text: "Lantern rules, V20 p. 11 and p. 12"}, {file: "a.md", line: 2, text: "More, p. 13"}, {file: "b.md", line: 1, text: "Alone, p. 14"}]);
  assert.deepEqual(refs.map(r => [r.file, r.line, r.book, r.page]), [["a.md", 1, "v20", 11], ["a.md", 1, "v20", 12], ["a.md", 2, "v20", 13], ["b.md", 1, null, 14]]);
});

test("the book-id map only names ids it confirmed", () => {
  for ( const [from, to] of Object.entries(C.BOOK_MAP.ids) ) { assert.ok(from && to); assert.ok(!C.BOOK_MAP.unconfirmed.includes(from)); }
});
