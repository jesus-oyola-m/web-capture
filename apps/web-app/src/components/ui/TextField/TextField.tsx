import { type BaseComponentProps } from '@/models'
import clsx from 'clsx'
import { TextFieldError, TextFieldLabel, TextFieldLoader } from './components'

interface TextFieldProps extends BaseComponentProps {
  direction?: 'column' | 'row'
}

export const TextField = ({ children, className, direction = 'column' }: TextFieldProps) => {
  return (
        <label className={
          clsx(
            'flex w-full min-w-0',
            { 'flex-col items-stretch gap-1.5': direction === 'column' },
            { 'items-center gap-2': direction === 'row' },
            className
          )
        }>
            {children}
        </label>
  )
}

TextField.Label = TextFieldLabel
TextField.Error = TextFieldError
TextField.Loader = TextFieldLoader
