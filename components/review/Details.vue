<!--
  Test outline → generated in test/unit/components/ReviewDetails.test.ts
  @test unit: a changeset shows Comment, Editor, Source, Imagery and Hashtags from its tags, plus Created By, User ID, Created At and Closed At
  @test unit: a changeset's Review Status is "Reviewed by <reviewed_by>" if that tag is set, else "Needs Review" if review_requested=yes, else "N/A"
  @test unit: an open changeset (no closed_at, which the client parses to an Invalid Date) still shows its details, with "N/A" for Closed At
  @test unit: feedback shows its TDEI dataset and project group names, contact e-mail, due/created/updated dates, status, resolution status, resolution and resolved by
  @test unit: a feedback with no due date (null, which the client parses to the epoch) shows "N/A" for Due Date
  @test unit: a note shows Created By (the first comment's user, or "Anonymous"), Created At and Status
  @test unit: a fixme shows Element as "<type> <id>" (e.g. "node 5"), Tag (the key as written), Version, Changeset and Last Edited
  @test unit: any field with no value (missing, null or empty, e.g. an unresolved feedback's resolution) shows "N/A" rather than an empty cell
-->
<template>
  <section class="review-details">
    <header>
      <h4 class="h5">
        Details
      </h4>
    </header>

    <table class="table table-sm table-striped">
      <tbody>
        <tr
          v-for="(value, key) in metadata"
          :key="key"
        >
          <th>{{ key }}</th>
          <td>{{ display(value) }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>

<script setup lang="ts">
import type { ReviewListItem } from '~/services/review';
import { formatShort } from '~/util/time';

import type { OsmChangeset, OsmFixme, OsmNote } from '~/types/osm';
import type { TdeiFeedback } from '~/types/tdei';

interface Props {
  item: ReviewListItem;
}

const props = defineProps<Props>();

/** A field's value as shown: "N/A" rather than an empty cell when it has none. */
function display(value: unknown) {
  return value === undefined || value === null || value === '' ? 'N/A' : value;
}

/**
 * A date as shown, or none for a date that's missing: the API clients parse
 * that into an Invalid Date (from undefined, e.g. an open changeset's
 * closed_at) or the epoch (from null, e.g. a feedback with no due date).
 */
function formatDate(date: Date | null | undefined): string | undefined {
  if (!date || Number.isNaN(date.getTime()) || date.getTime() === 0) {
    return undefined;
  }

  return formatShort(date);
}

const getChangesetMetadata = (changeset: OsmChangeset) => ({
  'Comment': changeset.tags?.comment,
  'Editor': changeset.tags?.created_by,
  'Source': changeset.tags?.source,
  'Imagery': changeset.tags?.imagery_used,
  'Hashtags': changeset.tags?.hashtags,
  'Review Status': changeset.tags?.reviewed_by
    ? `Reviewed by ${changeset.tags.reviewed_by}`
    : changeset.tags?.review_requested === 'yes'
      ? 'Needs Review'
      : undefined,
  'Created By': changeset.user,
  'User ID': changeset.uid,
  'Created At': formatDate(changeset.created_at),
  'Closed At': formatDate(changeset.closed_at)
});
const getFeedbackMetadata = (feedback: TdeiFeedback) => ({
  'TDEI Dataset': feedback.dataset?.name,
  'TDEI Project Group': feedback.project_group?.name,
  'Contact E-mail Address': feedback.customer_email,
  'Due Date': formatDate(feedback.due_date),
  'Created At': formatDate(feedback.created_at),
  'Updated At': formatDate(feedback.updated_at),
  'Status': feedback.status,
  'Resolution Status': feedback.resolution_status,
  'Resolution': feedback.resolution_description,
  'Resolved By': feedback.resolved_by,
});
const getNoteMetadata = (note: OsmNote) => ({
  'Created By': note.comments[0]?.user ?? 'Anonymous',
  'Created At': formatDate(note.created_at),
  'Status': note.status,
});
const getFixmeMetadata = (fixme: OsmFixme) => ({
  'Element': `${fixme.type} ${fixme.id}`,
  'Tag': fixme.key,
  'Version': fixme.version,
  'Changeset': fixme.changeset,
  'Last Edited': formatDate(fixme.created_at)
});
const metadata = computed(() => {
  if (props.item.isChangeset) {
    return getChangesetMetadata(props.item.data as OsmChangeset);
  }
  if (props.item.isFeedback) {
    return getFeedbackMetadata(props.item.data as TdeiFeedback);
  }
  if (props.item.isNote) {
    return getNoteMetadata(props.item.data as OsmNote);
  }
  if (props.item.isFixme) {
    return getFixmeMetadata(props.item.data as OsmFixme);
  }

  return { };
});
</script>

<style lang="scss">
.review-details {
  background: var(--bs-body-bg);
  border-radius: var(--bs-border-radius);
  font-size: 0.875em;
  overflow: hidden;
  box-shadow: var(--bs-box-shadow);

  header {
    padding: 0.5rem;
  }

  table, h4 {
    margin: 0;
  }

  th, td {
    padding: 0.25em 0.5em;
  }
}
</style>
