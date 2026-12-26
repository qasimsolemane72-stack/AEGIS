import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import BeforeAfterSlider from './BeforeAfterSlider';

jest.mock('@monaco-editor/react', () => ({
  DiffEditor: ({ original, modified }) => (
    <div data-testid="monaco-diff-mock">
      <div>{original}</div>
      <div>{modified}</div>
    </div>
  )
}));

describe('BeforeAfterSlider', () => {
  const sampleRepairs = [
    {
      cwe: 'CWE-119',
      category: 'Bounds Safety',
      title: 'Bounds-Checked Slice Copy',
      beforeConstruct: 'memcpy(dest, src, len);',
      afterConstruct: 'dest[..len].copy_from_slice(&src[..len])',
      beforeLines: [1, 1],
      afterLines: [1, 2],
      explanation: 'Checks slice capacity before copying bytes.',
      verifiedBy: 'borrow-checker'
    },
    {
      cwe: 'CWE-416',
      category: 'Ownership & Lifetime',
      title: 'Move-Semantics Deallocation',
      beforeConstruct: 'free(buf);',
      afterConstruct: 'drop(buf)',
      beforeLines: [2, 2],
      afterLines: [3, 3],
      explanation: 'Prevents use-after-free at compile time.',
      verifiedBy: 'borrow-checker'
    }
  ];

  test('renders sliding window, updates split via scrubber and presets, and toggles Monaco Diff', () => {
    render(
      <BeforeAfterSlider
        beforeCode={'memcpy(dest, src, len);\nfree(buf);'}
        afterCode={'if len > dest.len() { return Err("overflow"); }\ndest[..len].copy_from_slice(&src[..len]);\ndrop(buf);'}
        beforeLabel="Before · Unsafe C"
        afterLabel="After · Safe Rust"
        repairs={sampleRepairs}
      />
    );

    expect(screen.getByText('2 repairs tracked')).toBeInTheDocument();
    expect(screen.getByText('What Got Repaired (2)')).toBeInTheDocument();
    expect(screen.getByText('50% / 50%')).toBeInTheDocument();

    const range = screen.getByLabelText('Slide before and after comparison');
    fireEvent.change(range, { target: { value: '75' } });
    expect(screen.getByText('75% / 25%')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Before Focus'));
    expect(screen.getByText('88% / 12%')).toBeInTheDocument();

    fireEvent.click(screen.getByText('After Focus'));
    expect(screen.getByText('12% / 88%')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Monaco Diff/i }));
    expect(screen.getByTestId('monaco-diff-mock')).toBeInTheDocument();
  });

  test('supports keyboard arrow adjustments and highlights selected repair lines', () => {
    const { container } = render(
      <BeforeAfterSlider
        beforeCode={'memcpy(dest, src, len);\nfree(buf);'}
        afterCode={'if len > dest.len() { return Err("overflow"); }\ndest[..len].copy_from_slice(&src[..len]);\ndrop(buf);'}
        repairs={sampleRepairs}
      />
    );

    const slider = screen.getByRole('slider', { name: 'Before and after reveal slider' });
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(screen.getByText('46% / 54%')).toBeInTheDocument();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(screen.getByText('50% / 50%')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Move-Semantics Deallocation'));
    expect(container.querySelectorAll('.hl-before').length).toBe(1);
    expect(container.querySelectorAll('.hl-after').length).toBe(1);
  });

  test('renders clean empty state when no repairs are provided', () => {
    render(<BeforeAfterSlider beforeCode="int x = 0;" afterCode="let x = 0;" repairs={[]} />);
    expect(screen.getByText('0 repairs tracked')).toBeInTheDocument();
    expect(screen.getByText('No repair items mapped yet.')).toBeInTheDocument();
  });
});
