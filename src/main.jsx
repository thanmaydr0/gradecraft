import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardCheck,
  CloudUpload,
  FileText,
  GraduationCap,
  History,
  LoaderCircle,
  Menu,
  Plus,
  ShieldCheck,
  Target,
  X,
} from 'lucide-react';
import './index.css';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { PageViewMotion } from '@/components/MotionPrimitives';
import { AccuracyDashboard } from '@/components/AccuracyDashboard';
import { StudioResultView, StudioReviewView, StudioStepper, StudioUploadView } from '@/components/StudioViews';
import { HistoryView, SchemesView } from '@/components/LibraryViews';

const API = '/api';
const SESSION_STORAGE_KEY = 'gradecraft-anonymous-session-v1';
let sessionTokenPromise;

async function getSessionToken() {
  let token = window.localStorage.getItem(SESSION_STORAGE_KEY);
  if (token) return token;
  if (!sessionTokenPromise) {
    sessionTokenPromise = window.fetch(`${API}/session`, { method: 'POST' })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok || !data.session_token) {
          throw new Error(data.detail || 'Could not create a private GradeCraft workspace.');
        }
        window.localStorage.setItem(SESSION_STORAGE_KEY, data.session_token);
        return data.session_token;
      })
      .finally(() => { sessionTokenPromise = undefined; });
  }
  return sessionTokenPromise;
}

async function apiFetch(url, options = {}) {
  const token = await getSessionToken();
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  return window.fetch(url, { ...options, headers });
}

async function readApiJson(response, fallbackMessage) {
  let data = null;
  try {
    data = await response.json();
  } catch {
    // Render's edge can return an empty/non-JSON 502 while a sleeping service
    // starts. Keep the upload flow from replacing that useful status with a
    // misleading "Unexpected end of JSON input" error.
  }

  if (!response.ok) {
    const detail = typeof data?.detail === 'string' ? data.detail : '';
    const status = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;
    throw new Error(detail || `${fallbackMessage} (${status}). The server returned no readable error details; check the deployment status and retry.`);
  }

  if (!data || typeof data !== 'object') {
    throw new Error(`${fallbackMessage}: the server returned an empty or invalid response.`);
  }
  return data;
}

function suggestedMappings(prepared) {
  const restored = {};
  for (const match of prepared?.matches || []) {
    if (match.exact_label_match && match.confidence === 'high') {
      restored[match.student_id] = match.reference_id;
    }
  }
  for (const review of prepared?.reviewed_questions || []) {
    if (review.student_question_id && review.reference_question_id) {
      restored[review.student_question_id] = review.reference_question_id;
    }
  }
  return restored;
}

