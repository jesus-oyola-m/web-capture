import { Anchor, DropdownMenu } from '@/components/ui'
import { useGlobalAuth } from '@/hooks'
import { CWindowType } from '@/models'
import { frontRoutes } from '@/routing'
import { useWindowSystemStore } from '@/services/store/zustand'

export const AddWindowsDropdownMenu = () => {
  const [addWindow] = useWindowSystemStore((state) => [state.addWindow])
  const { user, signOut } = useGlobalAuth()

  const handleOnClickToAddScreenRecordingWindow = () => {
    addWindow({ id: crypto.randomUUID(), name: 'Screen recording', type: CWindowType.record, recordingCoreType: 'screen' })
  }

  const handleOnClickToAddWebcamRecordingWindow = () => {
    addWindow({ id: crypto.randomUUID(), name: 'Webcam recording', type: CWindowType.record, recordingCoreType: 'web-cam' })
  }

  const handleOnClickToAddLiveCinemaWindow = () => {
    addWindow({ id: crypto.randomUUID(), name: 'Pantalla en Vivo (WebRTC)', type: CWindowType.liveStream })
  }

  const handleOnClickToSignOut = () => {
    signOut()
  }

  return (
        <div
            className='fixed flex flex-row-reverse items-center top-4 right-4 max-w-[calc(100vw-2rem)] border rounded-xl bg-neutral-800/95 border-neutral-700 overflow-hidden drop-shadow-md z-40 whitespace-nowrap'
        >
            {
                user.roles[0] === 'default'
                  ? <div className='flex items-center gap-1.5 border-l border-neutral-700 text-xs px-3 py-2'>
                        <Anchor href={frontRoutes.signUp}>Sign up</Anchor>
                        <span className='text-neutral-400'>or</span>
                        <Anchor href={frontRoutes.signIn}>Sign in</Anchor>
                    </div>
                  : <DropdownMenu
                        triggerClassName='hover:!bg-neutral-700 overflow-hidden !px-3 !py-2 rounded-none flex gap-1.5 items-center text-xs border-l border-r-0 border-y-0 !border-neutral-700 relative transition-colors'
                        triggerContent={
                            <>
                                <span className='font-semibold'>{user.username}</span>
                                <img className='rounded-full w-6 aspect-square' src={`https://avatar.vercel.sh/${encodeURIComponent(user.username)}`} alt='' />
                            </>
                        }
                    >
                        <DropdownMenu.Content contentStyles='main-menu'>
                            <DropdownMenu.Item onClick={handleOnClickToSignOut}>
                                Sign out
                            </DropdownMenu.Item>
                        </DropdownMenu.Content>
                    </DropdownMenu>
            }
            <DropdownMenu
                id='addWindows'
                triggerClassName='border-none border-neutral-700 hover:!bg-neutral-700 overflow-hidden !px-3 !py-2 rounded-none'
                triggerContent={
                    <span className='text-xs font-medium'>Windows</span>
                }
            >
                <DropdownMenu.Content contentStyles='main-menu'>
                    <DropdownMenu.Item
                        onClick={handleOnClickToAddScreenRecordingWindow}
                    >
                        Screen | Tab | Window (MP4)
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                        onClick={handleOnClickToAddLiveCinemaWindow}
                    >
                        Live Screen Share (WebRTC)
                    </DropdownMenu.Item>
                    <DropdownMenu.Item
                        onClick={handleOnClickToAddWebcamRecordingWindow}
                    >
                        Web cam
                    </DropdownMenu.Item>
                </DropdownMenu.Content>
            </DropdownMenu>
        </div>
  )
}
