import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from './ThemeProvider.jsx';
import { NavRail } from './App.jsx';

describe('mobile navigation disclosure', () => {
  it('keeps all destinations and exposes critical secondary alerts', () => {
    const select = vi.fn();
    const { container } = render(<ThemeProvider><NavRail active="MONITORING" onSelect={select} alertLevels={{ RULES_ENGINE: 'critical' }} /></ThemeProvider>);
    expect(container.querySelectorAll('button[data-destination]')).toHaveLength(8);
    const details = container.querySelector('details');
    expect(details.querySelector('summary').getAttribute('aria-label')).toBe('More — CRITICAL alert');
    details.open = true;
    fireEvent.click(screen.getByRole('button', { name: 'Rules & Alerts' }));
    expect(select).toHaveBeenCalledWith('RULES_ENGINE');
    expect(details.open).toBe(false);
    expect(screen.getByRole('button', { name: 'Monitoring' }).getAttribute('aria-current')).toBe('page');
  });
  it('closes secondary navigation with Escape and returns focus', () => {
    const { container } = render(<ThemeProvider><NavRail active="HELPDESK" onSelect={() => {}} /></ThemeProvider>);
    const details = container.querySelector('details');
    details.open = true;
    fireEvent.keyDown(details, { key: 'Escape' });
    expect(details.open).toBe(false);
    expect(document.activeElement).toBe(details.querySelector('summary'));
  });
});
