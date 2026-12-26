import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Findings from './pages/Findings';
import FindingDetail from './pages/FindingDetail';
import * as api from './services/api';

jest.mock('recharts', () => ({
  ResponsiveContainer: ({ children }) => <div data-testid="recharts-mock">{children}</div>,
  BarChart: ({ children }) => <div>{children}</div>,
  Bar: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  Cell: () => null,
  AreaChart: ({ children }) => <div>{children}</div>,
  Area: () => null,
  CartesianGrid: () => null
}));

jest.mock('@monaco-editor/react', () => ({
  DiffEditor: () => <div data-testid="monaco-diff-mock" />
}));

describe('AEGIS Pages — RBAC, SSE Pipeline, Empty & Error States', () => {
  beforeEach(() => {
    localStorage.clear();
    jest.restoreAllMocks();
  });

  test('Login offers Zero-Login Interactive Demo button', async () => {
    const spy = jest.spyOn(api, 'enableStaticDemoSession');
    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/transpilation" element={<div>Demo Transpilation Ready</div>} />
        </Routes>
      </MemoryRouter>
    );

    const demoBtn = screen.getByRole('button', { name: /Explore Interactive Demo/i });
    fireEvent.click(demoBtn);
    expect(spy).toHaveBeenCalled();
    expect(await screen.findByText('Demo Transpilation Ready')).toBeInTheDocument();
  });

  test('Dashboard renders SSE Pipeline Status and hides New Scan button for viewer RBAC role', async () => {
    localStorage.setItem('user', JSON.stringify({ username: 'viewer1', role: 'viewer' }));
    jest.spyOn(api, 'getDashboard').mockResolvedValue({
      data: {
        riskScore: 45,
        severityBreakdown: { critical: 1, high: 0, medium: 0, low: 0, info: 0 },
        totalOpenFindings: 1,
        fpRate: 0.05,
        wcetCompliance: 0.9,
        scanTrend: [{ label: 'Today', riskScore: 45, findings: 1 }],
        recentProjects: [{ _id: 'p1', name: 'TestProj' }],
        recentScans: [],
        recentFindings: [],
        runningScanId: 'scan123',
        pipelineStatus: {
          ast: { status: 'completed', progress: 100 },
          gnn: { status: 'running', progress: 25 },
          sae: { status: 'pending', progress: 0 },
          z3: { status: 'pending', progress: 0 }
        }
      }
    });

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    );

    expect(await screen.findByText('Pipeline Status (SSE Live)')).toBeInTheDocument();
    expect(screen.getByText('Cycle Model Pass')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New Scan/i })).not.toBeInTheDocument();
  });

  test('Findings displays empty state and API error banner cleanly', async () => {
    const mockGetFindings = jest.spyOn(api, 'getFindings')
      .mockResolvedValueOnce({ data: { items: [], pagination: { total: 0, pages: 1, limit: 50 } } })
      .mockRejectedValueOnce({ response: { data: { error: 'Database unavailable' } } });

    render(
      <MemoryRouter>
        <Findings />
      </MemoryRouter>
    );

    expect(await screen.findByText('No findings')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Apply/i }));
    await waitFor(() => expect(mockGetFindings).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Database unavailable')).toBeInTheDocument();
  });

  test('FindingDetail enforces RBAC button gating for viewer vs analyst', async () => {
    jest.spyOn(api, 'getFinding').mockResolvedValue({
      data: {
        _id: 'f1',
        projectId: 'p1',
        filePath: 'src/a.c',
        lineStart: 4,
        lineEnd: 6,
        severity: 'critical',
        cwe: 'CWE-119',
        title: 'Buffer Copy',
        confidence: 0.94,
        status: 'open',
        codeSnippet: 'memcpy(d, s, n);',
        suggestedFixCode: 'if (n > 32) return -1;\nmemcpy(d, s, n);',
        z3Witness: '(check-sat) ; -> sat',
        z3Status: 'sat',
        repairs: [],
        candidateFixes: [{ code: 'if (n > 32) return -1;', explanation: 'Bound check', status: 'pending' }],
        reverifyAttempts: 0
      }
    });

    // Viewer: mutation buttons hidden
    localStorage.setItem('user', JSON.stringify({ username: 'v', role: 'viewer' }));
    const { unmount } = render(
      <MemoryRouter initialEntries={['/findings/f1']}>
        <Routes>
          <Route path="/findings/:id" element={<FindingDetail />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByText('Buffer Copy')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Verify with Z3/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Accept Fix/i })).not.toBeInTheDocument();
    unmount();

    // Analyst: mutation buttons visible
    localStorage.setItem('user', JSON.stringify({ username: 'a', role: 'analyst' }));
    render(
      <MemoryRouter initialEntries={['/findings/f1']}>
        <Routes>
          <Route path="/findings/:id" element={<FindingDetail />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByRole('button', { name: /^Verify with Z3$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Accept Fix/i })).toBeInTheDocument();
  });
});
