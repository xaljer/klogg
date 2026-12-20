<script lang="ts">
  import { createEventDispatcher, onMount, tick } from 'svelte';

  import Icon from '../ui/Icon.svelte';
  import type { IconName } from '../ui/icons';

  export let x = 0;
  export let y = 0;
  export let items: {
    id: string;
    label: string;
    shortcut?: string;
    disabled?: boolean;
    separator?: boolean;
    checked?: boolean;
    swatch?: string;
    swatches?: string[];
    children?: {
      id: string;
      label: string;
      shortcut?: string;
      disabled?: boolean;
      separator?: boolean;
      checked?: boolean;
      swatch?: string;
    }[];
    grid?: {
      id: string;
      label: string;
      short?: string;
      icon?: IconName;
      swatch?: string;
      color?: string;
      checked?: boolean;
      disabled?: boolean;
    }[];
  }[] = [];

  const dispatch = createEventDispatcher<{ select: string; close: void }>();

  let menuEl: HTMLDivElement;
  let openSubmenu: string | null = null;
  let submenuUp = false;
  let submenuFlip = false;
  let invoker: HTMLElement | null = null;
  // The invoker gets the focus back when the menu closes; a click outside keeps
  // the focus where the user put it.
  let restoreFocus = true;
  let typeahead = '';
  let typeaheadTimer = 0;

  function positionSubmenu(host: HTMLElement | null): void {
    const rect = host?.getBoundingClientRect();
    if (rect) {
      submenuUp = rect.top + 360 > window.innerHeight;
      submenuFlip = rect.right + 210 > window.innerWidth;
    }
  }

  function hostOf(event: Event): HTMLElement | null {
    return (event.currentTarget as HTMLElement).closest<HTMLElement>('.context-submenu-host');
  }

  function hoverSubmenu(id: string, event: Event): void {
    positionSubmenu(hostOf(event));
    openSubmenu = id;
  }

  function toggleSubmenu(id: string, event: Event): void {
    positionSubmenu(hostOf(event));
    openSubmenu = openSubmenu === id ? null : id;
  }

  /** The list the keyboard works on: the open submenu, else the menu itself. */
  function levelElement(): HTMLElement | null {
    if (!openSubmenu) {
      return menuEl;
    }
    return menuEl.querySelector<HTMLElement>('.context-submenu');
  }

  function levelItems(level: HTMLElement): HTMLElement[] {
    const selector =
      level === menuEl
        ? ':scope > .context-item, :scope > .context-grid-block .context-grid-cell'
        : ':scope > .context-item';
    return Array.from(level.querySelectorAll<HTMLElement>(selector)).filter(
      (element) => !(element as HTMLButtonElement).disabled,
    );
  }

  function focusItem(element: HTMLElement | undefined): void {
    if (!element) {
      return;
    }
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'nearest' });
  }

  function focusOnHover(event: Event): void {
    (event.currentTarget as HTMLElement).focus({ preventScroll: true });
  }

  async function openSubmenuFrom(item: HTMLElement): Promise<void> {
    positionSubmenu(item.closest<HTMLElement>('.context-submenu-host'));
    openSubmenu = item.dataset.menuId ?? null;
    await tick();
    const level = levelElement();
    if (level) {
      focusItem(levelItems(level)[0]);
    }
  }

  function closeSubmenu(): void {
    const parent = menuEl.querySelector<HTMLElement>('.context-item.has-children.open');
    openSubmenu = null;
    parent?.focus({ preventScroll: true });
  }

  function select(id: string): void {
    dispatch('select', id);
  }

  function onPointerDown(event: PointerEvent): void {
    if (menuEl && !menuEl.contains(event.target as Node)) {
      restoreFocus = false;
      dispatch('close');
    }
  }

  function onKeyDown(event: KeyboardEvent): void {
    const level = levelElement();
    if (!level) {
      return;
    }
    const entries = levelItems(level);
    if (entries.length === 0) {
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const index = active ? entries.indexOf(active) : -1;
    switch (event.key) {
      case 'ArrowDown':
        focusItem(entries[(index + 1) % entries.length]);
        break;
      case 'ArrowUp':
        focusItem(entries[(index - 1 + entries.length) % entries.length]);
        break;
      case 'Home':
        focusItem(entries[0]);
        break;
      case 'End':
        focusItem(entries[entries.length - 1]);
        break;
      case 'ArrowRight':
        if (!active?.classList.contains('has-children')) {
          return;
        }
        void openSubmenuFrom(active);
        break;
      case 'ArrowLeft':
        if (level === menuEl) {
          return;
        }
        closeSubmenu();
        break;
      case 'Escape':
      case 'Tab':
        dispatch('close');
        break;
      case 'Enter':
      case ' ':
        // The focused button activates itself.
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
            focusItem(candidate);
            break;
          }
        }
        break;
      }
    }
    event.preventDefault();
    event.stopPropagation();
  }

  onMount(() => {
    invoker = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Popover puts the menu in the top layer, above the xterm WebGL canvas.
    try {
      if ('showPopover' in menuEl) {
        menuEl.showPopover();
      }
    } catch {
      // Browser without the popover API: the fixed element is still usable.
    }
    menuEl.focus({ preventScroll: true });
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(typeaheadTimer);
      try {
        if ('hidePopover' in menuEl) {
          menuEl.hidePopover();
        }
      } catch {
        // already closed by the browser
      }
      if (restoreFocus) {
        invoker?.focus({ preventScroll: true });
      }
    };
  });