function App() {
  const [activeTab, setActiveTab] = useState('studio'); // 'studio' | 'accuracy' | 'history' | 'knowledge'
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [bases, setBases] = useState([]);
  const [selectedKb, setSelectedKb] = useState('');
  const [answerFiles, setAnswerFiles] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyAction, setBusyAction] = useState('Processing...');
  const [batchProgress, setBatchProgress] = useState({ done: 0, total: 0, items: [] });
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [health, setHealth] = useState(null);

  const [prepared, setPrepared] = useState(null);
  const [preparedBatch, setPreparedBatch] = useState([]);
  const [batchId, setBatchId] = useState('');
  const [mappings, setMappings] = useState({});
  const [batchMappings, setBatchMappings] = useState({});
  const [batchFailures, setBatchFailures] = useState([]);
  const [reviewFilter, setReviewFilter] = useState('all');
  const [expandedOcr, setExpandedOcr] = useState({});

  const [result, setResult] = useState(null);
  const [batchResults, setBatchResults] = useState([]);
  const [resultTab, setResultTab] = useState('breakdown');
  const [copiedReport, setCopiedReport] = useState(false);

  const [history, setHistory] = useState([]);
  const [historySearch, setHistorySearch] = useState('');
  const [historyFilter, setHistoryFilter] = useState('all');

  const [accuracy, setAccuracy] = useState(null);
  const [accuracyLoading, setAccuracyLoading] = useState(false);

  const [showAddKb, setShowAddKb] = useState(false);
  const [newKbName, setNewKbName] = useState('');
  const [newKbFile, setNewKbFile] = useState(null);

  useEffect(() => {
    if (!busy) return;
    setElapsed(0);
    const timer = setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  const fetchAccuracy = async () => {
    setAccuracyLoading(true);
    try {
      const res = await apiFetch(`${API}/accuracy`);
      if (res.ok) {
        const data = await res.json();
        setAccuracy(data);
      }
    } catch {
      // Non-fatal on initial load
    } finally {
      setAccuracyLoading(false);
    }
  };

  const refreshData = async (restoreReview = false) => {
    try {
      const [kbRes, healthRes, prepRes, histRes, accRes] = await Promise.all([
        apiFetch(`${API}/knowledge-bases`),
        apiFetch(`${API}/health`),
        apiFetch(`${API}/prepared`),
        apiFetch(`${API}/results`),
        apiFetch(`${API}/accuracy`),
      ]);

      const kbData = await kbRes.json().catch(() => []);
      const healthData = await healthRes.json().catch(() => null);
      const prepData = prepRes.ok ? await prepRes.json().catch(() => []) : [];
      const histData = histRes.ok ? await histRes.json().catch(() => []) : [];
      const accData = accRes.ok ? await accRes.json().catch(() => null) : null;

      setHealth(healthData);
      if (accData) setAccuracy(accData);

      if (Array.isArray(kbData)) {
        setBases(kbData);
        setSelectedKb((curr) => (kbData.some((b) => b.id === curr) ? curr : kbData[0]?.id || ''));
      }

      if (Array.isArray(histData)) {
        setHistory(histData);
      }

      if (restoreReview && Array.isArray(prepData) && prepData.length > 0) {
        let restoredBatch = [];
        let restoredFailures = [];
        const savedReview = prepData[0];
        if (savedReview.batch_id) {
          const batchRes = await apiFetch(`${API}/batches/${savedReview.batch_id}`);
          if (batchRes.ok) {
            const batchData = await batchRes.json();
            restoredBatch = (batchData.items || []).filter((item) => item.prepared).map((item) => item.prepared);
            restoredFailures = (batchData.items || []).filter((item) => item.error).map((item) => ({ student: item.student, error: item.error }));
            setBatchId(savedReview.batch_id);
            setPreparedBatch(restoredBatch);
            setBatchFailures(restoredFailures);
          }
        }
        const saved = restoredBatch[0] || savedReview;
        setPrepared(saved);
        if (saved.knowledgeBaseId) setSelectedKb(saved.knowledgeBaseId);
        const restored = suggestedMappings(saved);
        setMappings(restored);
        if (restoredBatch.length > 0) {
          setBatchMappings(Object.fromEntries(restoredBatch.map((item) => [item.prepared_id, suggestedMappings(item)])));
        } else if (saved.batch_id) {
          setBatchMappings({ [saved.prepared_id]: restored });
        }

        if (saved.status === 'grading_failed') {
          setError(saved.error || 'The previous grading process was interrupted. Your mappings have been restored.');
        }
      }
    } catch (err) {
      setError(err.message || 'Cannot reach GradeCraft server. Please make sure the API is running.');
    }
  };

  useEffect(() => {
    refreshData(true);
  }, []);

  useEffect(() => {
    if (!prepared?.prepared_id || busy) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        await apiFetch(`${API}/prepared/${prepared.prepared_id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            mappings: prepared.student_questions.map((q) => ({
              student_id: q.id,
              reference_id: mappings[q.id] || null,
            })),
          }),
        });
      } catch (err) {
        if (err.name !== 'AbortError') {
          console.warn('Autosave mapping warning:', err.message);
        }
      }
    }, 400);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [prepared?.prepared_id, mappings, busy]);

  useEffect(() => {
    if (preparedBatch.length < 2 || !prepared?.prepared_id) return;
    setBatchMappings((current) => ({ ...current, [prepared.prepared_id]: mappings }));
  }, [prepared?.prepared_id, mappings, preparedBatch.length]);

  const handleUploadKb = async (e) => {
    e.preventDefault();
    if (!newKbName.trim() || !newKbFile) return;

    setBusy(true);
    setBusyAction('Reading and indexing marking scheme with Gemini...');
    setBatchProgress({ done: 0, total: 0, items: [] });
    setError('');

    try {
      const body = new FormData();
      body.append('name', newKbName.trim());
      body.append('file', newKbFile);

      const res = await apiFetch(`${API}/knowledge-bases`, { method: 'POST', body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to add marking scheme.');

      await refreshData();
      setSelectedKb(data.id);
      setShowAddKb(false);
      setNewKbName('');
      setNewKbFile(null);
      setSuccessMsg(`Marking scheme "${data.name}" saved.`);
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    setDragging(true);
  };

  const handleDragLeave = () => {
    setDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    const maxParallel = health?.max_parallel_scripts || 10;
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length && files.every((file) => file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) {
      if (files.length > maxParallel) {
        setError(`Selected the first ${maxParallel} PDFs (max batch size).`);
        setAnswerFiles(files.slice(0, maxParallel));
      } else {
        setAnswerFiles(files);
        setError('');
      }
    } else {
      setError('Please upload PDF student booklets only.');
    }
  };

  const handlePreparePaper = async (e) => {
    e.preventDefault();
    if (!answerFiles.length || !selectedKb) return;

    setBusy(true);
    setBusyAction('Running Gemini OCR & geometric left-margin detection...');
    setBatchProgress({ done: 0, total: answerFiles.length, items: [] });
    setError('');
    setResult(null);
    setBatchResults([]);
    setPrepared(null);
    setPreparedBatch([]);
    setBatchFailures([]);
    setBatchMappings({});
    setBatchId('');

    try {
      if (answerFiles.length === 1) {
        const body = new FormData();
        body.append('kb_id', selectedKb);
        body.append('file', answerFiles[0]);
        const res = await apiFetch(`${API}/prepare`, { method: 'POST', body });
        const data = await readApiJson(res, 'Could not prepare the student paper');
        setPrepared(data);
        setMappings(suggestedMappings(data));
      } else {
        const body = new FormData();
        body.append('kb_id', selectedKb);
        answerFiles.forEach((file) => body.append('files', file));
        const start = await apiFetch(`${API}/prepare-batch`, { method: 'POST', body });
        const started = await readApiJson(start, 'Could not start the paper batch');
        setBatchId(started.batch_id);

        let batchState;
        do {
          await new Promise((resolve) => setTimeout(resolve, 1400));
          const statusRes = await apiFetch(`${API}/batches/${started.batch_id}`);
          batchState = await readApiJson(statusRes, 'Could not read paper batch progress');
          const finished = (batchState.items || []).filter((item) => item.prepared || item.error).length;
          setBatchProgress({ done: finished, total: answerFiles.length, items: batchState.items || [] });
          setBusyAction(`Reading & detecting question margins in parallel: ${finished} of ${answerFiles.length} scripts ready...`);
        } while (batchState.status === 'preparing');

        const ready = (batchState.items || []).filter((item) => item.prepared).map((item) => item.prepared);
        const failed = (batchState.items || []).filter((item) => item.error).map((item) => ({ student: item.student, error: item.error }));
        setPreparedBatch(ready);
        setBatchFailures(failed);
        const nextMaps = Object.fromEntries(ready.map((item) => [item.prepared_id, suggestedMappings(item)]));
        setBatchMappings(nextMaps);
        if (!ready.length) {
          throw new Error(failed.map((item) => `${item.student}: ${item.error}`).join('\n') || 'No scripts could be prepared.');
        }
        setPrepared(ready[0]);
        setMappings(nextMaps[ready[0].prepared_id] || {});
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      setBatchProgress({ done: 0, total: 0, items: [] });
    }
  };

  const handleEvaluate = async () => {
    if (!prepared) return;

    setBusy(true);
    setBusyAction('Running Parallel Rubric Grading & Best-Five Scoring...');
    setBatchProgress({ done: 0, total: preparedBatch.length || 1, items: [] });
    setError('');

    try {
      if (preparedBatch.length > 1 && batchId) {
        const items = preparedBatch.map((paper) => {
          const paperMappings = paper.prepared_id === prepared.prepared_id
            ? mappings
            : (batchMappings[paper.prepared_id] || suggestedMappings(paper));
          return {
            prepared_id: paper.prepared_id,
            mappings: paper.student_questions.map((question) => ({
              student_id: question.id,
              reference_id: paperMappings[question.id] || null,
            })),
          };
        });
        const start = await apiFetch(`${API}/evaluate-batch`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
        });
        const started = await start.json();
        if (!start.ok) throw new Error(started.detail || 'Could not start batch grading.');

        let batchState;
        do {
          await new Promise((resolve) => setTimeout(resolve, 1200));
          const response = await apiFetch(`${API}/batches/${batchId}`);
          batchState = await response.json();
          if (!response.ok) throw new Error(batchState.detail || 'Could not read grading progress.');
          const completed = (batchState.items || []).filter((item) => item.status === 'complete' || item.status === 'grading_failed').length;
          setBatchProgress({ done: completed, total: items.length, items: batchState.items || [] });
          setBusyAction(`Grading ${items.length} scripts in parallel: ${completed} of ${items.length} complete...`);
        } while (batchState.status === 'grading' || batchState.status === 'preparing');

        const completedResults = (batchState.items || []).map((item) => item.result).filter(Boolean);
        const failed = (batchState.items || []).filter((item) => item.status !== 'complete');
        if (!completedResults.length) throw new Error(failed.map((item) => `${item.student}: ${item.error}`).join('\n') || 'No scripts completed grading.');
        setBatchResults(completedResults);
        setResult(completedResults[0]);
        setBatchFailures((current) => [...current, ...failed.map((item) => ({ student: item.student, error: item.error || `Status: ${item.status}` }))]);
        setSuccessMsg(`Parallel grading complete for ${completedResults.length} scripts.`);
      } else {
        const res = await apiFetch(`${API}/evaluate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prepared_id: prepared.prepared_id,
            mappings: prepared.student_questions.map((q) => ({
              student_id: q.id,
              reference_id: mappings[q.id] || null,
            })),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Evaluation failed.');
        setResult(data);
        setBatchResults([]);
        setSuccessMsg('Grading complete! Review the detailed rubric breakdown below.');
      }

      setPrepared(null);
      setPreparedBatch([]);
      setTimeout(() => setSuccessMsg(''), 5000);

      apiFetch(`${API}/results`)
        .then((r) => r.json())
        .then((items) => { if (Array.isArray(items)) setHistory(items); })
        .catch(() => {});
      fetchAccuracy();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
      setBatchProgress({ done: 0, total: 0, items: [] });
    }
  };

  const handleDownloadPdf = async (resultId, studentName) => {
    const id = resultId || result?.id;
    const name = studentName || result?.student || 'evaluation';
    if (!id) return;
    try {
      const response = await apiFetch(`${API}/results/${id}/pdf`);
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail.detail || 'Could not download report PDF.');
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name}-GradeCraft-Report.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.message || 'Could not download report PDF.');
    }
  };

  const handleCopyReport = () => {
    if (!result?.report) return;
    navigator.clipboard.writeText(result.report).then(() => {
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2500);
    });
  };

  const handleAutoAlignMatches = () => {
    if (!prepared) return;
    const next = { ...mappings };
    for (const match of prepared.matches || []) {
      if (match.exact_label_match) {
        next[match.student_id] = match.reference_id;
      }
    }
    setMappings(next);
  };

  const handleAutoAlignAllBatch = () => {
    if (!preparedBatch.length) return;
    const nextBatch = {};
    for (const paper of preparedBatch) {
      nextBatch[paper.prepared_id] = suggestedMappings(paper);
    }
    setBatchMappings(nextBatch);
    if (prepared?.prepared_id && nextBatch[prepared.prepared_id]) {
      setMappings(nextBatch[prepared.prepared_id]);
    }
  };

  const handleResetEvaluation = () => {
    setResult(null);
    setBatchResults([]);
    setPrepared(null);
    setPreparedBatch([]);
    setBatchId('');
    setBatchMappings({});
    setBatchFailures([]);
    setAnswerFiles([]);
    setMappings({});
    setError('');
  };

  const handleSelectBatchPaper = (next) => {
    if (!next || next.prepared_id === prepared?.prepared_id) return;
    if (prepared?.prepared_id) {
      setBatchMappings((current) => ({ ...current, [prepared.prepared_id]: mappings }));
    }
    setPrepared(next);
    setMappings(batchMappings[next.prepared_id] || suggestedMappings(next));
    setExpandedOcr({});
    setReviewFilter('all');
  };

  const historyStats = useMemo(() => {
    if (!history.length) return { total: 0, avg: 0, highest: 0 };
    const scores = history.map((h) => h.summary?.total || 0);
    const sum = scores.reduce((a, b) => a + b, 0);
    return {
      total: history.length,
      avg: (sum / history.length).toFixed(1),
      highest: Math.max(...scores),
    };
  }, [history]);

  const filteredHistory = useMemo(() => {
    return history.filter((item) => {
      const q = historySearch.toLowerCase();
      const matchSearch =
        !q ||
        item.student?.toLowerCase().includes(q) ||
        item.knowledgeBase?.toLowerCase().includes(q);
      if (!matchSearch) return false;
      const pct = item.summary?.percentage || 0;
      if (historyFilter === 'distinction') return pct >= 75;
      if (historyFilter === 'first_class') return pct >= 60 && pct < 75;
      if (historyFilter === 'pass') return pct < 60;
      return true;
    });
  }, [history, historySearch, historyFilter]);

  const navItems = [
    { id: 'studio', label: 'Evaluation Studio', icon: ClipboardCheck, count: null },
    {
      id: 'accuracy',
      label: 'Accuracy & Audit',
      icon: Target,
      badge: accuracy?.overall_accuracy_pct != null ? `${accuracy.overall_accuracy_pct}%` : null,
    },
    { id: 'history', label: 'Grading History', icon: History, count: history.length || null },
    { id: 'knowledge', label: 'Marking Schemes', icon: BookOpen, count: bases.length },
  ];

  const batchPct = batchProgress.total
    ? Math.round((100 * batchProgress.done) / batchProgress.total)
    : 0;

  return (
    <div className="min-h-screen studio-backdrop flex">
      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/50 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Obsidian Command Rail Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-[272px] flex-col border-r border-white/10 bg-[#0B0D12] px-4 py-6 text-slate-300 transition-transform duration-300 lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand */}
        <div className="flex items-center justify-between px-2 pb-6">
          <a
            href="#"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('studio');
            }}
            className="flex items-center gap-3 text-white no-underline"
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 via-violet-500 to-emerald-400 text-white shadow-[0_4px_18px_rgba(99,102,241,0.4)]">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <div className="text-lg font-extrabold tracking-tight leading-none">
                GradeCraft<span className="text-emerald-400">.</span>
              </div>
              <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                Assessment Atelier
              </div>
            </div>
          </a>
        </div>

        <div className="px-2 pb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
          Workspace
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                  if (item.id === 'accuracy') fetchAccuracy();
                }}
                className={`relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-semibold transition-colors cursor-pointer ${
                  active ? 'text-white' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                }`}
              >
                {active && (
                  <motion.div
                    layoutId="sidebar-active-pill"
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-gradient-to-r from-indigo-600/25 via-indigo-500/15 to-transparent border border-indigo-400/25"
                  />
                )}
                <Icon className={`relative z-10 h-4 w-4 ${active ? 'text-indigo-400' : ''}`} />
                <span className="relative z-10">{item.label}</span>
                {item.badge && (
                  <span className="relative z-10 ml-auto rounded-full bg-emerald-500/20 px-2 py-0.5 font-code text-[10px] font-bold text-emerald-300 border border-emerald-400/25">
                    {item.badge}
                  </span>
                )}
                {item.count !== null && item.count !== undefined && (
                  <span className="relative z-10 ml-auto rounded-full bg-white/10 px-2 py-0.5 font-code text-[10px] font-semibold text-slate-300">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Active Schemes Quick Drawer */}
        <div className="mt-6 flex flex-1 flex-col min-h-0">
          <div className="px-2 pb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500">
            Active Schemes
          </div>
          <div className="flex-1 space-y-1 overflow-y-auto pr-1">
            {bases.map((b) => {
              const selected = selectedKb === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  title={b.name}
                  onClick={() => {
                    setSelectedKb(b.id);
                    setActiveTab('studio');
                    setResult(null);
                    setPrepared(null);
                    setMappings({});
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition-colors cursor-pointer ${
                    selected
                      ? 'bg-white/10 text-white font-semibold'
                      : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  <span className="truncate flex-1">{b.name}</span>
                  {selected && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                </button>
              );
            })}
            {!bases.length && (
              <div className="px-2.5 py-2 text-xs text-slate-500">No schemes added yet.</div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setShowAddKb(true);
              setError('');
            }}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-white/[0.03] px-3 py-2 text-xs font-semibold text-slate-200 transition-colors hover:border-indigo-400/50 hover:bg-indigo-500/10 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Marking Scheme</span>
          </button>
        </div>

        {/* Status Box */}
        <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-slate-400">
            <span>Engine Status</span>
            <span className="inline-flex items-center gap-1.5 text-emerald-400">
              <span className={`h-1.5 w-1.5 rounded-full ${health?.ready ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
              {health?.ready ? 'Online' : 'Setup'}
            </span>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
            {health?.ready
              ? `Gemini Vision + AIMD Gate (${health.max_parallel_scripts || 10} scripts parallel)`
              : health?.error || 'Configure Gemini & Supabase in .env'}
          </p>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex flex-1 flex-col lg:pl-[272px] min-w-0">
        {/* Top Sticky Header */}
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-900/[0.06] bg-[#f6f6f3]/80 px-4 sm:px-8 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-xl border border-slate-200 bg-white p-2 text-slate-700 lg:hidden cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-slate-400">GradeCraft</span>
              <span className="text-slate-300">/</span>
              <span className="font-bold text-slate-900">
                {activeTab === 'studio' && 'Evaluation Studio'}
                {activeTab === 'accuracy' && 'Accuracy & Audit Telemetry'}
                {activeTab === 'history' && 'Grading History'}
                {activeTab === 'knowledge' && 'Marking Schemes'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <Badge variant={health?.ready ? 'success' : 'destructive'}>
              <span className={`h-1.5 w-1.5 rounded-full ${health?.ready ? 'bg-emerald-500' : 'bg-rose-500'}`} />
              {health?.ready ? 'Gemini + Supabase Connected' : 'Setup Needed'}
            </Badge>
            {activeTab !== 'studio' && (
              <Button variant="default" size="sm" onClick={() => setActiveTab('studio')}>
                <Plus className="h-3.5 w-3.5" />
                <span>Studio</span>
              </Button>
            )}
          </div>
        </header>

        <div className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-8 sm:py-8 space-y-6">
          {/* Alerts */}
          <AnimatePresence>
            {error && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="flex items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-900 shadow-xs"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
                  <span className="whitespace-pre-line">{error}</span>
                </div>
                <button type="button" onClick={() => setError('')} className="text-rose-500 hover:text-rose-800 cursor-pointer">
                  <X className="h-4 w-4" />
                </button>
              </motion.div>
            )}

            {successMsg && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900 shadow-xs"
              >
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                  <span>{successMsg}</span>
                </div>
                <button type="button" onClick={() => setSuccessMsg('')} className="text-emerald-600 hover:text-emerald-800 cursor-pointer">
                  <X className="h-4 w-4" />
                </button>
              </motion.div>
            )}

            {busy && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="relative overflow-hidden rounded-2xl border border-indigo-400/20 bg-[#0B0D12] p-5 text-white shadow-xl"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <LoaderCircle className="h-5 w-5 animate-spin text-indigo-400" />
                    <div>
                      <div className="text-sm font-bold">{busyAction}</div>
                      <div className="mt-0.5 font-code text-[11px] text-slate-400">
                        Elapsed: {elapsed}s · Completed pages &amp; pairs cache automatically in Supabase
                      </div>
                    </div>
                  </div>
                  {batchProgress.total > 0 && (
                    <Badge variant="indigo" className="font-code">
                      {batchProgress.done}/{batchProgress.total} ({batchPct}%)
                    </Badge>
                  )}
                </div>

                {batchProgress.total > 1 && (
                  <div className="mt-4 space-y-2.5">
                    <div className="relative overflow-hidden rounded-full shimmer-bar">
                      <Progress value={batchPct || 8} className="bg-white/10" />
                    </div>
                    {batchProgress.items.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {batchProgress.items.map((item) => (
                          <span
                            key={item.prepared_id}
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold border ${
                              item.status === 'complete' || item.status === 'awaiting_review'
                                ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300'
                                : item.error
                                ? 'border-rose-400/30 bg-rose-500/15 text-rose-300'
                                : 'border-white/10 bg-white/5 text-slate-300'
                            }`}
                          >
                            <span className="truncate max-w-[110px]">{item.student}</span>
                            <span className="opacity-75">· {item.status}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Views */}
          <AnimatePresence mode="wait">
            {activeTab === 'studio' && (
              <PageViewMotion viewKey={`studio-${result ? 'res' : prepared ? 'rev' : 'up'}`}>
                {!prepared && !result && (
                  <div>
                    <h1 className="text-3xl font-extrabold tracking-tight text-slate-950 sm:text-[34px]">
                      Intelligent{' '}
                      <span className="font-editorial italic font-normal text-indigo-600 text-[38px]">
                        Exam Evaluation
                      </span>{' '}
                      Studio
                    </h1>
                    <p className="mt-1 text-sm text-slate-500">
                      High-precision question margin OCR paired with parallel rubric grading for 1–10 booklets.
                    </p>
                  </div>
                )}

                <StudioStepper prepared={prepared} result={result} />

                {!prepared && !result && (
                  <StudioUploadView
                    bases={bases}
                    selectedKb={selectedKb}
                    onSelectKb={(val) => {
                      setSelectedKb(val);
                      setResult(null);
                      setBatchResults([]);
                      setPrepared(null);
                      setPreparedBatch([]);
                      setBatchId('');
                      setBatchMappings({});
                      setMappings({});
                    }}
                    answerFiles={answerFiles}
                    setAnswerFiles={setAnswerFiles}
                    dragging={dragging}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onOpenAddKb={() => {
                      setShowAddKb(true);
                      setError('');
                    }}
                    onSubmit={handlePreparePaper}
                    busy={busy}
                    history={history}
                    onOpenHistory={() => setActiveTab('history')}
                    onSelectHistoryResult={(item) => {
                      setResult(item);
                      setBatchResults([]);
                      setPrepared(null);
                    }}
                    maxParallel={health?.max_parallel_scripts || 10}
                    onError={setError}
                  />
                )}

                {prepared && !result && (
                  <StudioReviewView
                    prepared={prepared}
                    preparedBatch={preparedBatch}
                    mappings={mappings}
                    setMappings={setMappings}
                    batchMappings={batchMappings}
                    batchFailures={batchFailures}
                    reviewFilter={reviewFilter}
                    setReviewFilter={setReviewFilter}
                    expandedOcr={expandedOcr}
                    setExpandedOcr={setExpandedOcr}
                    busy={busy}
                    onSelectBatchPaper={handleSelectBatchPaper}
                    onAutoAlignMatches={handleAutoAlignMatches}
                    onAutoAlignAllBatch={handleAutoAlignAllBatch}
                    onReset={handleResetEvaluation}
                    onEvaluate={handleEvaluate}
                    suggestedMappings={suggestedMappings}
                  />
                )}

                {result && (
                  <StudioResultView
                    result={result}
                    setResult={setResult}
                    batchResults={batchResults}
                    resultTab={resultTab}
                    setResultTab={setResultTab}
                    copiedReport={copiedReport}
                    onCopyReport={handleCopyReport}
                    onDownloadPdf={handleDownloadPdf}
                    onReset={handleResetEvaluation}
                  />
                )}
              </PageViewMotion>
            )}

            {activeTab === 'accuracy' && (
              <PageViewMotion viewKey="accuracy">
                <AccuracyDashboard
                  accuracy={accuracy}
                  loading={accuracyLoading}
                  onRefresh={fetchAccuracy}
                  onOpenStudio={() => setActiveTab('studio')}
                />
              </PageViewMotion>
            )}

            {activeTab === 'history' && (
              <PageViewMotion viewKey="history">
                <HistoryView
                  history={history}
                  historyStats={historyStats}
                  historySearch={historySearch}
                  setHistorySearch={setHistorySearch}
                  historyFilter={historyFilter}
                  setHistoryFilter={setHistoryFilter}
                  filteredHistory={filteredHistory}
                  basesCount={bases.length}
                  onStartNew={() => {
                    setActiveTab('studio');
                    handleResetEvaluation();
                  }}
                  onViewResult={(item) => {
                    setResult(item);
                    setActiveTab('studio');
                  }}
                  onDownloadPdf={handleDownloadPdf}
                />
              </PageViewMotion>
            )}

            {activeTab === 'knowledge' && (
              <PageViewMotion viewKey="knowledge">
                <SchemesView
                  bases={bases}
                  onOpenAddKb={() => {
                    setShowAddKb(true);
                    setError('');
                  }}
                  onUseScheme={(kbId) => {
                    setSelectedKb(kbId);
                    setActiveTab('studio');
                    setResult(null);
                    setBatchResults([]);
                    setPrepared(null);
                    setPreparedBatch([]);
                    setBatchId('');
                    setBatchMappings({});
                  }}
                />
              </PageViewMotion>
            )}
          </AnimatePresence>
        </div>

        <footer className="mt-auto border-t border-slate-900/[0.06] px-4 py-4 sm:px-8 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div>
            <strong className="text-slate-900">GRADECRAFT</strong> — AI Handwritten Exam Evaluation Studio
          </div>
          <div className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            <span>Gemini Vision + Supabase · Examiner Verified</span>
          </div>
        </footer>
      </main>

      {/* Add Marking Scheme Modal (Radix Dialog) */}
      <Dialog open={showAddKb} onOpenChange={setShowAddKb}>
        <DialogContent>
          <DialogHeader>
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100 mb-2">
              <BookOpen className="h-5 w-5" />
            </div>
            <DialogTitle>Add Marking Scheme</DialogTitle>
            <DialogDescription>
              Upload an official solution key or rubric PDF/text file for GradeCraft to grade against.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleUploadKb} className="mt-4 space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="kb-name-input" className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Scheme Name / Subject Code
              </label>
              <Input
                id="kb-name-input"
                placeholder="e.g. NLP BAI601 — IAT 1"
                value={newKbName}
                onChange={(e) => setNewKbName(e.target.value)}
                required
                maxLength={80}
              />
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Solution Key PDF or Text File
              </span>
              <label
                htmlFor="kb-file-input"
                className={`flex items-center gap-3 rounded-2xl border-2 border-dashed p-4 text-xs transition-colors cursor-pointer ${
                  newKbFile
                    ? 'border-emerald-300 bg-emerald-50/50 text-emerald-900'
                    : 'border-slate-200 bg-slate-50/60 text-slate-600 hover:border-indigo-300'
                }`}
              >
                <input
                  id="kb-file-input"
                  type="file"
                  accept="application/pdf,.pdf,text/plain,.txt"
                  hidden
                  onChange={(e) => setNewKbFile(e.target.files?.[0] || null)}
                />
                {newKbFile ? (
                  <>
                    <FileText className="h-5 w-5 text-emerald-600 shrink-0" />
                    <span className="font-semibold truncate flex-1">{newKbFile.name}</span>
                    <Check className="h-4 w-4 text-emerald-600 shrink-0" />
                  </>
                ) : (
                  <>
                    <CloudUpload className="h-5 w-5 text-indigo-600 shrink-0" />
                    <span>
                      <strong>Click to select PDF/TXT</strong> solution key
                    </span>
                  </>
                )}
              </label>
            </div>

            <Button
              type="submit"
              variant="indigo"
              size="lg"
              disabled={!newKbName.trim() || !newKbFile || busy}
              className="w-full"
            >
              {busy ? (
                <>
                  <LoaderCircle className="h-4 w-4 animate-spin" />
                  <span>Extracting Scheme...</span>
                </>
              ) : (
                <>
                  <span>Save Marking Scheme</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
