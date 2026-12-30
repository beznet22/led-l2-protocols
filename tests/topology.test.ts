import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { decodeScreenConfig, encodeScreenConfig, getScreenCabinets, loadScreenConfig } from '@novastar/screen';
import { buildTestLayout, layoutName } from '../devices/aowe/f500/test_topology.ts';

const WALL_SCR = join(import.meta.dir, '..', 'devices', 'aowe', 'f500', 'backups', 'aowe_f500_screen.scr');
const base = loadScreenConfig(WALL_SCR);

describe('single-cabinet test layouts (offline)', () => {
  test('1-card chain on port 0 encodes, decodes and reports expected crop/bandwidth', () => {
    const { config, info } = buildTestLayout(base, { kind: 'chain', count: 1, port: 0 });
    expect(info.name).toBe('p0_chain_n1');
    expect(layoutName({ kind: 'chain', count: 1, port: 0 })).toBe('p0_chain_n1');
    expect(info.gridCols).toBe(1);
    expect(info.gridRows).toBe(1);
    expect(info.cards).toEqual([{ port: 0, card: 0, x: 0, y: 0, width: 128, height: 256 }]);
    expect(info.source).toEqual({ x: 0, y: 0, width: 128, height: 256 });
    expect(info.estMbps).toBeCloseTo(47.19, 1);

    const decoded = decodeScreenConfig(encodeScreenConfig(config));
    expect(decoded.screens.length).toBe(1);
    const grid = decoded.screens[0] as unknown as { ScanBoardCols: number; ScanBoardRows: number };
    expect(grid.ScanBoardCols).toBe(1);
    expect(grid.ScanBoardRows).toBe(1);
    expect(getScreenCabinets(decoded.screens[0]!).length).toBe(1);
  });

  test('2- and 3-card chains add virtual cards left-to-right with one virtual port', () => {
    for (const n of [2, 3] as const) {
      const { config, info } = buildTestLayout(base, { kind: 'chain', count: n, port: 0 });
      expect(info.name).toBe(`p0_chain_n${n}`);
      expect(info.gridCols).toBe(n);
      expect(info.gridRows).toBe(1);
      expect(info.cards.map((c) => c.card)).toEqual(Array.from({ length: n }, (_, i) => i));
      expect(info.cards.map((c) => c.x)).toEqual(Array.from({ length: n }, (_, i) => i * 128));
      expect(info.cards.every((c) => c.y === 0 && c.port === 0)).toBe(true);
      expect(info.source).toEqual({ x: 0, y: 0, width: n * 128, height: 256 });
      expect(info.estMbps).toBeCloseTo(47.19 * n, 1);
      const decoded = decodeScreenConfig(encodeScreenConfig(config));
      expect(getScreenCabinets(decoded.screens[0]!).map((c) => c.receivingCard)).toEqual(Array.from({ length: n }, (_, i) => i));
    }
  });

  test('offset layouts move the single card to X=128 or Y=256 without changing its size', () => {
    const ox = buildTestLayout(base, { kind: 'offset-x', port: 0 });
    expect(ox.info.name).toBe('p0_offset-x');
    expect(ox.info.cards).toEqual([{ port: 0, card: 0, x: 128, y: 0, width: 128, height: 256 }]);
    expect(ox.info.source).toEqual({ x: 128, y: 0, width: 128, height: 256 });
    expect(ox.info.estMbps).toBeCloseTo(47.19, 1);

    const oy = buildTestLayout(base, { kind: 'offset-y', port: 0 });
    expect(oy.info.cards).toEqual([{ port: 0, card: 0, x: 0, y: 256, width: 128, height: 256 }]);
    expect(oy.info.source).toEqual({ x: 0, y: 256, width: 128, height: 256 });
  });

  test('port selection changes the port and layout name; base config is not mutated', () => {
    const before = JSON.stringify(base.screens);
    const { info } = buildTestLayout(base, { kind: 'chain', count: 2, port: 1 });
    expect(info.name).toBe('p1_chain_n2');
    expect(info.cards.every((c) => c.port === 1)).toBe(true);
    expect(JSON.stringify(base.screens)).toBe(before);
    const baseGrid = base.screens[0] as unknown as { ScanBoardCols: number; ScanBoardRows: number };
    expect(baseGrid.ScanBoardCols).toBe(18);
    expect(baseGrid.ScanBoardRows).toBe(2);
  });

  test('rejects invalid options', () => {
    expect(() => buildTestLayout(base, { kind: 'chain', count: 0, port: 0 })).toThrow();
    expect(() => buildTestLayout(base, { kind: 'chain', count: 19, port: 0 })).toThrow();
    expect(() => buildTestLayout(base, { kind: 'chain', count: 1, port: 8 })).toThrow();
  });
});
