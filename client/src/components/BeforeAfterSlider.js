import React, { useRef, useState } from 'react';
import { DiffEditor } from '@monaco-editor/react';
import { SlidersHorizontal, Columns2, ShieldCheck, AlertTriangle, ArrowRight } from 'lucide-react';
import './BeforeAfterSlider.css';

function isLineInRange(lineNum, range) {
  if (!Array.isArray(range) || range.length < 2) return false;
  return lineNum >= range[0] && lineNum <= range[1];
}

export default function BeforeAfterSlider({
  beforeCode = '',
  afterCode = '',
  beforeLang = 'c',
  afterLang = 'rust',
  beforeLabel = 'Before · Vulnerable',
  afterLabel = 'After · Repaired',
  repairs = []
}) {
  const [mode, setMode] = useState('slider'); // 'slider' | 'diff'
  const [split, setSplit] = useState(50);
  const [activeRepairIdx, setActiveRepairIdx] = useState(repairs.length ? 0 : null);
  const viewportRef = useRef(null);
  const draggingRef = useRef(false);

  const beforeLines = (beforeCode || '// Source not available').split('\n');
  const afterLines = (afterCode || '// Repaired output pending').split('\n');
  const maxLines = Math.max(beforeLines.length, afterLines.length);

  const activeRepair = activeRepairIdx !== null ? repairs[activeRepairIdx] : null;

  const updateSplitFromClientX = (clientX) => {
    const el = viewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplit(Math.max(4, Math.min(96, Math.round(pct))));
  };

  const handlePointerDown = (e) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerMove = (e) => {
    if (!draggingRef.current) return;
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const handleSelectRepair = (idx) => {
    setActiveRepairIdx(idx);
    if (mode === 'slider') {
      setSplit(50);
    }
    const repair = repairs[idx];
    const targetLine = repair?.afterLines?.[0] || repair?.beforeLines?.[0];
    if (targetLine && viewportRef.current) {
      const lineHeight = 22;
      const top = Math.max(0, (targetLine - 3) * lineHeight);
      if (typeof viewportRef.current.scrollTo === 'function') {
        viewportRef.current.scrollTo({ top, behavior: 'smooth' });
      } else {
        viewportRef.current.scrollTop = top;
      }
    }
  };

  return (
    <div className="before-after-wrapper">
      {/* Toolbar */}
      <div className="ba-toolbar card">
        <div className="ba-toolbar-left">
          <div className="ba-mode-tabs" role="tablist" aria-label="Comparison mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'slider'}
              className={`ba-tab ${mode === 'slider' ? 'active' : ''}`}
              onClick={() => setMode('slider')}
            >
              <SlidersHorizontal size={13} /> Sliding Window
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'diff'}
              className={`ba-tab ${mode === 'diff' ? 'active' : ''}`}
              onClick={() => setMode('diff')}
            >
              <Columns2 size={13} /> Monaco Diff
            </button>
          </div>
          <span className="ba-badge-count">
            <ShieldCheck size={13} /> {repairs.length} {repairs.length === 1 ? 'repair' : 'repairs'} tracked
          </span>
        </div>

        {mode === 'slider' && (
          <div className="ba-presets">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSplit(88)}>
              Before Focus
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSplit(50)}>
              50 / 50
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSplit(12)}>
              After Focus
            </button>
            <span className="ba-pct mono">{split}% / {100 - split}%</span>
          </div>
        )}
      </div>

      {/* Main Comparison Surface */}
      {mode === 'slider' ? (
        <div className="ba-slider-card card">
          <div className="ba-pane-headers">
            <span className="ba-pill before">
              <AlertTriangle size={12} /> {beforeLabel}
            </span>
            <span className="ba-pill after">
              <ShieldCheck size={12} /> {afterLabel}
            </span>
          </div>

          <div
            ref={viewportRef}
            className="ba-viewport"
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          >
            {/* Bottom Layer: AFTER (Repaired / Safe Rust) */}
            <div className="ba-layer ba-layer-after" aria-label={afterLabel}>
              {Array.from({ length: maxLines }).map((_, i) => {
                const lineNum = i + 1;
                const text = afterLines[i] ?? '';
                const highlighted = isLineInRange(lineNum, activeRepair?.afterLines);
                return (
                  <div key={i} className={`ba-line ${highlighted ? 'hl-after' : ''}`}>
                    <span className="ba-gutter">{lineNum}</span>
                    <span className="ba-marker">{highlighted ? '+' : ' '}</span>
                    <span className="ba-code">{text || ' '}</span>
                  </div>
                );
              })}
            </div>

            {/* Top Layer: BEFORE (Unsafe C/C++), clipped to split% */}
            <div
              className="ba-layer ba-layer-before"
              aria-label={beforeLabel}
              style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
            >
              {Array.from({ length: maxLines }).map((_, i) => {
                const lineNum = i + 1;
                const text = beforeLines[i] ?? '';
                const highlighted = isLineInRange(lineNum, activeRepair?.beforeLines);
                return (
                  <div key={i} className={`ba-line ${highlighted ? 'hl-before' : ''}`}>
                    <span className="ba-gutter">{lineNum}</span>
                    <span className="ba-marker">{highlighted ? '!' : ' '}</span>
                    <span className="ba-code">{text || ' '}</span>
                  </div>
                );
              })}
            </div>

            {/* Draggable Handle */}
            <div
              className="ba-divider"
              style={{ left: `${split}%` }}
              role="slider"
              tabIndex={0}
              aria-label="Before and after reveal slider"
              aria-valuemin={4}
              aria-valuemax={96}
              aria-valuenow={split}
              onPointerDown={handlePointerDown}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') setSplit((s) => Math.max(4, s - 4));
                if (e.key === 'ArrowRight') setSplit((s) => Math.min(96, s + 4));
              }}
            >
              <div className="ba-handle">
                <span>◀</span>
                <span>▶</span>
              </div>
            </div>
          </div>

          <div className="ba-scrubber-row">
            <span className="mono">{beforeLabel}</span>
            <input
              type="range"
              min={4}
              max={96}
              value={split}
              aria-label="Slide before and after comparison"
              onChange={(e) => setSplit(Number(e.target.value))}
            />
            <span className="mono">{afterLabel}</span>
          </div>
        </div>
      ) : (
        <div className="card ba-monaco-card">
          <DiffEditor
            height="380px"
            original={beforeCode || '// Source not available'}
            modified={afterCode || '// Repaired output pending'}
            originalLanguage={beforeLang === 'cpp' ? 'cpp' : 'c'}
            modifiedLanguage={afterLang === 'rust' ? 'rust' : 'c'}
            theme="vs-dark"
            options={{
              readOnly: true,
              renderSideBySide: true,
              minimap: { enabled: false },
              scrollBeyondLastLine: false,
              fontSize: 12
            }}
          />
        </div>
      )}

      {/* Repaired Constructs Breakdown */}
      <div className="card ba-repairs-card">
        <div className="ba-repairs-header">
          <h3>What Got Repaired ({repairs.length})</h3>
          <span className="ba-repairs-hint">Click any repair item to highlight lines in the sliding window</span>
        </div>

        {repairs.length === 0 ? (
          <div className="empty-msg">No repair items mapped yet.</div>
        ) : (
          <div className="ba-repairs-list">
            {repairs.map((r, idx) => (
              <button
                type="button"
                key={idx}
                className={`ba-repair-item ${activeRepairIdx === idx ? 'active' : ''}`}
                onClick={() => handleSelectRepair(idx)}
              >
                <div className="ba-repair-top">
                  <div className="ba-repair-badges">
                    <span className="badge badge-critical">{r.cwe || 'SAFETY'}</span>
                    <span className="ba-cat-tag">{r.category || 'Memory Safety'}</span>
                    <strong>{r.title}</strong>
                  </div>
                  <span className="ba-verified-pill">
                    <ShieldCheck size={12} /> {r.verifiedBy || 'verified'}
                  </span>
                </div>

                <div className="ba-transform-row mono">
                  <span className="ba-code-chip before" title={r.beforeConstruct}>
                    {r.beforeConstruct}
                  </span>
                  <ArrowRight size={14} className="ba-arrow" />
                  <span className="ba-code-chip after" title={r.afterConstruct}>
                    {r.afterConstruct}
                  </span>
                </div>

                <p className="ba-repair-exp">{r.explanation}</p>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