</script>

<div
  class="context-menu"
  bind:this={menuEl}
  style={`left:${x}px;top:${y}px`}
  role="menu"
  tabindex="-1"
  popover="manual"
  on:contextmenu|preventDefault
>
  {#each items as item (item.id + item.label)}
    {#if item.separator}
      <div class="context-separator"></div>
    {:else if item.grid?.length}
      <div class="context-grid-block" role="group" aria-label={item.label}>
        <div class="context-grid-title">{item.label}</div>
        <div class="context-grid">
          {#each item.grid as cell (cell.id)}
            <button
              type="button"
              class="context-grid-cell"
              class:checked={cell.checked}
              data-menu-id={cell.id}
              role="menuitemradio"
              aria-checked={cell.checked ?? false}
              aria-label={cell.label}
              title={cell.label}
              disabled={cell.disabled}
              on:mouseenter={focusOnHover}
              on:click={() => select(cell.id)}
            >
              <span
                class="context-grid-chip"
                class:none={!cell.swatch}
                style={cell.swatch
                  ? `background:${cell.swatch};color:${cell.color ?? '#111111'}`
                  : ''}
              >
                {#if cell.icon}<Icon name={cell.icon} size={12} />{:else}{cell.short ?? ''}{/if}
              </span>
            </button>
          {/each}
        </div>
      </div>
    {:else if item.children?.length}
      <div
        class="context-submenu-host"
        role="none"
        on:mouseenter={(event) => hoverSubmenu(item.id, event)}
        on:mouseleave={() => {
          if (openSubmenu === item.id) {
            openSubmenu = null;
          }
        }}
      >
        <button
          class="context-item has-children"
          class:open={openSubmenu === item.id}
          data-menu-id={item.id}
          data-label={item.label}
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={openSubmenu === item.id}
          disabled={item.disabled}
          on:mouseenter={focusOnHover}
          on:click={(event) => toggleSubmenu(item.id, event)}
        >
          <span class="context-item-label">{item.label}</span>
          <span class="context-shortcut">
            {#if item.shortcut}{item.shortcut}{:else}<Icon name="chevron-right" size={12} />{/if}
          </span>
        </button>
        {#if openSubmenu === item.id}
          <div
            class="context-submenu"
            class:flip={submenuFlip}
            class:up={submenuUp}
            role="menu"
          >
            {#each item.children as child (child.id + child.label)}
              {#if child.separator}
                <div class="context-separator"></div>
              {:else}
                <button
                  class="context-item"
                  class:checked={child.checked}
                  data-menu-id={child.id}
                  data-label={child.label}
                  role="menuitemradio"
                  aria-checked={child.checked ?? false}
                  disabled={child.disabled}
                  on:mouseenter={focusOnHover}
                  on:click={() => select(child.id)}
                >
                  <span class="context-item-label">
                    {#if child.checked}<span class="context-check"><Icon name="check" size={12} /></span>{/if}
                    {#if child.swatch}
                      <span class="context-swatch" style={`background:${child.swatch}`}></span>
                    {/if}
                    <span>{child.label}</span>
                  </span>
                  {#if child.shortcut}<span class="context-shortcut">{child.shortcut}</span>{/if}
                </button>
              {/if}
            {/each}
          </div>
        {/if}
      </div>
    {:else}
      <button
        class="context-item"
        class:checked={item.checked}
        data-menu-id={item.id}
        data-label={item.label}
        role="menuitemradio"
        aria-checked={item.checked ?? false}
        disabled={item.disabled}
        on:mouseenter={focusOnHover}
        on:click={() => select(item.id)}
      >
        <span class="context-item-label">
          {#if item.checked}<span class="context-check"><Icon name="check" size={12} /></span>{/if}
          {#if item.swatch}
            <span class="context-swatch" style={`background:${item.swatch}`}></span>
          {/if}
          <span>{item.label}</span>
        </span>
        {#if item.swatches}
          <span class="context-swatches">
            {#each item.swatches as color, index (index)}<i style={`background:${color}`}></i>{/each}
          </span>
        {:else if item.shortcut}
          <span class="context-shortcut">{item.shortcut}</span>
        {/if}
      </button>
    {/if}
  {/each}
</div>
