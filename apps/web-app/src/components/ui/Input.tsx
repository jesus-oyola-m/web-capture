import { forwardRef, type DetailedHTMLProps, type InputHTMLAttributes } from 'react'

export interface InputProps extends DetailedHTMLProps<InputHTMLAttributes<HTMLInputElement>, HTMLInputElement> {
  size2?: 'sm' | 'base' | 'resizable' | 'lg'
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, readOnly = false, size2, ...props }, ref) => {
    return (
      <input
        autoComplete='off'
        className={
          [
            'w-full min-w-0 rounded-md border border-neutral-800 bg-neutral-900 [transition-duration:0.1s] relative px-3 py-1.5 text-xs text-white placeholder:text-neutral-500 outline-none',
            readOnly ? '' : 'focus:bg-neutral-800 focus:border-neutral-600 hover:bg-neutral-800/80 hover:border-neutral-700 hover:drop-shadow-sm',
            className,
            size2 === 'sm' ? 'h-[1.75rem]' : '',
            size2 === 'base' ? 'h-[2.25rem]' : '',
            size2 === 'lg' ? 'h-[2.5rem]' : ''
          ].join(' ')
        }
        {...{ ...props, readOnly, ref }}
      />
    )
  }
)
