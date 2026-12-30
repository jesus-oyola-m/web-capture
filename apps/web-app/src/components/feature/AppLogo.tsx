import { IconGithub } from '@/assets/Icons'
import { appConfig } from '@/config'
import { type BaseComponentType } from '@/models'
import clsx from 'clsx'

export const AppLogo: BaseComponentType = ({ className }) => {
  return (
    <div
      className={
        clsx(
          'fixed top-4 left-4 z-[5] flex items-center gap-2.5 rounded-xl border border-neutral-800 bg-neutral-900/85 px-3 py-1.5 backdrop-blur-sm drop-shadow-md select-none',
          className
        )
      }
    >
      <span className='size-2 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)]' aria-hidden='true' />
      <span className='font-bold text-sm tracking-tight text-white'>
        WebCapture
      </span>
      <a
        href={appConfig.links.github}
        target='_blank'
        rel='noopener noreferrer'
        className='text-neutral-400 hover:text-white transition-colors ml-0.5'
        aria-label='Link to github repository'
      >
        <IconGithub className='text-base' aria-hidden='true' />
      </a>
    </div>
  )
}
