import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmedBootDuration, modelIds, models } from '../src/components/studio/catalog.ts';
import { framingAt, ignitions } from '../src/components/studio/ignition.ts';

const rest = (yaw: number) => ({ yaw, pitch: .235, zoom: 1, bleed: 0, x: 0, y: 0, z: 0 });
const path = (id: typeof modelIds[number]) => {
  const { shots, turns = 0 } = ignitions[id], { angle } = models[id];
  return [{ at: 0, ...rest(angle) }, ...shots.map(s => ({ ...rest(s.yaw), ...s, bleed: s.bleed ?? 0, y: s.rise ?? 0 })),
    { at: 1, ...rest(angle + turns * Math.PI * 2) }];
};

test('cada máquina tem uma partida própria, completa e em ordem', () => {
  const seen = new Set<string>();
  for (const id of modelIds) {
    const own = ignitions[id];
    assert.equal(own.fans.length, models[id].fans, id + ': uma entrada por ventoinha');
    if (models[id].psu) assert.ok(own.supply?.length, id + ': fonte com ventoinhas');
    const times = own.shots.map(s => s.at);
    assert.deepEqual(times, [...times].sort((a, b) => a - b));
    assert.ok(times[0] > 0 && times.at(-1)! < .9);
    // The shorter, server-confirmed activation must also finish lighting up.
    for (const at of [...own.fans, ...own.supply ?? []]) {
      assert.ok(at >= own.power, id + ': nada gira antes da energia');
      assert.ok(at * confirmedBootDuration / 1000 + own.fillTime < confirmedBootDuration / 1000, id + ': acende a tempo');
    }
    seen.add(JSON.stringify(own.shots));
  }
  assert.equal(seen.size, modelIds.length);
});

test('a câmera sai e volta à vista neutra sem saltos', () => {
  for (const id of modelIds) {
    const keys = path(id), { angle } = models[id], turns = ignitions[id].turns ?? 0;
    assert.equal(framingAt(keys, 0).yaw, angle);
    assert.ok(Math.abs(framingAt(keys, 1).yaw - angle - turns * Math.PI * 2) < 1e-9);
    const frames = 276; // 4.6 s at 60 fps
    let before = framingAt(keys, 0), speed = 0;
    for (let i = 1; i <= frames; i++) {
      const now = framingAt(keys, i / frames), step = now.yaw - before.yaw;
      assert.ok(Math.abs(step) < .06, `${id}: giro brusco no quadro ${i}`);
      assert.ok(Math.abs(step - speed) < .006, `${id}: tranco no quadro ${i}`);
      assert.ok(now.zoom >= .99 && now.zoom < 3.2, `${id}: zoom fora da faixa`);
      before = now; speed = step;
    }
  }
});
