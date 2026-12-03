<template>
  <div>
    <VueQrcode
      class="d-block mx-auto mb-3 border rounded-3"
      type="image/png"
      :width="256"
      :color="{ dark: '#000000ff', light: '#ffffffff' }"
      :value="joinUrl"
      @change="onChange"
    />
    <dl
      v-if="props.campaignCode"
      class="qr-codes d-flex justify-content-center gap-4 mb-3 text-center"
    >
      <div>
        <dt>Campaign code</dt>
        <dd class="font-monospace">
          {{ props.campaignCode }}
        </dd>
      </div>
      <div>
        <dt>Team code</dt>
        <dd class="font-monospace">
          {{ props.teamId }}
        </dd>
      </div>
    </dl>
    <div class="text-center">
      <small>Share this link:</small>
    </div>
    <div class="text-center text-break">
      <a
        :href="joinUrl"
        class="qr-link"
      >{{ joinUrl }}</a>
    </div>
  </div>
</template>

<script setup lang="ts">
import VueQrcode from 'vue-qrcode';

import { teamQrLink } from '~/util/team-invite';

interface Props {
  workspaceId: number;
  teamId: number;
  // The team's campaign code. With one, the QR is the invite link that also
  // admits people outside the project group.
  campaignCode?: string | null;
}

const props = defineProps<Props>();
const emit = defineEmits(['change']);
const joinUrl = computed(() => teamQrLink(window.location.origin, props.workspaceId, props.teamId, props.campaignCode));

function onChange(dataUrl: string) {
  emit('change', dataUrl);
}
</script>

<style lang="scss" scoped>
.qr-codes {
  dt {
    font-weight: normal;
    font-size: 0.8125rem;
    color: var(--bs-secondary-color);
  }

  dd {
    margin-bottom: 0;
    font-size: 1.125rem;
  }
}
</style>
