import type { WorkspaceImportStatus, WorkspaceJob } from '~/types/workspaces';

export function findFailedImportJob(jobs: WorkspaceJob[]): WorkspaceJob | undefined {
  const latestImportJob = jobs.find(job => job.job_type.startsWith('workspace-import'));

  return latestImportJob
    && (latestImportJob.status === 'failed' || latestImportJob.response?.success === false)
    ? latestImportJob
    : undefined;
}

export function isImportPending(status: WorkspaceImportStatus | null | undefined): boolean {
  return status === 'queued' || status === 'in-progress';
}
