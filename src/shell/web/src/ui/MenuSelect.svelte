<script lang="ts">
  import { createEventDispatcher, onDestroy, tick } from 'svelte';

  import Icon from './Icon.svelte';

  interface MenuSelectOption {
    value: string;
    label: string;
    /** Small colour dots that spell out what the option is made of. */
    dots?: string[];
  }

  /** Accessible name of the control; also the tooltip. */
  export let label: string;
  export let value = '';
  export let options: MenuSelectOption[] = [];
  export let disabled = false;
  let className = '';
  export { className as class };

  const dispatch = createEventDispatcher<{ change: string }>();

  let triggerEl: HTMLButtonElement | null = null;
  let popoverEl: HTMLDivElement | null = null;
  let open = false;
  let popoverStyle = '';
  let typeahead = '';
  let typeaheadTimer = 0;
  let hideTimer = 0;

  $: selected = options.find((option) => option.value === value);

  // Mirrors the --motion-exit token, which has to be written in milliseconds.
  function exitDurationMs(): number {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue('--motion-exit')
      .trim();
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : 90;
  }

  function optionElements(): HTMLElement[] {
    return popoverEl
      ? Array.from(popoverEl.querySelectorAll<HTMLElement>('.ui-menu-select-option'))
      : [];
  }

  function focusOption(element: HTMLElement | undefined): void {
    if (!element) {
      return;
    }
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'nearest' });
  }

  function focusOnHover(event: Event): void {
    (event.currentTarget as HTMLElement).focus({ preventScroll: true });
  }

  function place(): void {
    const trigger = triggerEl?.getBoundingClientRect();
    if (!trigger || !popoverEl) {
      return;
    }
    const margin = 8;
    const width = popoverEl.offsetWidth;
    const height = popoverEl.offsetHeight;
    let left = trigger.left;
    let top = trigger.bottom + 4;
    if (left + width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - width - margin);
    }
    if (top + height > window.innerHeight - margin) {
      top = Math.max(margin, trigger.top - height - 4);
    }
    popoverStyle = `left:${Math.round(left)}px;top:${Math.round(top)}px;min-width:${Math.round(trigger.width)}px`;
  }

  function listen(): void {
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
  }

  function unlisten(): void {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('resize', place);
    window.removeEventListener('scroll', place, true);
  }

  async function openMenu(focus: 'selected' | 'last' = 'selected'): Promise<void> {
    if (disabled || open || !popoverEl) {
      return;
    }
    window.clearTimeout(hideTimer);
    open = true;
    try {
      // The popover API puts the list in the top layer, above the xterm canvas.
      popoverEl.showPopover();
    } catch {
      // Browser without the popover API: the fixed element is still usable.
    }
    place();
    await tick();
    const entries = optionElements();
    if (focus === 'last') {
      focusOption(entries[entries.length - 1]);
    } else {
      focusOption(entries.find((entry) => entry.dataset.value === value) ?? entries[0]);
    }
    listen();
  }

  function closeMenu(restoreFocus = true, immediate = false): void {
    if (!open) {
      return;
    }
    open = false;
    unlisten();
    window.clearTimeout(typeaheadTimer);
    typeahead = '';
    window.clearTimeout(hideTimer);
    const hide = (): void => {
      try {
        popoverEl?.hidePopover();
      } catch {
        // Already closed by the browser.
      }
    };
    // The list stays in the top layer until the exit transition is over.
    if (immediate) {
      hide();
    } else {
      hideTimer = window.setTimeout(hide, exitDurationMs());
    }
    if (restoreFocus) {
      triggerEl?.focus({ preventScroll: true });
    }
  }

  function pick(optionValue: string): void {
    closeMenu(true);
    if (optionValue !== value) {
      dispatch('change', optionValue);
    }
  }

  function onTriggerClick(): void {
    if (open) {
      closeMenu(true);
    } else {
      void openMenu();
    }
  }

  function onTriggerKeyDown(event: KeyboardEvent): void {
    if (open) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      void openMenu(event.key === 'ArrowUp' ? 'last' : 'selected');
    }
  }

  function onPointerDown(event: PointerEvent): void {
    const target = event.target as Node;
    if (popoverEl?.contains(target) || triggerEl?.contains(target)) {
      return;
    }
    closeMenu(false);
  }

  function onKeyDown(event: KeyboardEvent): void {
    const entries = optionElements();
    if (entries.length === 0) {
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const index = active ? entries.indexOf(active) : -1;
    switch (event.key) {
      case 'ArrowDown':
        focusOption(entries[(index + 1) % entries.length]);
        break;
      case 'ArrowUp':
        focusOption(entries[(index - 1 + entries.length) % entries.length]);
        break;
      case 'Home':
        focusOption(entries[0]);
        break;
      case 'End':
        focusOption(entries[entries.length - 1]);
        break;
      case 'Escape':
        closeMenu(true);
        break;
      case 'Tab':
        // Hand the focus back first, then let the browser move it onward.
        closeMenu(true, true);
        return;
      case 'Enter':
      case ' ':
        // The focused option activates itself.
        return;
      default: {
        if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) {
          return;
        }
        window.clearTimeout(typeaheadTimer);
        typeahead += event.key.toLowerCase();
        typeaheadTimer = window.setTimeout(() => (typeahead = ''), 500);
        for (let offset = 1; offset <= entries.length; offset++) {
          const candidate = entries[(index + offset) % entries.length];
          if ((candidate.dataset.label ?? '').trim().toLowerCase().startsWith(typeahead)) {
            focusOption(candidate);
            break;
          }
        }
        break;
      }
    }
    event.preventDefault();
    event.stopPropagation();
  }

  onDestroy(() => {
    unlisten();
    window.clearTimeout(typeaheadTimer);
    window.clearTimeout(hideTimer);
    try {
      popoverEl?.hidePopover();
    } catch {
      // Already closed by the browser.
    }
  });
</script>

<button
  type="button"
  class="ui-menu-select ui-quiet-trigger {className}"
  bind:this={triggerEl}
  data-value={value}
  {disabled}
  title={label}
  aria-label={label}
  aria-haspopup="listbox"
  aria-expanded={open}
  on:click={onTriggerClick}
  on:keydown={onTriggerKeyDown}
>
  {#if selected?.dots?.length}
    <span class="ui-menu-select-dots" aria-hidden="true">
      {#each selected.dots as color, index (index)}
        <i style={`background:${color}`}></i>
      {/each}
    </span>
  {/if}
  <span class="ui-menu-select-value">{selected?.label ?? value}</span>
  <Icon name="chevron-down" size={12} class="trigger-chevron" />
</button>

<div
  class="ui-menu-select-popover"
  class:open
  bind:this={popoverEl}
  style={popoverStyle}
  role="listbox"
  aria-label={label}
  tabindex="-1"
  popover="manual"
>
  {#each options as option (option.value)}
    <button
      type="button"
      class="ui-menu-select-option"
      role="option"
      aria-selected={option.value === value}
      data-value={option.value}
      data-label={option.label}
      on:mouseenter={focusOnHover}
      on:click={() => pick(option.value)}
    >
      <span class="ui-menu-select-check" aria-hidden="true"><Icon name="check" size={12} /></span>
      {#if option.dots?.length}
        <span class="ui-menu-select-dots" aria-hidden="true">
          {#each option.dots as color, index (index)}
            <i style={`background:${color}`}></i>
          {/each}
        </span>
      {/if}
      <span class="ui-menu-select-label">{option.label}</span>
    </button>
  {/each}
</div>
