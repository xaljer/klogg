<script lang="ts">
  import { t } from '../lib/i18n';
  import { dismissNotice, notices } from '../lib/notice';
  import IconButton from '../ui/IconButton.svelte';
</script>

{#if $notices.length > 0}
  <div class="notice-host">
    {#each $notices as notice (notice.id)}
      <div
        class={`notice ${notice.level}`}
        role={notice.level === 'success' || notice.level === 'warning' ? 'status' : 'alert'}
      >
        <span class="notice-text">{$t(notice.key, notice.vars)}</span>
        {#if notice.detail}
          <span class="notice-detail">{notice.detail}</span>
        {/if}
        <IconButton
          class="notice-close"
          icon="x"
          size="sm"
          iconSize={13}
          label={$t('common.close')}
          on:click={() => dismissNotice(notice.id)}
        />
      </div>
    {/each}
  </div>
{/if}
