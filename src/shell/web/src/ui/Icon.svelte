<script lang="ts">
  import { ICONS, type IconName } from './icons';

  export let name: IconName;
  export let size = 16;
  let className = '';
  export { className as class };
</script>

<svg
  class="ui-icon {className}"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  {@html ICONS[name]}
</svg>
