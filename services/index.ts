import { reactive } from 'vue';
import { TdeiAuthStore, TdeiClient, TdeiUserClient } from '~/services/tdei';
import {
  AugmentedDiffCache,
  AugmentedDiffDb,
  OsmChangeCache,
  OsmChangeDb,
  ChangesetManager,
} from '~/services/changesets';
import { NominatimClient } from '~/services/nominatim';
import { OsmApiClient } from '~/services/osm';
import { WorkspaceMergerFactory } from '~/services/merge';
import { PathwaysEditorManager } from '~/services/pathways';
import { ProjectWizardClient } from '~/services/project-wizard';
import { ReviewManager } from '~/services/review';
import { RapidManager } from '~/services/rapid';
import { Rapid3Manager } from '~/services/rapid3';
import { WorkspaceProjectsClient } from '~/services/projects';
import { WorkspacesClient } from '~/services/workspaces';

const tdeiApiUrl = import.meta.env.VITE_TDEI_API_URL;
const tdeiUserApiUrl = import.meta.env.VITE_TDEI_USER_API_URL;
const apiUrl = import.meta.env.VITE_API_URL;
const osmWebUrl = import.meta.env.VITE_OSM_URL;
const osmApiUrl = osmWebUrl + 'api/0.6/';
const rapidUrl = import.meta.env.VITE_RAPID_URL;
const rapid3Url = import.meta.env.VITE_RAPID3_URL;
const pathwaysUrl = import.meta.env.VITE_PATHWAYS_EDITOR_URL;
const nominatimUrl = import.meta.env.VITE_NOMINATIM_URL || 'https://nominatim.openstreetmap.org/';

export const tdeiAuth = reactive(new TdeiAuthStore());
export const tdeiClient = new TdeiClient(tdeiApiUrl, tdeiAuth);
export const tdeiUserClient = new TdeiUserClient(tdeiUserApiUrl, tdeiClient);
tdeiClient.restartAutoAuthRefresh();

export const osmClient = new OsmApiClient(osmApiUrl, tdeiClient);
export const workspacesClient = new WorkspacesClient(apiUrl, tdeiClient, osmClient);
export const workspaceProjectsClient = new WorkspaceProjectsClient(
  apiUrl,
  tdeiClient,
);
export const projectWizardClient = new ProjectWizardClient(apiUrl, tdeiClient);
export const nominatimClient = new NominatimClient(nominatimUrl);

const oscCacheTtl = 1000 * 60 * 60 * 24 * 45; // 45 days
const adiffCacheTtl = oscCacheTtl;
const oscKeypath = ['workspaceId', 'changesetId'];
const adiffKeypath = oscKeypath;

const oscCacheDb = new OsmChangeDb('osc-cache', oscCacheTtl, oscKeypath);
const adiffCacheDb = new AugmentedDiffDb('adiff-cache', adiffCacheTtl, adiffKeypath);

export const changesetManager = new ChangesetManager(
  osmClient,
  workspacesClient,
  new OsmChangeCache(oscCacheDb),
  new AugmentedDiffCache(adiffCacheDb));
export const reviewManager = new ReviewManager(
  changesetManager,
  osmClient,
  tdeiClient,
  workspacesClient,
);

export const workspaceMergerFactory = new WorkspaceMergerFactory(
  workspacesClient,
  osmClient,
);

// After an API auth error in Rapid: refresh the TDEI session, or ask the user to sign in again.
const refreshTdeiAuth = () => tdeiClient.recoverSession();
export const rapidManager = new RapidManager(rapidUrl, osmWebUrl, tdeiAuth, refreshTdeiAuth);
// Pathways levels' reference drawings: blob storage links, or TDEI API paths fetched with the user's TDEI sign-in.
const fetchReference = (url: string) => tdeiClient.getLevelReference(url);
export const rapid3Manager = rapid3Url
  ? new Rapid3Manager(rapid3Url, osmWebUrl, tdeiAuth, refreshTdeiAuth, fetchReference)
  : null;
export const pathwaysManager = new PathwaysEditorManager(pathwaysUrl, osmWebUrl, tdeiAuth);
