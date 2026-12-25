import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SpendMeter } from '../src/ui/spend-meter';

describe('spend meter', () => {
  const meter = (spent: number, cap: number) => renderToStaticMarkup(<SpendMeter spent={spent} cap={cap}/>);

  it('warns from 80% and turns red at the cap', () => {
    expect(meter(799, 1000)).toContain('class="spend-meter"');
    expect(meter(800, 1000)).toContain('class="spend-meter warning"');
    expect(meter(999, 1000)).toContain('class="spend-meter warning"');
    expect(meter(1000, 1000)).toContain('class="spend-meter negative"');
  });

  it('never draws past its track and draws nothing without a cap', () => {
    expect(meter(5000, 1000)).toContain('width:100%');
    expect(meter(-1, 1000)).toContain('width:0%');
    expect(meter(1, 0)).toBe('');
  });
});
