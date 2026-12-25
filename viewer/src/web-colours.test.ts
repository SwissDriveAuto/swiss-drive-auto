import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ALL_COLOURS, colourCode, colourOf, parseColour, VEHICLE_COLOURS } from './web-colours.ts';

describe('web colours', () => {
  it('reads codes, long and short, with and without #', () => {
    for (const text of ['#c0392b', 'c0392b', ' #C0392B ']) assert.equal(parseColour(text), 0xc0392b, text);
    for (const text of ['#c33', 'c33', 'C33']) assert.equal(parseColour(text), 0xcc3333, text);
    assert.equal(parseColour('#000'), 0, 'black is a colour');
  });

  it('reads the names, also with spaces and both spellings of grey', () => {
    for (const text of ['darkred', 'DarkRed', 'dark red']) assert.equal(parseColour(text), 0x8b0000, text);
    assert.equal(parseColour('grey'), parseColour('gray'));
    assert.equal(parseColour('aqua'), parseColour('cyan'));
  });

  it('refuses anything else', () => {
    for (const text of ['', '#', '#12', '#1234', '#12345678', 'rot', 'constructor', 'transparent', 'rgb(1,2,3)', '-1', '0x123456']) assert.equal(parseColour(text), undefined, text);
  });

  it('lists each colour once, and the first choice is a part of all', () => {
    assert.equal(ALL_COLOURS.length, 139);
    assert.equal(new Set(ALL_COLOURS.map(colourOf)).size, 139);
    assert.equal(new Set(VEHICLE_COLOURS).size, 24);
    for (const name of VEHICLE_COLOURS) assert.ok(ALL_COLOURS.includes(name), name);
    for (const name of ALL_COLOURS) assert.equal(parseColour(colourCode(colourOf(name))), colourOf(name));
  });
});
