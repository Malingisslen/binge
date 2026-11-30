import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WatchFirstList } from './WatchFirstSection';
import WatchFirstSection from './WatchFirstSection';
import { releaseDateOf, watchFirstFor } from '@/lib/franchise/watchFirst';

vi.mock('@/lib/firebase/config', () => ({ auth: {}, default: {} }));

describe('WatchFirstSection', () => {
  it('renders nothing for a title without a list', () => {
    const { container } = render(<WatchFirstSection mediaType="movie" id={1} />);
    expect(container.innerHTML).toBe('');
  });

  it('numbers every title 1..n in release order across both groups, with the tier in text', () => {
    const entry = watchFirstFor('tv', 84958, 2)!;
    render(<WatchFirstList entry={entry} getState={() => 'unseen'} showSeen={false} />);
    expect(screen.getByText('Bör ses')).toBeTruthy();
    expect(screen.getByText('Bra att ha sett (valfritt)')).toBeTruthy();
    const items = screen.getAllByRole('listitem').map((li) => li.textContent ?? '');
    expect(items).toHaveLength(entry.prereqs.length);
    const numbers = items.map((t) => Number(/^(\d+)\./.exec(t)?.[1])).sort((a, b) => a - b);
    expect(numbers).toEqual(entry.prereqs.map((_, i) => i + 1));
    // A title's number rises with its release date, whichever group it sits in.
    const byNumber = items
      .map((t) => ({ n: Number(/^(\d+)\./.exec(t)?.[1]), p: entry.prereqs.filter((q) => t.replace(/^\d+\./, '').startsWith(q.label)).sort((a, b) => b.label.length - a.label.length)[0] }))
      .sort((a, b) => a.n - b.n)
      .map((x) => releaseDateOf(x.p));
    expect(byNumber).toEqual([...byNumber].sort());
  });

  it('says "Sedd" in words for a seen title and announces readiness when all musts are seen', () => {
    const entry = watchFirstFor('movie', 453395)!;
    render(<WatchFirstList entry={entry} getState={(p) => (p.tier === 'must' ? 'seen' : 'unseen')} showSeen />);
    expect(screen.getAllByText('Sedd').length).toBeGreaterThan(0);
    expect(screen.getByText(/Du har sett allt/)).toBeTruthy();
  });
});
