import { fireEvent, render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { AustriaOfferTransfer } from './AustriaOfferTransfer';

describe('deutschen Neuvorgang bewusst vorbereiten', () => {
  it('startet nicht automatisch, sondern nur auf ausdrücklichen Klick', () => {
    const onPrepare = vi.fn();
    render(<AustriaOfferTransfer onPrepare={onPrepare} />);
    expect(onPrepare).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Neuen deutschen Vorgang vorbereiten' }));
    expect(onPrepare).toHaveBeenCalledTimes(1);
  });
  it('verhindert den Start während laufender Aktionen', () => {
    const onPrepare = vi.fn();
    render(<AustriaOfferTransfer disabled onPrepare={onPrepare} />);
    fireEvent.click(screen.getByRole('button', { name: 'Neuen deutschen Vorgang vorbereiten' }));
    expect(onPrepare).not.toHaveBeenCalled();
  });
});