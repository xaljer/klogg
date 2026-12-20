<script lang="ts">
  export let variant: 'ghost' | 'solid' | 'primary' = 'ghost';
  export let size: 'sm' | 'md' | 'lg' = 'md';
  export let active = false;
  export let disabled = false;
  export let title = '';
  let className = '';
  export { className as class };
</script>

<button
  type="button"
  class="ui-btn {className}"
  class:ui-btn--solid={variant === 'solid'}
  class:ui-btn--primary={variant === 'primary'}
  class:ui-btn--sm={size === 'sm'}
  class:ui-btn--lg={size === 'lg'}
  class:ui-btn--active={active}
  class:active
  {disabled}
  {title}
  on:click
>
  <slot />
</button>
