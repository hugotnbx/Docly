import type { JobError, JobRequest, JobResult, PageText, PdfInfo } from './contracts';

export type EngineRequest =
  | { id: string; type: 'run'; request: JobRequest }
  | { id: string; type: 'cancel' }
  | { id: string; type: 'warm' }
  | { id: string; type: 'open'; path: string; password?: string }
  | { id: string; type: 'page'; docId: string; index: number; width: number }
  | { id: string; type: 'text'; docId: string; index: number }
  | { id: string; type: 'image'; path: string; width: number };
export type EngineReply =
  | { id: string; type: 'progress'; fraction: number; message: string }
  | { id: string; type: 'ok'; value: JobResult | PdfInfo | PageText | Uint8Array | true }
  | { id: string; type: 'error'; error: JobError; detail: string };
