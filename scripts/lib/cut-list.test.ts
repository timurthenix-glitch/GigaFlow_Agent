import test from "node:test";
import assert from "node:assert/strict";
import { cutList } from "./cut-list.ts";
test("cuts preserves context and distinct notes, sorts and deduplicates",()=>{
 const r=cutList("Версия 2\n00:45 Убрать логотип, 0:10 Тише звук, 00:45 Оставить логотип\n00:10 тише звук.");
 assert.ok(r.text.includes("повторов 1"));
 assert.match(r.text,/Версия 2[\s\S]*00:10[\s\S]*Тише звук[\s\S]*00:45 · сверить[\s\S]*Убрать логотип[\s\S]*Оставить логотип/);
 assert.equal(r.entities?.[1].type,"blockquote");
});
test("cuts handles long messages, missing timecodes and hours",()=>{
 assert.match(cutList("").text,/Добавь время/);
 assert.match(cutList("01:02:03 Музыка").text,/01:02:03/);
 assert.equal(cutList("00:05 "+"я".repeat(600)).entities?.[1].type,"expandable_blockquote");
 assert.ok(cutList("00:05 "+"я".repeat(4090)).text.length<4096);
});
