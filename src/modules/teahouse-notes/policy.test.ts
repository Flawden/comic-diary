import test from "node:test";
import assert from "node:assert/strict";
import { eligibleNotes, moscowMinute, noteVisible, parseNote, type NoteInput } from "./policy";
const base: NoteInput = { placement: "CATALOG", title: "Заголовок", body: "Записка", enabled: true, sortOrder: 0, startMinute: null, endMinute: null };
const at = (time: string) => Date.parse(`2026-12-02T${time}:00+03:00`);
test("Moscow timezone and exact daytime/overnight half-open boundaries", () => {
  assert.equal(moscowMinute(Date.parse("2026-12-01T22:30:00Z")), 90);
  const day = {...base, startMinute: 360, endMinute: 1320};
  for (const [time, expected] of [["05:59",false],["06:00",true],["21:59",true],["22:00",false]] as const) assert.equal(noteVisible(day, at(time)), expected);
  const night = {...base, startMinute: 1320, endMinute: 360};
  for (const [time, expected] of [["21:59",false],["22:00",true],["00:00",true],["05:59",true],["06:00",false]] as const) assert.equal(noteVisible(night, at(time)), expected);
  assert.equal(noteVisible({...base, enabled: false}, at("12:00")), false);
  assert.equal(noteVisible(base, at("00:00")), true);
  assert.equal(noteVisible({...base,startMinute:0,endMinute:1},at("00:00")),true);
});
test("bounded strict input, paired times, plain text and no mass assignment", () => {
  assert.deepEqual(parseNote({...base, title:"  Чай  "}), {...base,title:"Чай"});
  for (const value of [null, [], {...base,id:1}, {...base,placement:"BOTH"}, {...base,enabled:"true"}, {...base,title:" "}, {...base,body:"x".repeat(1001)}, {...base,title:"x".repeat(121)}, {...base,body:"\u0000"}, {...base,sortOrder:1.5}, {...base,sortOrder:-1}, {...base,startMinute:1}, {...base,startMinute:60,endMinute:60}, {...base,startMinute:0,endMinute:1440}, {...base,startMinute:"06:00",endMinute:60}]) assert.equal(parseNote(value),null);
  assert.ok(parseNote({...base,body:"<script>alert(1)</script>\nТекст"})); // React renders text, never HTML.
});
test("deterministic ordering and no hardcoded fallback when all notes are absent", () => {
  const notes = [{...base,id:3,revision:1,sortOrder:2},{...base,id:2,revision:1},{...base,id:1,revision:1},{...base,id:4,revision:1,enabled:false}];
  assert.deepEqual(eligibleNotes(notes,at("12:00")).map(n=>n.id),[1,2,3]);
  assert.deepEqual(eligibleNotes([],at("12:00")),[]);
});
