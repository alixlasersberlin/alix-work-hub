import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuSub, DropdownMenuSubTrigger, DropdownMenuSubContent, DropdownMenuItem } from './dropdown-menu';
import { Menubar, MenubarMenu, MenubarTrigger, MenubarContent, MenubarItem } from './menubar';
import { NavigationMenu, NavigationMenuList, NavigationMenuItem, NavigationMenuTrigger, NavigationMenuContent } from './navigation-menu';
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuSub, ContextMenuSubTrigger, ContextMenuSubContent, ContextMenuItem } from './context-menu';
import { ChannelChips } from '@/components/last-offer/ChannelChips';
function move(element: HTMLElement) {
  fireEvent.pointerEnter(element, { pointerType: 'mouse' });
  fireEvent.pointerMove(element, { pointerType: 'mouse', clientX: 20, clientY: 20 });
  fireEvent.pointerLeave(element, { pointerType: 'mouse' });
  fireEvent.mouseEnter(element); fireEvent.mouseLeave(element);
  act(() => vi.advanceTimersByTime(1000));
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.stubGlobal('DOMRect', class { static fromRect() { return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; } });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
describe('Menus retain their state on mouse movement', () => {
  it.each(['dropdown', 'context'])('%s submenu opens by click, not mouse movement, and stays open', (kind) => {
    render(kind === 'dropdown' ? <DropdownMenu defaultOpen><DropdownMenuTrigger>Aktionen</DropdownMenuTrigger><DropdownMenuContent><DropdownMenuSub><DropdownMenuSubTrigger>Details</DropdownMenuSubTrigger><DropdownMenuSubContent><DropdownMenuItem>Eintrag</DropdownMenuItem></DropdownMenuSubContent></DropdownMenuSub><DropdownMenuItem>Andere Aktion</DropdownMenuItem></DropdownMenuContent></DropdownMenu> : <ContextMenu><ContextMenuTrigger>Aktionen</ContextMenuTrigger><ContextMenuContent><ContextMenuSub><ContextMenuSubTrigger>Details</ContextMenuSubTrigger><ContextMenuSubContent><ContextMenuItem>Eintrag</ContextMenuItem></ContextMenuSubContent></ContextMenuSub><ContextMenuItem>Andere Aktion</ContextMenuItem></ContextMenuContent></ContextMenu>);
    if (kind === 'context') fireEvent.contextMenu(screen.getByText('Aktionen'));
    const trigger = screen.getByRole('menuitem', { name: 'Details' });
    move(trigger); expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger); expect(trigger).toHaveAttribute('aria-expanded', 'true');
    move(screen.getByRole('menuitem', { name: 'Andere Aktion' }));
    move(trigger); expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menuitem', { name: 'Eintrag' })).toBeVisible();
  });
  it('does not switch menubar menus when the mouse crosses another trigger', async () => {
    render(<Menubar><MenubarMenu><MenubarTrigger>Datei</MenubarTrigger><MenubarContent><MenubarItem>Speichern</MenubarItem></MenubarContent></MenubarMenu><MenubarMenu><MenubarTrigger>Ansicht</MenubarTrigger><MenubarContent><MenubarItem>Zoom</MenubarItem></MenubarContent></MenubarMenu></Menubar>);
    const file = screen.getByRole('menuitem', { name: 'Datei' });
    const view = screen.getByRole('menuitem', { name: 'Ansicht' });
    move(file); expect(file).toHaveAttribute('aria-expanded', 'false');
    await act(async () => { fireEvent.pointerDown(file, { button: 0, ctrlKey: false }); }); expect(file).toHaveAttribute('aria-expanded', 'true');
    move(view); expect(file).toHaveAttribute('aria-expanded', 'true'); expect(view).toHaveAttribute('aria-expanded', 'false');
    await act(async () => { fireEvent.pointerDown(view, { button: 0, ctrlKey: false }); }); expect(view).toHaveAttribute('aria-expanded', 'true');
  });
  it('navigation remains open across trigger/content exits until another click', () => {
    render(<NavigationMenu><NavigationMenuList><NavigationMenuItem><NavigationMenuTrigger>Bereich</NavigationMenuTrigger><NavigationMenuContent><button>Inhalt</button></NavigationMenuContent></NavigationMenuItem></NavigationMenuList></NavigationMenu>);
    const trigger = screen.getByRole('button', { name: 'Bereich' });
    move(trigger); expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger); expect(trigger).toHaveAttribute('aria-expanded', 'true');
    move(screen.getByRole('button', { name: 'Inhalt' })); move(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(trigger); expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
  it('channel details open by click and do not close on mouse exit', () => {
    render(<ChannelChips channels={{}} />);
    const trigger = screen.getByRole('button', { name: 'E-Mail: nicht gesendet' });
    move(trigger); expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger); expect(trigger).toHaveAttribute('aria-expanded', 'true');
    move(trigger); expect(trigger).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(trigger); expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
});
