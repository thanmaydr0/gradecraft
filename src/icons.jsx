import React from 'react';

const paths = {
  ArrowDownToLine: 'M12 3v12m-5-5 5 5 5-5M5 19h14',
  ArrowRight: 'M5 12h14m-7-7 7 7-7 7',
  ArrowLeft: 'm12 19-7-7 7-7m7 7H5',
  BookOpen: 'M12 7v14m0-14C8 3 3 5 3 5v13s5-2 9 2m0-13c4-4 9-2 9-2v13s-5-2-9 2',
  Check: 'm5 12 4 4L19 6',
  CheckCircle2: 'M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z m-3-10 2 2 4-4',
  ChevronDown: 'm6 9 6 6 6-6',
  ChevronUp: 'm18 15-6-6-6 6',
  ChevronRight: 'm9 18 6-6-6-6',
  ClipboardCheck: 'M9 4h6m-6 0a2 2 0 0 0-2 2v1H5v14h14V7h-2V6a2 2 0 0 0-2-2m-8 9 3 3 6-6',
  CloudUpload: 'M20 16.2A4.5 4.5 0 0 0 18 7.8 6 6 0 0 0 6.3 9.5 4 4 0 0 0 6 17.5h3m3-7v10m-4-4 4-4 4 4',
  FilePlus2: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6m-8 4v8m-4-4h8',
  FileText: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8m-8 4h8',
  GraduationCap: 'm2 10 10-5 10 5-10 5-10-5Zm4 3v5c4 3 8 3 12 0v-5m4-3v7',
  LoaderCircle: 'M21 12a9 9 0 1 1-6.2-8.6',
  Plus: 'M12 5v14m-7-7h14',
  RotateCcw: 'M3 12a9 9 0 1 0 2.6-6.4L3 8m0-5v5h5',
  ShieldCheck: 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Zm-4-11 3 3 5-5',
  Sparkles: 'm12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3Zm7 11 1.2 2.8L23 18l-2.8 1.2L19 22l-1.2-2.8L15 18l2.8-1.2L19 14ZM5 2l1 2.5L8.5 5.5 6 6.5 5 9 4 6.5l-2.5-1L4 4.5 5 2Z',
  X: 'M18 6 6 18M6 6l12 12',
  Search: 'm21 21-4.35-4.35M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z',
  History: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8m0-5v5h5m4-1v5l4 2',
  BarChart3: 'M3 3v18h18M18 17V9m-5 8V5m-5 12v-4',
  Award: 'm15.477 12.89 1.515 8.526a.5.5 0 0 1-.747.513L12 19.664l-4.245 2.265a.5.5 0 0 1-.747-.513l1.515-8.526A7.5 7.5 0 1 1 15.477 12.89z',
  Star: 'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z',
  AlertCircle: 'M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20zM12 8v4m0 4h.01',
  Copy: 'rect width="14" height="14" x="8" y="8" rx="2" ry="2"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2',
  Printer: 'M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2m-12 0v4h12v-4',
  ExternalLink: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6m4-3h6v6m-11 5L21 3',
  SlidersHorizontal: 'M21 4h-7m-4 0H3m4-2v4m14 6H11m-4 0H3m10-2v4m8 6h-3m-4 0H3m8-2v4',
  Eye: 'M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  Filter: 'polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"',
  CheckCheck: 'm18 6-7.5 7.5-2.5-2.5M22 10l-7.5 7.5-1.5-1.5M6 12l2 2',
  Layers: 'polygon points="12 2 2 7 12 12 22 7 12 2"m-10 10 10 5 10-5m-20 5 10 5 10-5'
};

const makeIcon = (d) => function Icon({ size = 20, strokeWidth = 1.8, className = '', ...props }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...props}
    >
      <path d={d} />
    </svg>
  );
};

export const ArrowDownToLine = makeIcon(paths.ArrowDownToLine);
export const ArrowRight = makeIcon(paths.ArrowRight);
export const ArrowLeft = makeIcon(paths.ArrowLeft);
export const BookOpen = makeIcon(paths.BookOpen);
export const Check = makeIcon(paths.Check);
export const CheckCircle2 = makeIcon(paths.CheckCircle2);
export const ChevronDown = makeIcon(paths.ChevronDown);
export const ChevronUp = makeIcon(paths.ChevronUp);
export const ChevronRight = makeIcon(paths.ChevronRight);
export const ClipboardCheck = makeIcon(paths.ClipboardCheck);
export const CloudUpload = makeIcon(paths.CloudUpload);
export const FilePlus2 = makeIcon(paths.FilePlus2);
export const FileText = makeIcon(paths.FileText);
export const GraduationCap = makeIcon(paths.GraduationCap);
export const LoaderCircle = makeIcon(paths.LoaderCircle);
export const Plus = makeIcon(paths.Plus);
export const RotateCcw = makeIcon(paths.RotateCcw);
export const ShieldCheck = makeIcon(paths.ShieldCheck);
export const Sparkles = makeIcon(paths.Sparkles);
export const X = makeIcon(paths.X);
export const Search = makeIcon(paths.Search);
export const History = makeIcon(paths.History);
export const BarChart3 = makeIcon(paths.BarChart3);
export const Award = makeIcon(paths.Award);
export const Star = makeIcon(paths.Star);
export const AlertCircle = makeIcon(paths.AlertCircle);
export const Printer = makeIcon(paths.Printer);
export const ExternalLink = makeIcon(paths.ExternalLink);
export const SlidersHorizontal = makeIcon(paths.SlidersHorizontal);
export const Eye = makeIcon(paths.Eye);
export const Layers = makeIcon(paths.Layers);
