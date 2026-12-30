import { type RecordingMetadata, type RecordingType } from '@/utils/others'
import { type UUID } from 'crypto'

export const CWindowType = {
  record: 'Record',
  watchRecord: 'Watch Record',
  downloadRecord: 'Download Record',
  liveStream: 'Live Stream'
} as const

export type TWindowType = typeof CWindowType[keyof typeof CWindowType]

export interface WindowData {
  id: UUID
  name: string
  type: TWindowType
  recordingCoreType?: RecordingType
  zIndex?: number
  oneOnly?: true
}

export interface WatchRecordingWindowData extends WindowData {
  videoAndAudioBlob: Blob | null
  recordingMeta?: RecordingMetadata
  type: 'Watch Record'
}

export interface RecordWindowData extends WindowData {
  type: 'Record'
}

export interface DownloadRecordingWindowData extends WindowData {
  videoAndAudioBlob: Blob | null
  recordingMeta?: RecordingMetadata
  type: 'Download Record'
}

export interface LiveStreamWindowData extends WindowData {
  type: 'Live Stream'
}

export type WindowTypes =
  | RecordWindowData
  | WatchRecordingWindowData
  | DownloadRecordingWindowData
  | LiveStreamWindowData

export type WindowDataArray = WindowData[]
