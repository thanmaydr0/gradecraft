import React, { useEffect, useState } from 'react';
import { animate, motion, useMotionValue } from 'framer-motion';

export function AnimatedNumber({ value, decimals = 0, suffix = '', className = '' }) {
  const numeric = Number.isFinite(Number(value)) ? Number(value) : 0;
  const mv = useMotionValue(0);
  const [display, setDisplay] = useState(() => numeric.toFixed(decimals));

  useEffect(() => {
    const controls = animate(mv, numeric, {
      duration: 0.75,
      ease: [0.22, 1, 0.36, 1],
      onUpdate(latest) {
        setDisplay(latest.toFixed(decimals));
      },
    });
    return () => controls.stop();
  }, [numeric, decimals]);

  return (
    <span className={`tabular-nums ${className}`}>
      {display}
      {suffix}
    </span>
  );
}

export function AccuracyRing({ percentage, size = 148, strokeWidth = 10, label = 'Accuracy' }) {
  const hasVal = percentage !== null && percentage !== undefined && Number.isFinite(Number(percentage));
  const pct = hasVal ? Math.max(0, Math.min(100, Number(percentage))) : 0;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (pct / 100) * circumference;

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90 drop-shadow-[0_0_20px_rgba(52,211,153,0.22)]">
        <defs>
          <linearGradient id="gc-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#818cf8" />
            <stop offset="55%" stopColor="#34d399" />
            <stop offset="100%" stopColor="#2dd4bf" />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="transparent"
          stroke="rgba(255,255,255,0.10)"
          strokeWidth={strokeWidth}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="transparent"
          stroke="url(#gc-ring-grad)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: hasVal ? offset : circumference }}
          transition={{ duration: 1.0, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <div className="text-3xl font-extrabold tracking-tight text-white tabular-nums">
          {hasVal ? (
            <>
              <AnimatedNumber value={pct} decimals={1} />
              <span className="text-base font-semibold text-emerald-300/90">%</span>
            </>
          ) : (
            <span className="text-xl text-slate-400">—</span>
          )}
        </div>
        <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400">
          {label}
        </span>
      </div>
    </div>
  );
}

export const staggerContainer = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.055,
    },
  },
};

export const staggerItem = {
  hidden: { opacity: 0, y: 12 },
  show: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.34, ease: [0.22, 1, 0.36, 1] },
  },
};

export function PageViewMotion({ children, viewKey }) {
  return (
    <motion.div
      key={viewKey}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="space-y-6"
    >
      {children}
    </motion.div>
  );
}
