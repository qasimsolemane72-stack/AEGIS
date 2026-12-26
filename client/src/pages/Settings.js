import React, { useEffect, useState } from 'react';
import { Save, Shield } from 'lucide-react';
import { getSettings, updateSettings } from '../services/api';
import './Settings.css';

export default function Settings() {
  const [settings, setSettings] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const user = (() => {
    try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; }
  })();
  const isAdmin = user.role === 'admin';

  useEffect(() => {
    getSettings().then((res) => setSettings(res.data)).catch(console.error);
  }, []);

  const handleChange = (key, value) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    setSaved(false);
    setError('');
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      const payload = {
        quantizationLevel: settings.quantizationLevel,
        hardwareProfile: settings.hardwareProfile,
        z3Strictness: settings.z3Strictness,
        saeAdvancedMode: settings.saeAdvancedMode,
        offlineMode: settings.offlineMode,
        telemetryDisabled: settings.telemetryDisabled,
        maxReverifyAttempts: Number(settings.maxReverifyAttempts || 3)
      };
      const res = await updateSettings(payload);
      setSettings((prev) => ({ ...prev, ...res.data }));
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  if (!settings) return <div className="loading-state">Loading settings...</div>;

  const caps = settings.capabilities || {};

  return (
    <div className="settings-page">
      <div className="page-header">
        <div>
          <h1>Settings / Configuration</h1>
          <p>Model, hardware, Z3 strictness & air-gapped engine capabilities</p>
        </div>
        {isAdmin && (
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            <Save size={14} /> {saving ? 'Saving...' : saved ? 'Saved!' : 'Save Changes'}
          </button>
        )}
      </div>

      {!isAdmin && (
        <div className="card" style={{ marginBottom: 12, padding: '10px 14px', fontSize: 13 }}>
          Read-only view: administrator role required to modify global settings.
        </div>
      )}
      {error && (
        <div className="card" style={{ marginBottom: 12, color: 'var(--critical)' }}>{error}</div>
      )}

      <div className="settings-grid">
        <div className="card">
          <h3>Model Configuration</h3>
          <div className="setting-row">
            <label>Quantization Level</label>
            <select disabled={!isAdmin} value={settings.quantizationLevel} onChange={(e) => handleChange('quantizationLevel', e.target.value)}>
              <option value="int4">INT4 (fastest, lowest precision)</option>
              <option value="int8">INT8 (recommended)</option>
              <option value="fp16">FP16</option>
              <option value="fp32">FP32 (highest precision)</option>
            </select>
          </div>
          <div className="setting-row">
            <label>Hardware Profile</label>
            <select disabled={!isAdmin} value={settings.hardwareProfile} onChange={(e) => handleChange('hardwareProfile', e.target.value)}>
              <option value="cpu">CPU Only</option>
              <option value="gpu">GPU (CUDA)</option>
              <option value="npu">NPU / Accelerator</option>
            </select>
          </div>
          <div className="setting-row">
            <label>SAE Advanced Mode</label>
            <label className="toggle">
              <input
                type="checkbox"
                disabled={!isAdmin}
                checked={Boolean(settings.saeAdvancedMode)}
                onChange={(e) => handleChange('saeAdvancedMode', e.target.checked)}
              />
              <span className="toggle-slider" />
            </label>
          </div>
        </div>

        <div className="card">
          <h3>Verification Engine</h3>
          <div className="setting-row">
            <label>Z3 Strictness</label>
            <select disabled={!isAdmin} value={settings.z3Strictness} onChange={(e) => handleChange('z3Strictness', e.target.value)}>
              <option value="relaxed">Relaxed (faster, larger buffer bounds)</option>
              <option value="standard">Standard</option>
              <option value="strict">Strict (tight 64-byte bounds)</option>
            </select>
          </div>
          <div className="setting-row">
            <label>Max Re-Verify Attempts</label>
            <input
              type="number"
              min={1}
              max={10}
              disabled={!isAdmin}
              value={settings.maxReverifyAttempts || 3}
              onChange={(e) => handleChange('maxReverifyAttempts', Number(e.target.value))}
            />
          </div>
        </div>

        <div className="card trust-card">
          <h3><Shield size={16} style={{ verticalAlign: -3, marginRight: 6 }} />Air-Gap Trust & Local Engines</h3>
          <div className="trust-row">
            <span>Offline Mode</span>
            <span className={`trust-val ${settings.offlineMode ? 'on' : 'off'}`}>
              {settings.offlineMode ? 'ENABLED' : 'DISABLED'}
            </span>
          </div>
          <div className="trust-row">
            <span>Z3 SMT Solver (WASM)</span>
            <span className="trust-val on">{caps.z3Wasm !== false ? 'ACTIVE' : 'UNAVAILABLE'}</span>
          </div>
          <div className="trust-row">
            <span>Clang AST Parser</span>
            <span className={`trust-val ${caps.clangAst ? 'on' : 'off'}`}>
              {caps.clangAst ? 'ACTIVE' : 'FALLBACK AST'}
            </span>
          </div>
          <div className="trust-row">
            <span>Rustc Borrow Checker</span>
            <span className={`trust-val ${caps.rustcBorrowChecker ? 'on' : 'off'}`}>
              {caps.rustcBorrowChecker ? 'ACTIVE (SANDBOXED)' : 'STATIC VERIFIER'}
            </span>
          </div>
          <div className="trust-row">
            <span>Worker Thread Pool</span>
            <span className="trust-val on">
              {caps.workerPool ? `${caps.workerPool.activeWorkers}/${caps.workerPool.maxWorkers} WORKERS` : 'ISOLATED'}
            </span>
          </div>
          <div className="trust-row">
            <span>Local LLM (Ollama)</span>
            <span className={`trust-val ${caps.localLlm?.available ? 'on' : 'off'}`}>
              {caps.localLlm?.available ? caps.localLlm.model : 'DISABLED (FORMAL ENGINE)'}
            </span>
          </div>
          <p className="trust-note">
            Self-hosted fonts and local Monaco bundle active. Zero outbound telemetry.
          </p>
        </div>
      </div>
    </div>
  );
}
