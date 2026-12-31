import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import test from 'node:test';
import { modelIds, models, poster, reel, scene } from '../src/components/studio/catalog.ts';

const size = (url: string) => { const file = 'public' + url; return existsSync(file) ? statSync(file).size : 0; };

test('cada máquina tem cena, partida e funcionamento em arquivo', () => {
  for (const id of modelIds) {
    for (const url of [scene(id), scene(id, true), poster(id), poster(id, true)]) assert.ok(size(url) > 8_000, `${id}: falta ${url}`);
    for (const url of [reel(id, 'boot'), reel(id, 'run')]) assert.ok(size(url) > 100_000, `${id}: falta ${url}`);
    assert.ok(size(reel(id, 'boot')) < 4_000_000, `${id}: partida pesada demais`);
  }
});

test('nenhuma máquina repete a cor de LED de outra', () => {
  const colors = modelIds.map(id => models[id].led.toLowerCase());
  assert.equal(new Set(colors).size, colors.length);
  for (const color of colors) assert.match(color, /^#[0-9a-f]{6}$/);
});
