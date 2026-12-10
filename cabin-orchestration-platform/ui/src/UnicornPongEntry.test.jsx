import React from 'react';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import UnicornPongEntry from './UnicornPongEntry.jsx';
import KioskControls from './KioskControls.jsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); });

it('keeps shared Pong scripts, styles and window mark byte-identical to Family Hub', () => {
  for (const asset of ['unicorn-pong.js', 'unicorn-pong.css', 'brand/window-mark.svg']) {
    const cabin = readFileSync(path.resolve('public', asset));
    const family = readFileSync(path.resolve('../../family-hub', asset));
    expect(cabin.equals(family), `${asset} differs between Cabin and Family Hub`).toBe(true);
  }
});

it('supports a React entry mounted after the script without autoactivation, and preserves kiosk on dialog Escape', () => {
  vi.useFakeTimers();
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false, addEventListener() {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const frames = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
  window.history.replaceState({}, '', '/?kiosk=1');
  // Execute the exact distributed classic script before React creates its button.
  window.eval(readFileSync(path.resolve('public/unicorn-pong.js'), 'utf8'));
  const view = render(<><KioskControls /><UnicornPongEntry /></>);
  const entry = screen.getByRole('button', { name: 'Screen Saver' });
  expect(entry.getAttribute('aria-haspopup')).toBe('dialog');
  expect(entry.querySelector('img').getAttribute('src')).toBe('/brand/window-mark.svg');
  vi.advanceTimersByTime(600000);
  expect(document.querySelector('dialog.unicorn-pong')).toBeNull();
  expect(frames).not.toHaveBeenCalled();
  fireEvent.click(entry.querySelector('img'));
  const dialog = screen.getByRole('dialog', { name: 'Screen Saver' });
  expect(dialog.open).toBe(true);
  expect(frames).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(entry);
  expect(screen.getByRole('switch', { name: 'Kiosk', checked: true })).toBeTruthy();
  fireEvent.keyDown(entry, { key: 'Escape' });
  expect(screen.getByRole('switch', { name: 'Kiosk', checked: false })).toBeTruthy();
  view.unmount();
  render(<UnicornPongEntry />);
  fireEvent.click(screen.getByRole('button', { name: 'Screen Saver' }));
  expect(document.querySelectorAll('dialog.unicorn-pong')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(dialog.open).toBe(false);
  dialog.remove();
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
});

// 2026-12-10: the unicorn-head brand mark was replaced by the window mark. The Pong game keeps its own unicorn
// characters (drawn in unicorn-pong.js); only the mark file name must be gone from every served or built surface.
it('no active surface references the retired unicorn-head brand mark, and the window mark is the one served', () => {
  const roots = ['src', 'public', 'index.html', '../../family-hub'];
  const skip = new Set(['node_modules', 'test', 'dist', 'package-lock.json']);
  const hits = [];
  const walk = target => {
    const stat = statSync(target);
    if (stat.isDirectory()) {
      for (const name of readdirSync(target)) if (!skip.has(name)) walk(path.join(target, name));
    } else if (/\.(jsx?|html|css|svg|json)$/.test(target) && !target.endsWith('UnicornPongEntry.test.jsx')) {
      if (readFileSync(target, 'utf8').includes('unicorn-head')) hits.push(target);
    }
  };
  for (const root of roots) walk(path.resolve(root));
  expect(hits).toEqual([]);
  expect(existsSync(path.resolve('public/brand/unicorn-head.svg'))).toBe(false);
  expect(existsSync(path.resolve('../../family-hub/brand/unicorn-head.svg'))).toBe(false);
  expect(readFileSync(path.resolve('public/brand/window-mark.svg'), 'utf8')).toMatch(/#DA2D31[\s\S]*#0568CE|#0568CE[\s\S]*#DA2D31/);
});
