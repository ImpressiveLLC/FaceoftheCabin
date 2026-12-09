import React from 'react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import UnicornPongEntry from './UnicornPongEntry.jsx';
import KioskControls from './KioskControls.jsx';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); });

it('keeps shared Pong scripts, styles and approved mark byte-identical to Family Hub', () => {
  for (const asset of ['unicorn-pong.js', 'unicorn-pong.css', 'brand/unicorn-head.svg']) {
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
  const entry = screen.getByRole('button', { name: 'Unicorn Pong screensaver' });
  expect(entry.getAttribute('aria-haspopup')).toBe('dialog');
  expect(entry.querySelector('img').getAttribute('src')).toBe('/brand/unicorn-head.svg');
  vi.advanceTimersByTime(600000);
  expect(document.querySelector('dialog.unicorn-pong')).toBeNull();
  expect(frames).not.toHaveBeenCalled();
  fireEvent.click(entry.querySelector('img'));
  const dialog = screen.getByRole('dialog', { name: 'Unicorn Pong screensaver' });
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
  fireEvent.click(screen.getByRole('button', { name: 'Unicorn Pong screensaver' }));
  expect(document.querySelectorAll('dialog.unicorn-pong')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(dialog.open).toBe(false);
  dialog.remove();
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
});
