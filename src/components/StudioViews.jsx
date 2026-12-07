import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Award,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  CloudUpload,
  Eye,
  FilePlus2,
  FileText,
  Layers,
  LoaderCircle,
  Printer,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AccuracyRing, AnimatedNumber, staggerContainer, staggerItem } from '@/components/MotionPrimitives';

export function StudioStepper({ prepared, result }) {
  const step = result ? 3 : prepared ? 2 : 1;
  const steps = [
    { id: 1, title: 'Scheme & Booklets' },
    { id: 2, title: 'Margin Verification' },
    { id: 3, title: 'Rubric Evaluation' },
  ];

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-900/[0.08] bg-white/90 px-4 py-3 shadow-xs backdrop-blur-sm">
      {steps.map((s, idx) => {
        const done = step > s.id || (step === 3 && s.id === 3);
        const active = step === s.id;
        return (
          <React.Fragment key={s.id}>
            <div
              className={`flex items-center gap-2.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition-all ${
                active
                  ? 'bg-slate-950 text-white shadow-sm'
                  : done
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200/70'
                  : 'text-slate-400'
              }`}
            >
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                  active
                    ? 'bg-indigo-500 text-white'
                    : done
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 text-slate-500'
                }`}
              >
                {done && !active ? <Check className="h-3 w-3" /> : s.id}
              </span>
              <span>{s.title}</span>
            </div>
            {idx < steps.length - 1 && (
              <div className="hidden h-px flex-1 min-w-[20px] bg-slate-200 sm:block" />
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
}

export function StudioUploadView({
  bases,
  selectedKb,
  onSelectKb,
  answerFiles,
  setAnswerFiles,
  dragging,
  onDragOver,
  onDragLeave,
  onDrop,
  onOpenAddKb,
  onManageParts,
  onSubmit,
  busy,
  history,
  onOpenHistory,
  onSelectHistoryResult,
  maxParallel = 10,
  onError,
}) {
  const activeBase = bases.find((b) => b.id === selectedKb) || null;
  return (
    <div className="space-y-6">
      {/* Quick Recent Pill Bar */}
      {!busy && history.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-900/[0.07] bg-white/85 px-4 py-2.5 shadow-xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mr-1">
            Recent
          </span>
          {history.slice(0, 4).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectHistoryResult(item)}
              className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50/90 px-3 py-1 text-xs font-medium text-slate-700 transition-all hover:border-indigo-300 hover:bg-indigo-50/60 hover:text-indigo-950 cursor-pointer"
            >
              <span className="truncate max-w-[140px]">{item.student}</span>
              <span className="font-code text-[11px] font-bold text-indigo-600">
                {item.summary?.total ?? 0}/50
              </span>
            </button>
          ))}
          <button
            type="button"
            onClick={onOpenHistory}
            className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
          >
            <span>All ({history.length})</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <form onSubmit={onSubmit} className="grid gap-6 lg:grid-cols-2">
        {/* Card 1: Marking Scheme & Textbook */}
        <Card className="flex flex-col justify-between">
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100">
                  <BookOpen className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base">1. Reference &amp; Textbook Parts</CardTitle>
                  <CardDescription className="mt-1">
                    Grade from a marking scheme, attached textbook chapters, or both.
                  </CardDescription>
                </div>
              </div>
              <Badge variant="indigo">Step 1</Badge>
            </div>
          </CardHeader>

          <CardContent className="flex flex-1 flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="scheme-select"
                  className="text-[11px] font-bold uppercase tracking-wider text-slate-500"
                >
                  Active Scheme / Textbook Reference
                </label>
                {bases.length > 0 ? (
                  <div className="relative">
                    <BookOpen className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-indigo-600" />
                    <select
                      id="scheme-select"
                      value={selectedKb}
                      onChange={(e) => onSelectKb(e.target.value)}
                      className="h-11 w-full appearance-none rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-10 text-sm font-semibold text-slate-900 transition-all hover:border-slate-300 focus:border-indigo-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer"
                    >
                      {bases.map((b) => {
                        const modeTag =
                          b.source_type === 'hybrid'
                            ? `Scheme + ${b.parts_count} TB`
                            : b.source_type === 'textbook'
                            ? `Textbook · ${b.parts_count} Part${b.parts_count !== 1 ? 's' : ''}`
                            : 'Scheme';
                        return (
                          <option key={b.id} value={b.id}>
                            {b.name} [{modeTag}{b.pages ? ` · ${b.pages}p` : ''}]
                          </option>
                        );
                      })}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 py-8 text-center">
                    <BookOpen className="h-7 w-7 text-slate-400" />
                    <p className="mt-2 text-sm font-semibold text-slate-800">No Schemes or Textbooks Yet</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Upload a marking scheme key or multi-part textbook chapters to begin.
                    </p>
                  </div>
                )}
              </div>

              {activeBase && (
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                      <Layers className="h-3.5 w-3.5 text-indigo-600" />
                      <span>
                        {activeBase.parts_count > 0
                          ? `${activeBase.parts_count} Textbook Part${activeBase.parts_count > 1 ? 's' : ''} Attached (${activeBase.textbook_pages || 0}p)`
                          : 'No Textbook Parts Attached'}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2.5 text-[11px]"
                      onClick={() => onManageParts(activeBase)}
                    >
                      <FilePlus2 className="h-3 w-3 text-indigo-600" />
                      <span>{activeBase.parts_count > 0 ? 'Manage Parts' : 'Add Textbook Parts'}</span>
                    </Button>
                  </div>
                  {activeBase.parts?.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {activeBase.parts.map((part) => (
                        <Badge key={part.id} variant="secondary" className="font-medium">
                          P{part.part_number}: {part.title} ({part.pages}p)
                        </Badge>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      Attach chapter/module PDFs to verify student concepts, theorems, and definitions against the textbook.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <Button type="button" variant="outline" size="sm" onClick={onOpenAddKb}>
                <FilePlus2 className="h-3.5 w-3.5 text-indigo-600" />
                <span>New Scheme / Textbook</span>
              </Button>
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                <span>Encrypted Supabase Workspace</span>
              </span>
            </div>
          </CardContent>
        </Card>

        {/* Card 2: Student Booklet Dropzone */}
        <Card className="flex flex-col justify-between">
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-50 text-violet-600 border border-violet-100">
                  <CloudUpload className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base">2. Upload Student Booklets</CardTitle>
                  <CardDescription className="mt-1">
                    Batch evaluate up to {maxParallel} handwritten PDF scripts in parallel.
                  </CardDescription>
                </div>
              </div>
              <Badge variant="violet">Up to {maxParallel} PDFs</Badge>
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            <div
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              onClick={() => document.getElementById('student-file-input')?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => e.key === 'Enter' && document.getElementById('student-file-input')?.click()}
              className={`group relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-6 text-center transition-all duration-200 cursor-pointer ${
                dragging
                  ? 'border-indigo-500 bg-indigo-50/70 scale-[1.01]'
                  : answerFiles.length
                  ? 'border-emerald-300 bg-emerald-50/30'
                  : 'border-slate-200 bg-slate-50/60 hover:border-indigo-300 hover:bg-indigo-50/30'
              }`}
            >
              <input
                id="student-file-input"
                type="file"
                accept="application/pdf,.pdf"
                multiple
                hidden
                onChange={(e) => {
                  const chosen = Array.from(e.target.files || []);
                  e.target.value = '';
                  if (chosen.length > maxParallel) {
                    onError(`Select up to ${maxParallel} student PDFs in one batch.`);
                    setAnswerFiles(chosen.slice(0, maxParallel));
                  } else {
                    setAnswerFiles(chosen);
                    onError('');
                  }
                }}
              />

              {!answerFiles.length ? (
                <>
                  <motion.div
                    animate={dragging ? { scale: 1.12, y: -4 } : { scale: 1, y: 0 }}
                    className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-indigo-600 shadow-sm border border-slate-200/80 group-hover:border-indigo-200"
                  >
                    <CloudUpload className="h-6 w-6" />
                  </motion.div>
                  <p className="mt-3 text-sm font-bold text-slate-900">
                    Drop 1 to {maxParallel} student PDFs here
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    or <span className="font-semibold text-indigo-600 underline decoration-indigo-300">browse files</span> · up to 30 MB per booklet
                  </p>
                </>
              ) : (
                <div className="w-full space-y-2 text-left" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-emerald-800">
                      {answerFiles.length} script{answerFiles.length > 1 ? 's' : ''} queued (
                      {(answerFiles.reduce((t, f) => t + f.size, 0) / (1024 * 1024)).toFixed(2)} MB)
                    </span>
                    <button
                      type="button"
                      onClick={() => setAnswerFiles([])}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" /> Clear all
                    </button>
                  </div>
                  <div className="max-h-28 space-y-1.5 overflow-y-auto pr-1">
                    {answerFiles.map((file, idx) => (
                      <div
                        key={`${file.name}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200/80 bg-white px-3 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          <span className="truncate font-semibold text-slate-800">{file.name}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setAnswerFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                          title="Remove script"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">Geometric Margin OCR</Badge>
              <Badge variant="secondary">Red-Ink Mark Filter</Badge>
              <Badge variant="secondary">Cross-Page Reconciliation</Badge>
            </div>
          </CardContent>
        </Card>

        {/* Bottom Launch Bar */}
        <div className="lg:col-span-2 flex flex-col gap-4 rounded-2xl border border-slate-900/10 bg-[#0B0D12] p-5 text-white shadow-lg sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-300 border border-indigo-400/20">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h4 className="text-sm font-bold text-white">
                Two-Phase Verified Parallel Pipeline
              </h4>
              <p className="mt-0.5 text-xs text-slate-400 max-w-2xl">
                Pages run concurrently with geometric left-margin detection and rate-adaptive Gemini
                scheduling, then reconcile across pages before rubric grading.
              </p>
            </div>
          </div>

          <Button
            type="submit"
            variant="indigo"
            size="lg"
            disabled={!selectedKb || !answerFiles.length || busy}
            className="shrink-0"
          >
            {busy ? (
              <>
                <LoaderCircle className="h-4 w-4 animate-spin" />
                <span>Processing OCR...</span>
              </>
            ) : (
              <>
                <span>
                  {answerFiles.length > 1
                    ? `Read & Match ${answerFiles.length} Scripts`
                    : 'Read & Match Questions'}
                </span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}

export function StudioReviewView({
  prepared,
  preparedBatch,
  mappings,
  setMappings,
  batchMappings,
  batchFailures,
  reviewFilter,
  setReviewFilter,
  expandedOcr,
  setExpandedOcr,
  busy,
  onSelectBatchPaper,
  onAutoAlignMatches,
  onAutoAlignAllBatch,
  onReset,
  onEvaluate,
  suggestedMappings,
}) {
  const filteredQuestions = (prepared?.student_questions || []).filter((q) => {
    const isMapped = !!mappings[q.id];
    if (reviewFilter === 'needs_review') return q.needs_review || !isMapped;
    if (reviewFilter === 'matched') return isMapped;
    return true;
  });

  const pairedCount = Object.values(mappings).filter(Boolean).length;

  return (
    <div className="space-y-5">
      {/* Header Summary Bar */}
      <Card className="bg-white/95">
        <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-600">
              <ClipboardCheck className="h-3.5 w-3.5" />
              <span>Pre-Grading Question Margin Audit</span>
            </div>
            <h2 className="mt-1 text-xl font-extrabold tracking-tight text-slate-950">
              Verify Recognized Question Numbers — {prepared.student}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Confirm outer-margin numbers paired against <strong className="text-slate-800">{prepared.knowledgeBase}</strong>{' '}
              {prepared.source_type === 'textbook' && '(Textbook-Grounded Mode)'}
              {prepared.source_type === 'hybrid' && `(Scheme + ${prepared.parts_count || 0} Textbook Parts)`}{' '}
              before running parallel rubric grading.
            </p>
          </div>

          <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5">
            <div className="text-center">
              <div className="text-xl font-extrabold text-slate-950 tabular-nums">
                {prepared.student_questions.length}
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Detected
              </div>
            </div>
            <div className="h-8 w-px bg-slate-200" />
            <div className="text-center">
              <div className="text-xl font-extrabold text-emerald-600 tabular-nums">
                {pairedCount}
              </div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Paired
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Batch Switcher */}
      {preparedBatch.length > 1 && (
        <Card>
          <CardContent className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                Batch Queue ({preparedBatch.length} scripts ready for parallel grading)
              </span>
              <Button variant="outline" size="sm" onClick={onAutoAlignAllBatch}>
                <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                <span>Auto-Pair All {preparedBatch.length} Scripts</span>
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {preparedBatch.map((paper, index) => {
                const paperMap =
                  paper.prepared_id === prepared.prepared_id
                    ? mappings
                    : batchMappings[paper.prepared_id] || suggestedMappings(paper);
                const pCount = Object.values(paperMap).filter(Boolean).length;
                const tCount = paper.student_questions?.length || 0;
                const isActive = paper.prepared_id === prepared.prepared_id;
                const allPaired = tCount > 0 && pCount === tCount;
                return (
                  <button
                    key={paper.prepared_id}
                    type="button"
                    onClick={() => onSelectBatchPaper(paper)}
                    className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                      isActive
                        ? 'border-slate-950 bg-slate-950 text-white shadow-sm'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/40'
                    }`}
                  >
                    <span className="truncate max-w-[150px]">
                      {index + 1}. {paper.student}
                    </span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-code ${
                        isActive
                          ? 'bg-white/15 text-white'
                          : allPaired
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {pCount}/{tCount}
                    </span>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {batchFailures.length > 0 && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
          <div>
            <strong>Some scripts failed preparation:</strong>{' '}
            {batchFailures.map((item) => `${item.student}: ${item.error}`).join(' · ')}
          </div>
        </div>
      )}

      {prepared.warnings?.length > 0 && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
          <div>
            <strong>Reconciliation Notes:</strong> {prepared.warnings.join(' · ')}
          </div>
        </div>
      )}

      {/* Filters & Bulk Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'all', label: `All (${prepared.student_questions.length})` },
            { id: 'needs_review', label: 'Needs Verification' },
            { id: 'matched', label: `Paired (${pairedCount})` },
          ].map((f) => (
            <Button
              key={f.id}
              variant={reviewFilter === f.id ? 'default' : 'outline'}
              size="sm"
              onClick={() => setReviewFilter(f.id)}
            >
              {f.label}
            </Button>
          ))}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onAutoAlignMatches}>
            <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
            <span>Auto-Pair Exact</span>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setMappings({})}>
            Clear Mappings
          </Button>
        </div>
      </div>

      {/* Mapping Rows */}
      <motion.div
        variants={staggerContainer}
        initial="hidden"
        animate="show"
        className="space-y-3"
      >
        {filteredQuestions.map((q) => {
          const suggestion = prepared.matches?.find((m) => m.student_id === q.id);
          const isHighConf =
            suggestion?.confidence === 'high' && suggestion?.exact_label_match && !q.needs_review;
          const isExpanded = !!expandedOcr[q.id];

          const referenceAlreadyUsed = new Set(
            Object.entries(mappings)
              .filter(([studentId, refId]) => studentId !== q.id && refId)
              .map(([, refId]) => refId)
          );

          return (
            <motion.div key={q.id} variants={staggerItem}>
              <Card className="overflow-hidden hover:border-indigo-200/80">
                <CardContent className="p-4 sm:p-5">
                  <div className="grid gap-4 lg:grid-cols-[1fr_auto_1fr] lg:items-center">
                    {/* Student Column */}
                    <div className="space-y-2.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="default" className="font-code text-xs px-2.5 py-0.5">
                          {q.label || 'Unlabeled'}
                        </Badge>
                        {isHighConf ? (
                          <Badge variant="success">
                            <Check className="h-3 w-3" /> Exact Margin Match
                          </Badge>
                        ) : (
                          <Badge variant="warning">
                            <AlertCircle className="h-3 w-3" /> Verify Label
                          </Badge>
                        )}
                        {q.pages?.length > 0 && (
                          <Badge variant="secondary" className="font-code">
                            Pg {q.pages.join(', ')}
                          </Badge>
                        )}
                        {q.subparts?.length > 0 && (
                          <Badge variant="indigo" className="font-code">
                            Parts: {q.subparts.join(', ')}
                          </Badge>
                        )}
                      </div>

                      <p className="text-xs text-slate-600 line-clamp-2">
                        {q.question_text || q.answer_text?.slice(0, 140) || 'Student answer transcribed.'}
                      </p>

                      <div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedOcr((curr) => ({ ...curr, [q.id]: !curr[q.id] }))
                          }
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>{isExpanded ? 'Hide' : 'Inspect'} Transcribed OCR Answer</span>
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>

                        <AnimatePresence>
                          {isExpanded && (
                            <motion.div
                              initial={{ height: 0, opacity: 0 }}
                              animate={{ height: 'auto', opacity: 1 }}
                              exit={{ height: 0, opacity: 0 }}
                              transition={{ duration: 0.2 }}
                              className="overflow-hidden"
                            >
                              <pre className="mt-2.5 max-h-60 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-3 font-code text-[11px] leading-relaxed text-slate-800 whitespace-pre-wrap">
                                {q.answer_text || 'No answer text extracted.'}
                              </pre>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>
                    </div>

                    {/* Arrow Connector */}
                    <div className="hidden lg:flex items-center justify-center">
                      <div className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-slate-500">
                        <ArrowRight className="h-4 w-4" />
                      </div>
                    </div>

                    {/* Scheme Selection Column */}
                    <div className="space-y-2">
                      <label
                        htmlFor={`map-${q.id}`}
                        className="text-[10px] font-bold uppercase tracking-wider text-slate-400"
                      >
                        {prepared.source_type === 'textbook'
                          ? 'Match With Textbook Section'
                          : prepared.source_type === 'hybrid'
                          ? 'Match With Scheme (+ Textbook Grounded)'
                          : 'Match With Marking Scheme'}
                      </label>
                      <div className="relative">
                        <BookOpen className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <select
                          id={`map-${q.id}`}
                          value={mappings[q.id] || ''}
                          onChange={(e) =>
                            setMappings((curr) => ({
                              ...curr,
                              [q.id]: e.target.value || null,
                            }))
                          }
                          className="h-10 w-full appearance-none rounded-xl border border-slate-200 bg-white pl-9 pr-9 text-xs font-semibold text-slate-900 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 cursor-pointer"
                        >
                          <option value="">Do not grade / Skip this question</option>
                          {prepared.reference_questions.map((ref) => (
                            <option
                              key={ref.id}
                              value={ref.id}
                              disabled={referenceAlreadyUsed.has(ref.id)}
                            >
                              {ref.label || 'Question'}
                              {ref.question_text ? ` — ${ref.question_text.slice(0, 70)}` : ''}
                              {referenceAlreadyUsed.has(ref.id) ? ' (Assigned)' : ''}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      </div>

                      {suggestion && (!mappings[q.id] || mappings[q.id] !== suggestion.reference_id) && (
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-indigo-700">
                          <Sparkles className="h-3 w-3" />
                          <span>
                            Suggested:{' '}
                            <strong>
                              {prepared.reference_questions.find(
                                (r) => r.id === suggestion.reference_id
                              )?.label || 'key'}
                            </strong>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </motion.div>
          );
        })}
      </motion.div>

      {/* Action Footer */}
      <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-900/10 bg-white/95 p-4 shadow-xl backdrop-blur-md">
        <Button variant="outline" onClick={onReset}>
          <ArrowLeft className="h-4 w-4" />
          <span>Change Paper</span>
        </Button>

        <div className="flex items-center gap-4">
          <span className="text-xs font-semibold text-slate-500">
            {pairedCount} of {prepared.student_questions.length} mapped
          </span>
          <Button
            variant="indigo"
            size="lg"
            onClick={onEvaluate}
            disabled={busy || !pairedCount}
          >
            {busy ? (
              <>
                <LoaderCircle className="h-4 w-4 animate-spin" />
                <span>Grading...</span>
              </>
            ) : (
              <>
                <span>
                  {preparedBatch.length > 1
                    ? `Grade ${preparedBatch.length} Scripts in Parallel`
                    : 'Confirm Matches & Grade Paper'}
                </span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function StudioResultView({
  result,
  setResult,
  batchResults,
  resultTab,
  setResultTab,
  copiedReport,
  onCopyReport,
  onDownloadPdf,
  onReset,
}) {
  const questions = result.summary?.questions || [];
  const counted = questions.filter((q) => q.counted);
  const topQ = [...questions].sort((a, b) => b.awarded - a.awarded)[0];
  const avgCounted = counted.length
    ? (counted.reduce((s, q) => s + q.awarded, 0) / counted.length).toFixed(1)
    : '0';

  return (
    <div className="space-y-6">
      {/* Batch Results Grid */}
      {batchResults.length > 1 && (
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Parallel Batch Scoreboard</CardTitle>
                <CardDescription className="mt-1">
                  {batchResults.length} scripts completed concurrently — select any student to inspect.
                </CardDescription>
              </div>
              <Badge variant="success">{batchResults.length} Complete</Badge>
            </div>
          </CardHeader>
          <CardContent className="grid gap-2 sm:grid-cols-2">
            {batchResults.map((item) => {
              const isSelected = item.id === result.id;
              return (
                <div
                  key={item.id}
                  onClick={() => setResult(item)}
                  className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs transition-all cursor-pointer ${
                    isSelected
                      ? 'border-indigo-500 bg-indigo-50/70 shadow-xs'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-bold text-slate-950">{item.student}</div>
                    <div className="font-code text-[11px] text-slate-500">
                      {item.summary?.total ?? 0}/50 · {item.summary?.percentage ?? 0}%
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        setResult(item);
                      }}
                      title="Inspect breakdown"
                    >
                      <Eye className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDownloadPdf(item.id, item.student);
                      }}
                      title="Download PDF"
                    >
                      <ArrowDownToLine className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Obsidian Score Hero Card */}
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="relative overflow-hidden rounded-3xl border border-slate-900/10 bg-[#0B0D12] p-6 sm:p-8 text-white shadow-2xl"
      >
        <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full bg-indigo-600/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/4 h-72 w-72 rounded-full bg-emerald-500/15 blur-3xl" />

        <div className="relative z-10 flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-3">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-[11px] font-semibold text-emerald-300 border border-emerald-400/20">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Grading Verified &amp; Persisted
            </span>
            <h2 className="text-3xl font-extrabold tracking-tight text-white">
              {result.student}
            </h2>
            <p className="text-xs text-slate-400">
              Evaluated against <strong className="text-slate-200">{result.knowledgeBase}</strong> · Best 5 of{' '}
              {questions.length} counted
            </p>
            <div className="flex flex-wrap gap-2 pt-2 no-print">
              <Button variant="emerald" size="sm" onClick={() => onDownloadPdf(result.id, result.student)}>
                <ArrowDownToLine className="h-3.5 w-3.5" />
                <span>Download Official PDF</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-white/15 bg-white/5 text-white hover:bg-white/10"
                onClick={() => window.print()}
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Print</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-white/15 bg-white/5 text-white hover:bg-white/10"
                onClick={onCopyReport}
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                <span>{copiedReport ? 'Copied!' : 'Copy Summary'}</span>
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-white/15 bg-white/5 text-white hover:bg-white/10"
                onClick={onReset}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Grade Next</span>
              </Button>
            </div>
          </div>

          <div className="flex items-center gap-6 self-start lg:self-center">
            <div className="text-right">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Final Score
              </div>
              <div className="mt-1 text-4xl font-extrabold tracking-tight text-white tabular-nums">
                <AnimatedNumber value={result.summary?.total ?? 0} decimals={1} />
                <span className="text-lg font-medium text-slate-400"> / 50</span>
              </div>
              <div className="mt-1 text-xs text-emerald-300 font-medium">
                {counted.length} best answers counted
              </div>
            </div>
            <AccuracyRing
              percentage={result.summary?.percentage ?? 0}
              size={128}
              strokeWidth={9}
              label="Overall"
            />
          </div>
        </div>
      </motion.div>

      {/* Metrics Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Total Score</span>
              <Award className="h-4 w-4 text-indigo-600" />
            </div>
            <div className="mt-1.5 text-2xl font-extrabold text-slate-950 tabular-nums">
              {result.summary?.total ?? 0} / 50
            </div>
            <div className="text-[11px] text-slate-500">{result.summary?.percentage ?? 0}% final score</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Top Question</span>
              <Star className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-1.5 text-2xl font-extrabold text-emerald-600 tabular-nums">
              {topQ ? `${topQ.label}: ${topQ.awarded}/${topQ.maximum}` : 'N/A'}
            </div>
            <div className="text-[11px] text-slate-500">Highest scoring response</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Evaluated</span>
              <ClipboardCheck className="h-4 w-4 text-violet-600" />
            </div>
            <div className="mt-1.5 text-2xl font-extrabold text-slate-950 tabular-nums">
              {questions.length}
            </div>
            <div className="text-[11px] text-slate-500">Top 5 kept, extra dropped</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Best-5 Mean</span>
              <BarChart3 className="h-4 w-4 text-amber-500" />
            </div>
            <div className="mt-1.5 text-2xl font-extrabold text-slate-950 tabular-nums">
              {avgCounted} / 10
            </div>
            <div className="text-[11px] text-slate-500">Average per counted question</div>
          </CardContent>
        </Card>
      </div>

      {/* Breakdown / Raw Report Tabs */}
      <Tabs value={resultTab} onValueChange={setResultTab}>
        <TabsList>
          <TabsTrigger value="breakdown">
            <Layers className="h-3.5 w-3.5" />
            <span>Question &amp; Criteria Breakdown</span>
          </TabsTrigger>
          <TabsTrigger value="report">
            <FileText className="h-3.5 w-3.5" />
            <span>Full Examiner Report</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="breakdown" className="space-y-4">
          {questions.map((q, idx) => (
            <Card
              key={`${q.label}-${idx}`}
              className={q.counted ? 'border-l-4 border-l-emerald-500' : 'opacity-85 border-l-4 border-l-slate-300'}
            >
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Badge variant="default" className="font-code text-xs">
                      {q.label}
                    </Badge>
                    {q.counted ? (
                      <Badge variant="success">
                        <Star className="h-3 w-3" /> Counted in Best Five
                      </Badge>
                    ) : (
                      <Badge variant="secondary">Dropped (Optional / Lower)</Badge>
                    )}
                  </div>
                  <div className="font-code text-sm font-extrabold text-slate-950 tabular-nums">
                    {q.awarded}{' '}
                    <span className="text-xs font-medium text-slate-400">/ {q.maximum}</span>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-3">
                {q.criteria?.length > 0 && (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {q.criteria.map((c, cIdx) => {
                      const ratio = c.maximum ? Math.round((100 * c.awarded) / c.maximum) : 0;
                      return (
                        <div
                          key={cIdx}
                          className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-bold text-slate-900">{c.criterion}</span>
                            <Badge variant={ratio >= 75 ? 'success' : ratio > 0 ? 'indigo' : 'secondary'} className="font-code">
                              {c.awarded}/{c.maximum}
                            </Badge>
                          </div>
                          {c.evidence && (
                            <p className="text-[11px] leading-relaxed text-slate-600">{c.evidence}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {q.reason && (
                  <div className="rounded-xl border border-slate-200/70 bg-white p-3 text-xs leading-relaxed text-slate-700 whitespace-pre-line">
                    {q.reason}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </TabsContent>

        <TabsContent value="report">
          <Card>
            <CardContent className="p-5 relative">
              <Button
                variant="outline"
                size="sm"
                onClick={onCopyReport}
                className="absolute right-6 top-6"
              >
                <ClipboardCheck className="h-3.5 w-3.5" />
                <span>{copiedReport ? 'Copied!' : 'Copy Report'}</span>
              </Button>
              <pre className="overflow-x-auto font-code text-xs leading-relaxed text-slate-800 whitespace-pre-wrap">
                {result.report || 'No raw report available.'}
              </pre>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
