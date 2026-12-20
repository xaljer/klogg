<script lang="ts">
  import Icon from './Icon.svelte';
  import type { IconName } from './icons';

  /** Accessible name; also the tooltip. */
  export let label: string;
  export let icon: IconName;
  export let size: 'sm' | 'md' | 'lg' = 'lg';
  export let iconSize = 16;
  export let active = false;
  export let disabled = false;
  let className = '';
  export { className as class };
</script>

<button
  type="button"
  class="ui-icon-btn {className}"
  class:ui-icon-btn--sm={size === 'sm'}
  class:ui-icon-btn--md={size === 'md'}
  class:ui-icon-btn--active={active}
  class:active
  {disabled}
  title={label}
  aria-label={label}
  aria-pressed={active ? true : undefined}
  on:click
>
  <Icon name={icon} size={iconSize} />
</button>
