import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { WatchFirstList } from './WatchFirstSection';
import WatchFirstSection from './WatchFirstSection';
import { watchFirstFor } from '@/lib/franchise/watchFirst';

vi.mock('@/lib/firebase/config', () => ({ auth: {}, default: {} }));

describe('WatchFirstSection', () => {
  it('renders nothing for a title without a list', () => {
    const { container } = render(<WatchFirstSection mediaType="movie" id={1} />);
    expect(container.innerHTML).toBe('');
  });

  it('numbers "Bör ses" and "Bra att ha sett" as one continuous order, with the tier in text', () => {
    const entry = watchFirstFor('tv', 84958, 2)!;
    render(<WatchFirstList entry={entry} getState={() => 'unseen'} showSeen={false} />);
    expect(screen.getByText('Bör ses')).toBeTruthy();
    expect(screen.getByText('Bra att ha sett (valfritt)')).toBeTruthy();
    const items = screen.getAllByRole('listitem').map((li) => li.textContent ?? '');
    expect(items).toHaveLength(entry.prereqs.length);
    items.forEach((t, i) => expect(t.startsWith(`${i + 1}.`)).toBe(true));
  });

  it('says "Sedd" in words for a seen title and announces readiness when all musts are seen', () => {
    const entry = watchFirstFor('movie', 453395)!;
    render(<WatchFirstList entry={entry} getState={(p) => (p.tier === 'must' ? 'seen' : 'unseen')} showSeen />);
    expect(screen.getAllByText('Sedd').length).toBeGreaterThan(0);
    expect(screen.getByText(/Du har sett allt/)).toBeTruthy();
  });
});
