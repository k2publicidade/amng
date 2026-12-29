/** AMNG concept enclosures. Design dimensions (mm) are only for rendering. */
export const models = {
  btc:  { name: 'Avalon A1566', width: 148, height: 296, depth: 334, fans: 2, psu: 0, blades: 9, rails: 3, angle: .615, cap: 30, offset: 0 },
  doge: { name: 'VolcMiner D1', width: 154, height: 320, depth: 317, fans: 2, psu: 75, blades: 7, rails: 0, angle: .65, cap: 34, offset: 22 },
  alph: { name: 'IceRiver AL3', width: 142, height: 303, depth: 391, fans: 2, psu: 72, blades: 9, rails: 2, angle: .77, cap: 38, offset: 58 },
  kda:  { name: 'Antminer KA3', width: 138, height: 295, depth: 382, fans: 2, psu: 62, blades: 7, rails: 4, angle: .86, cap: 32, offset: 91 },
  ckb:  { name: 'Antminer K7', width: 135, height: 288, depth: 361, fans: 2, psu: 68, blades: 11, rails: 1, angle: .62, cap: 33, offset: 68 },
  etc:  { name: 'Jasminer X16', width: 126, height: 396, depth: 412, fans: 3, psu: 0, blades: 9, rails: 0, angle: .94, cap: 39, offset: 0 },
  sc:   { name: 'Goldshell SC Box', width: 119, height: 234, depth: 258, fans: 2, psu: 0, blades: 7, rails: 0, angle: .69, cap: 20, offset: 0 },
} as const;
/** Floor kept around the case in the baked shadow (scripts/studio/bake_floor.py). */
export const floorMargin = 620;
export const floorShadow = (id: ModelId) => '/assets/studio/floor-' + id + '.webp';
export type ModelId = keyof typeof models;
export const modelIds = Object.keys(models) as ModelId[];
export const isModel = (id: string): id is ModelId => Object.hasOwn(models, id);
export const poster = (id: string, active = false) =>
  isModel(id) ? '/assets/studio/' + id + (active ? '-on' : '') + '.webp' : '/assets/miners/sc.png';
export const bootDuration = 4600;
export const confirmedBootDuration = 3600;
