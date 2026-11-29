import React from 'react';
import { cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98] cursor-pointer select-none',
  {
    variants: {
      variant: {
        default:
          'bg-slate-950 text-white shadow-[0_2px_10px_rgba(11,13,18,0.18)] hover:bg-slate-800 hover:shadow-[0_6px_18px_rgba(11,13,18,0.22)]',
        indigo:
          'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-[0_4px_16px_rgba(79,70,229,0.28)] hover:from-indigo-500 hover:to-violet-500 hover:shadow-[0_6px_22px_rgba(79,70,229,0.36)]',
        emerald:
          'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-[0_4px_16px_rgba(5,150,105,0.26)] hover:from-emerald-500 hover:to-teal-500',
        secondary:
          'bg-slate-100 text-slate-900 hover:bg-slate-200/80 border border-slate-200/80',
        outline:
          'border border-slate-200 bg-white/90 text-slate-800 shadow-xs hover:bg-slate-50 hover:border-slate-300',
        ghost:
          'text-slate-600 hover:bg-slate-100 hover:text-slate-950',
        destructive:
          'bg-rose-600 text-white hover:bg-rose-500 shadow-xs',
      },
      size: {
        default: 'h-10 px-4 py-2',
        sm: 'h-8 rounded-lg px-3 text-xs',
        lg: 'h-12 rounded-xl px-6 text-[15px]',
        icon: 'h-9 w-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

export const Button = React.forwardRef(function Button(
  { className, variant, size, type = 'button', ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
});

export { buttonVariants };
