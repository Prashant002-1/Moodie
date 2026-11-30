import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { filmHint, usePageTransitions } from '../../src/hooks/usePageTransitions';

const Where = () => <p data-testid="where">{useLocation().pathname}</p>;
function Shell({ onClick }: { onClick?: () => void }) {
  usePageTransitions(true);
  return <><Where /><Routes>
    <Route path="/list" element={<article><Link className="poster" to="/movie/7"><img alt="Poster for Past Lives" src="http://images.test/a.jpg" /></Link><Link onClick={onClick} to="/people">People</Link><Link to="/list?view=saved">Saved</Link></article>} />
    <Route path="*" element={<p>Elsewhere</p>} />
  </Routes></>;
}
const start = (run: boolean) => vi.fn((update: () => Promise<void>) => { if (run) void update(); return { finished: Promise.resolve() }; });
afterEach(() => { delete (document as { startViewTransition?: unknown }).startViewTransition; });

it('carries a move between pages through the browser’s transition, with the tapped poster named so it can travel', async () => {
  const transition = start(true);
  (document as unknown as { startViewTransition: unknown }).startViewTransition = transition;
  // jsdom does not load images: say where this one came from, as a browser would.
  Object.defineProperty(HTMLImageElement.prototype, 'currentSrc', { configurable: true, get() { return this.getAttribute('src'); } });
  const onClick = vi.fn();
  render(<MemoryRouter initialEntries={['/list']}><Shell onClick={onClick} /></MemoryRouter>);
  const poster = screen.getByRole('link', { name: 'Poster for Past Lives' });
  await userEvent.click(poster);
  expect(transition).toHaveBeenCalledTimes(1);
  expect(await screen.findByText('Elsewhere')).toBeInTheDocument();
  expect(screen.getByTestId('where')).toHaveTextContent('/movie/7');
  expect(filmHint(7)).toEqual({ id: 7, src: 'http://images.test/a.jpg', title: 'Past Lives' });
  expect(filmHint(8)).toBeNull();
});

it('leaves a link’s own handler, a move within the page and a new-tab click as they were', async () => {
  const transition = start(true);
  (document as unknown as { startViewTransition: unknown }).startViewTransition = transition;
  const onClick = vi.fn();
  render(<MemoryRouter initialEntries={['/list']}><Shell onClick={onClick} /></MemoryRouter>);
  // The same page with a different query is the router's own business.
  await userEvent.click(screen.getByRole('link', { name: 'Saved' }));
  expect(transition).not.toHaveBeenCalled();
  // A click that asks for a new tab is the browser's.
  const user = userEvent.setup();
  await user.keyboard('{Control>}'); await user.click(screen.getByRole('link', { name: 'People' })); await user.keyboard('{/Control}');
  expect(transition).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('link', { name: 'People' }));
  expect(onClick).toHaveBeenCalled();
  expect(transition).toHaveBeenCalledTimes(1);
  expect(await screen.findByText('Elsewhere')).toBeInTheDocument();
});

it('moves as it always did where the browser has no transitions', async () => {
  render(<MemoryRouter initialEntries={['/list']}><Shell /></MemoryRouter>);
  await userEvent.click(screen.getByRole('link', { name: 'People' }));
  expect(await screen.findByText('Elsewhere')).toBeInTheDocument();
});
