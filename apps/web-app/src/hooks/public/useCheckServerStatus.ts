import { backRoutes } from '@/routing'
import { checkServerStatusService } from '@/services/others'
import { toast } from '@/utils/others'
import { useEffect } from 'react'

export const useCheckServerStatus = () => {
  useEffect(() => {
    // Only check backend status when an explicit backend host is configured
    if (backRoutes.home == null || backRoutes.home === '' || backRoutes.home === 'undefined') {
      return
    }

    toast.async(
      'The server is online',
      'Checking backend server...',
      'Backend server is offline. Recording, MP4/MP3 export, and Live WebRTC sharing still work 100% locally in your browser.',
      checkServerStatusService
    )
  }, [])
}
