import type { WorkspaceImportStatus, WorkspaceJob } from '~/types/workspaces';

export function findFailedImportJob(jobs: WorkspaceJob[]): WorkspaceJob | undefined {
  const latestImportJob = jobs.find(job => job.job_type.startsWith('workspace-import'));

  return latestImportJob
    && (latestImportJob.status === 'failed' || latestImportJob.response?.success === false)
    ? latestImportJob
    : undefined;
}

// True while an import hasn't finished yet: waiting in the queue, or running.
// The data isn't all there yet, so the map, editors and merge wait for both.
export function isImportPending(status: WorkspaceImportStatus | null | undefined): boolean {
  return status === 'queued' || status === 'in-progress';
}
