// Test outline → generated in test/unit/services/tdei-import.test.ts
// @test unit: when the workspace can't be created, context.error reads "Unexpected error: <reason>": the server's reason, read as services/http.ts reads it (a JSON detail or message, or a plain-text body, at most 300 characters), else the error's own message, "Workspaces request failed: <status text> (<url>)", when the body gives none, such as a proxy's HTML error page; an error without a response, such as a failed fetch, gives its text ("TypeError: Failed to fetch")

import { resolveHttpErrorMessage } from '~/services/http';
import type { WorkspacesClient } from '~/services/workspaces';
import { WorkspacesClientError } from '~/services/workspaces';

import type { WorkspaceCreation } from '~/types/workspaces';

export class TdeiImporterContext {
  active: boolean = false;
  error?: string;

  reset() {
    this.active = false;
    this.error = undefined;
  }
}

export class TdeiImporter {
  readonly _workspacesClient: WorkspacesClient;
  readonly _context: TdeiImporterContext;

  constructor(
    workspacesClient: WorkspacesClient,
    context: TdeiImporterContext
  ) {
    this._workspacesClient = workspacesClient;
    this._context = context ?? new TdeiImporterContext();
  }

  get context(): TdeiImporterContext {
    return this._context;
  }

  async import(workspace: WorkspaceCreation): Promise<number | undefined> {
    this._context.reset();
    this._context.active = true;

    try {
      return await this._run(workspace);
    } catch (e: any) {
      await this._handleError(e);
    } finally {
      this._context.active = false;
    }
  }

  async _run(workspace: WorkspaceCreation): Promise<number> {
    const workspaceId = await this._workspacesClient.createWorkspace(workspace);
    return workspaceId;
  }

  async _handleError(e: any) {
    // The server's reason if it gives one in JSON or plain text, else the error's
    // own status line, so a proxy's HTML error page doesn't show as markup.
    const reason = e instanceof WorkspacesClientError
      ? await resolveHttpErrorMessage(e, e.message)
      : e.toString();

    this._context.error = `Unexpected error: ${reason}`;
  }
}
