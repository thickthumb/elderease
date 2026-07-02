/**
 * BullMQ queue names.
 * Import this file wherever a queue is registered (Module) or processed (Processor).
 */
export const QUEUE_MEDICATION_WINDOW = 'medication-window';
export const QUEUE_SIMULATED_CALL = 'simulated-call';
export const QUEUE_RECORDING_PURGE = 'recording-purge';

/**
 * Job names within each queue.
 */
export const JOB_MED_WINDOW_OPEN = 'window-open';
export const JOB_MED_MISSED_CHECK = 'missed-check';
export const JOB_SIM_CALL_DISPATCH = 'dispatch';
export const JOB_RECORDING_PURGE = 'purge';