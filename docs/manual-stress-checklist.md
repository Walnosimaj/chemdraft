# Manual stress checklist

Molecule angle entry: select one whole native molecule, right-click, choose Rotate molecule, and
enter positive/negative/fractional angles and a full 360 degrees. Accept/cancel and Undo/Redo must
preserve charge, isotopes, stereochemistry, bond lengths and internal angles. Partial selections
must not offer whole-molecule rotation. Check native menus and input focus on Windows and both macOS builds.
Then, with the Bond tool active, right-click the selected molecule and choose Rotate molecule: the Selection tool comes up with the angle box showing; type an angle (say 30) and check the molecule turns, then pick the Bond tool, draw a bond onto that molecule, return to Selection and press Escape: the bond stays and Undo removes it, then the rotation. Type a stretch, then choose Rotate molecule and press Escape: the stretch stays and Undo returns to before it. Type 30 in the angle box, then clear it (or change it to `1.` or letters): the molecule returns to where it started, and Enter adds no undo step. While dragging a stretch or rotate handle (button still held), choose Rotate molecule from the menu or shortcut: no angle box opens, and on release the drag is one undo step.
Open the angle box (and, separately, the stretch box) and leave it empty, or type only `-`, `1.` or letters, then hover a palette color and move off it, pick the Bond tool, or press Enter: the drawing is unchanged and Undo has nothing new to undo. A palette color hover while a typed angle is showing keeps the rotation as one step, and moving off the color removes the color again.
Paste `C[C@H]([NH3+])C(=O)[O-]`, hover the CH3 and press `-`, then right-click the molecule: Rotate molecule is offered (also after Ctrl+A on Windows, Cmd+A on macOS); enter 90 and keep: the charge, radical and lone-pair marks turn with their atoms, the charges stay, and one Undo restores the molecule and every mark. Select that molecule with a second molecule, a text or an arrow: Rotate molecule is not offered.

Document zoom controls: use Main's Zoom Out/In and each preset, check 100→125→150→200 and reverse,
then smooth wheel/pinch and tab switching. The displayed percentage must follow the active view.
Check center anchoring after scrolling, rulers on/off and scrollbar appearance, custom toolbar
layouts, old-session restore and display scaling. Molecules, undo history and exported page size
must stay unchanged. Repeat with native palettes on Windows and both macOS builds.

Zoom on the cell grid: on Main, Zoom Out sits exactly over Selection, the percentage menu exactly
over Lasso and Eraser (its left edge on Lasso's, its right edge on Eraser's), and Zoom In exactly
over Text, with the same gaps as the tools; the first divider follows straight after, spanning both
rows, with no empty cells beside Text. "100%", "400%" and "850%" read in full with the arrow showing;
note whether a smooth-zoom value such as "156.3%" clips. Pick presets and type a digit with the menu
focused (type-ahead selects the preset). Customize Toolbar: the zoom shows three dashed boxes (one,
two and one cells), not one wide box; drag it to a new place, drag it out, re-add it from the
gallery (four cells again) and Restore Defaults. A layout saved by 1.2.2/RC5 loads with the
four-cell zoom, and Main still fits its content. Windows and both macOS builds.

Effect color popovers: select art or a molecule, enable Glow/Shadow/Sketch in Color Controls, then
open Effect. The entire picker must fit in its owned window. Preview, commit, cancel and switch
between effects, fill and text colors; only the intended target should change. Repeat at mixed
display scales and monitor edges on Windows and both macOS builds.

Text box resize: narrow/widen a typed box, release, blur and reselect. Live preview and saved SVG
must retain the same wrapping. Check Undo/Redo, save/reopen, SVG/PDF/PNG, scripts, font overrides,
blank paragraphs, alignment/rotation and page-fit prompts. Attached reaction conditions must retain
authored lines. Repeat at different zoom/display scales on Windows and both macOS builds.

The standing hands-on checklist for interactive surfaces. It moved here from `AGENTS.md` §20 when that
file was consolidated (2026-10-04); `AGENTS.md` §14 still requires it. Run every item on **macOS and
Windows** unless the item names one platform. `docs/windows-port-stress-test.md` records the Windows
port's own hands-on pass.

Speed runs on both platforms: follow the [timing probe protocol](architecture/perf-probe.md), including the bridge-off no-log check.

### Crystal Builder and app handoff

Run on macOS Apple silicon, macOS Intel, and Windows. Linux: not in this build.

- Run these checks with `CHEMDRAFT_TRACE_APP_HANDOFF=1` set (see "Diagnosing a handoff" in
  `docs/plugin-architecture/AUTHORING.md`) and attach the `[app handoff ...]` stderr lines to any
  failure you report.
- Install the Crystal Builder plugin. In setup choose Crystal Builder in the native app chooser.
  Repeat with a cancelled chooser, then use **Set Up** in Plugin Manager and choose the app.
- Select a molecule and Send it to Crystal Builder. Check the native consent box: **Remember this
  decision** starts unchecked. With it unchecked, answer and Send again; the box asks again. Check
  it and approve: later sends do not ask for consent. Revoke under Plugin Manager > **App handoff
  consents**, then check it and refuse: later sends remain refused. Revoke the refusal and verify
  consent is requested again. Check the same remembered decisions apply to menu and Assistant runs.
- With a remembered approval, send a request with format warnings: review the warnings-only
  Continue/Cancel box and check both choices. Send an unrepresentable stereo case: it is refused
  with a reason and the drawing is unchanged. Status says the open request was sent, not that the
  file opened.
- Sending or building with a MOF linker needs connection points first. Draw benzene, select its
  two para carbons and run **Plugins > Mark Connection Points**, then use **Send as MOF Linker**.
  Carboxylic-acid carbons are refused (no free valence), and refusals show in the status bar.
  Afterwards check that marking was one labelled Undo entry: Undo removes both X, and Redo
  restores them.
- Build MOF from the menu using MOF-5, and from the Assistant with “build UiO-66”. Check the
  result and reported warnings. Press **Stop** during a build; start another and quit during the
  build. Check that no Crystal Builder build process remains after either action.

Native drawing presets (macOS and Windows): apply each Structure ▸ Drawing style item to selected molecules/text and to an unselected multi-page document; check new-object defaults, retained chemistry, wedge/hash and double-bond spacing, changed-object selection, save/reopen, and exactly one named Undo/Redo entry. Reapplying a matching preset adds no entry.

Invalid structure exports (macOS and Windows): draw/import a carbon with five single bonds;
copy as MOL V2000, MOL V3000, CDXML and SMILES, and export CDXML, SDF and SMILES. Each writes
the drawing and reports the same warning naming the carbon and unsupported valence 5. Clear
Warning and repeat: the (!) badge hides, exports still warn, and analysis still reports the
problem. Save/reopen and undo/redo suppression; check that atoms, bonds and charges stay unchanged.

Atom problem window (macOS and Windows): change a pincer Ru–N bond to double. The edit lands
with (!) on neutral N. Click the badge, then reach it with Tab and activate with Enter/Space:
each opens the same movable, modeless native Atom problem window without editing the drawing.
It explains the current bonds, valence and charge and offers +1. Apply it: N becomes N+, stays
selected, and one Undo restores the warning; Redo restores N+. Repeat with an S(III) atom
(one S=O and one S–C bond): explicitly add H to reach S(IV). For a literal OH2 on one bond,
remove H to get OH. Each fix is one labeled Undo and leaves connectivity/coordinates intact.
Five-bond carbon offers no H/charge fix; Ignore hides only its badge, while validation/export
still warn. Right-click that atom, choose Atom problem…, then Restore: the badge returns in one
Undo step. Retarget to a second invalid atom: no second window appears and no automatic change
occurs. Correct or delete the target using drawing tools: the window shows No problem. Move the
window off the document onto another monitor, close/reopen it, and check its remembered position,
first-open centering, toolbar usability/stacking, document ownership, and no Windows taskbar entry.
Repeat at mixed DPI; switch tabs while it is open, apply a fix to its originating drawing, and
verify selection/Undo there. Closing/replacing that drawing closes its window. Check badge focus,
clicks with a drawing tool active, Space scrolling prevention, and absence of badges in exports.

Online structure search (macOS and Windows): with nothing selected, both Tools searches are disabled;
select text only and confirm they stay disabled. Select a molecule, a group containing molecules,
and an atom/bond fragment in turn. Search PubChem and Search Reaxys opens the system browser with
only the selected chemistry. Each site first asks Continue/Cancel with the browser-history notice;
Cancel opens nothing and asks again, while Continue is remembered across app restarts per site.
Repeat commands rapidly: at most one browser tab opens per second across both sites. Disable
Preferences > Online structure search: both menu entries disappear immediately and direct command
invocation refuses, including while a consent box is open. Re-enable, restart, and verify persistence.
Oversized links show “This structure is too large for a search link. Select a smaller part.”
Check charged, isotopic and stereochemical queries in both destinations; Reaxys needs the user's
own access and its browser session may retain an earlier query, so verify the loaded structure.

Sketch preset (macOS and Windows): check uneven single/double/triple/wedge/hash ink at roughness 1.25 and Patrick Hand labels/captions. Export SVG and PDF, open on a machine without the font installed, and compare label spacing and searchable PDF text. Apply ChemDraft Synthetic afterward and verify that the sketch ink and handwriting are removed in the chosen scope.

Plugin starter (macOS and Windows): Plugins ▸ Vibe Code Your Own Plugin… follows Add or Remove
Plugins… and a separator; Save defaults to Documents/ChemDraft plugin starter.md. Cancel writes
nothing and shows nothing. Save to a chosen path, read the brief for clarity and complete example
sources, and check the installed app/API versions and package/install steps. In web preview verify
the command opens the guide and its Save Starter File… action downloads the Markdown file; Customize
offers the command on both platforms.

Manual stress must cover tab initialization, user tab persistence, mixed states, multi-molecule
scaling, sparse override precedence, terminal carbon labels, hidden implicit hydrogens, explicit
hydrogens, fonts, save/reopen, undo/redo, Spin 3D, atom-label editor placement, SVG export, and ring
selection after tab switching/closing.

Canvas context menus (macOS and Windows): open the page and object menus with the mouse and keyboard;
use arrows, Home/End, Arrange and Copy As submenus, Enter, Space, Escape and Tab, then verify canvas
focus and drawing shortcuts return after an action or dismissal.

Native canvas context menus (macOS and Windows):

- Move a floating palette over the canvas, right-click a page and then an object beside it so the
  popup overlaps the palette: the native menu and its submenus stay above the palette. Open Arrange,
  Copy As and table alignment submenus; check enabled items and disabled items with their reasons.
  Click a disabled item: no command runs. Choose an enabled edit: exactly one edit/Undo entry occurs.
- Open again and cancel with Escape, then reopen and click outside. Both close without an edit;
  canvas focus and drawing shortcuts return. With a plugin canvas prompt visible, right-click and
  choose an item, then repeat and cancel: the prompt reappears after tracking ends, and a subsequent
  canvas drag hides/shows it normally. Repeat mouse opens and keyboard activation rapidly.
- On Windows, run `pnpm smoke:windows-menu-churn`; churn the main menu, context submenus, palettes,
  flyouts and warnings together, then quit and relaunch. No startup/quit crash or duplicate action;
  utility windows never gain a document menu, taskbar button or separate Alt-Tab entry.

Selection nudging (macOS and Windows): select a molecule, an atom/bond fragment, text, arrow,
graphic, and a mixed selection in turn. Arrow keys move by 1 document unit (one CSS pixel);
Shift+arrow moves by 10, and Down increases document y. Check at several zoom levels and page edges.
Press Right three times and hold it for auto-repeat: the view stays still and one Undo restores
the original coordinates; Redo restores the final position. Another key, pointer action,
selection change or one second idle starts a new Undo burst. Check stereo, labels, anchored charge
marks and mechanism arrows against a drag move. With nothing selected, arrows add no Undo entry.
While atom labels, text, table cells, form controls or editable plugin text hold focus, verify
real arrow caret/navigation behavior and no canvas movement. Cmd/Ctrl/Alt+arrows retain their
usual behavior.
Brackets (macOS and Windows): drag square/round pairs in both directions, including over a molecule; verify matching sides, both visibly selected after returning to Select, one labeled Undo/Redo, and Escape cancellation. Right-click either side, mark a repeat unit, then double-click the painted n and type m without switching tools (Enter/blur commits once; Escape cancels). A single Select click only selects, matching text objects. Duplicate, copy/paste, save/reopen and compare canvas/SVG/PDF placement. Select only the molecule: Copy As SMILES and SMILES file export must name the omitted repeat label and atom count. Both MOL text formats must contain an SRU SGroup (including membership/crossing bonds, repeat label and EU connectivity), or warn naming the bracket if it cannot be represented. Recheck CDXML label/connectivity limitations. Open Main with a saved pre-Round-Bracket order: Round Bracket belongs immediately after Square Bracket; explicit custom placement remains where saved.
On Linux (XWayland and native Wayland), open Drawn Structure Settings and a plugin panel with a
text field. Check that showing each leaves the document focused. Click Target bond length and type
`30`, then repeat in the panel field. Verify both fields receive the digits, including after hiding
and reopening each window. Repeat with a digit immediately after the click. No ring should appear.
Click the drawing and verify its shortcuts work again. Run this pass under KDE Plasma (Wayland
session, where both packages use XWayland) as well as GNOME: their window managers answer a
palette's focus request differently.

On Linux (XWayland and native Wayland with `GDK_BACKEND=wayland`), maximize the document, open
several floating toolbars, and click the canvas. Verify the toolbars stay above the document and
have no standalone taskbar or pager entries. Switch to another app and check that its window can
cover the toolbars. Hover for a tooltip, open and reopen a palette popover, and open a file warning.
Check that each opens after prewarming or reuse and that mouse-opened utilities leave the document
focused. On native Wayland, the compositor places these windows.

Toolbar flyout stacking (Linux, B7): on KDE Plasma under XWayland, with the default palette layout
(include 1280x800, where the Arrows palette overlaps Main), long-press Single Bond on the Main
toolbar. The "ChemDraft tools" flyout shows in full above the Main toolbar and above every other
palette, not just a strip. Repeat with Reaction Arrow on Main, then with a flyout on another
palette and the Art color picker. `xprop -root _NET_CLIENT_LIST_STACKING` lists the flyout after
its palette, and `xprop` on the flyout shows WM_TRANSIENT_FOR set to that palette, not the
document. The document keeps focus (its title stays active and M still switches tools). Close and
reopen the palette from View ▸ Toolbars, then long-press again: the flyout still opens above it.

New flyouts do not demand attention (Linux, B7 follow-up): on KDE Plasma under XWayland, quit and
relaunch ChemDraft so every popover is new, then long-press a flyout button on a palette whose
flyout has not opened yet. While it is open, `xprop _NET_WM_STATE _NET_WM_USER_TIME` on the
"ChemDraft tools" window shows no `_NET_WM_STATE_DEMANDS_ATTENTION` and a nonzero user time, and the
taskbar and task switcher show no attention highlight for ChemDraft. The document keeps focus (its
title stays active and M still switches tools), and `xprop -root _NET_ACTIVE_WINDOW` still names the
document window, not the flyout. Do the same for a never-opened color picker and for the E/Z
popover from a canvas double bond. Reopen each: still no attention state and no focus change. On
GNOME (X11 or XWayland), a new flyout opens above its palette and leaves the document focused.
Cold open with later input: after a fresh relaunch, long-press a never-opened flyout and, before it
appears, click once on an empty part of another palette. The flyout's `_NET_WM_USER_TIME` is the
long-press's time, not the later click's (`xev -root` or `xinput test-xi2 --root` shows both), and
it still opens without an attention state.

Floating Main toolbar fit (macOS, Windows and Linux): on first launch and after relaunch, check
that the toolbar fits all its buttons and there is no empty gray space. It has no title row or
empty strip above the buttons: it is as tall as its two button rows plus a thin (4 px) margin. On
its left is a slim grip column (about 14 px) with the close control at its top (the red dot on
macOS and Linux, a small × on Windows) and grip dots below; there is no wider grip column and no
gap at the right edge after the last control. Drag the toolbar by the grip column: it moves, and
pressing a tool button never moves it. Click the close control: the toolbar closes, and View ▸
Toolbars brings it back the same size. Tab to the close control: it is announced as a button with
its name, and the toolbar window keeps its name for VoiceOver/Narrator/Orca. Repeat for each other
floating palette (Structure, Arrows, Annotations, Art, Orbitals, Layout, Style, Text, Rings) and the
resizable inspectors (Drawn Structure Settings, Molecular Inspector): each has the same grip column
and close control, no title row, and is dragged by the grip; the inspectors still resize from their
edges and their content still scrolls. Fixed toolbars are never resizable, scaled, wrapped or given
a scrollbar, and their buttons never scroll (GitHub #304): a toolbar wider than the screen runs off
it and is dragged.

Fixed toolbars never scroll (Linux, GitHub #304): on KDE Plasma under XWayland at 150% display
scale, open the Main toolbar so it is wider than the screen and drag it so its right end runs off
the screen. Over it, turn the mouse wheel both ways, Shift+wheel, and swipe a trackpad up, down,
left and right: no button moves and no scrollbar appears. Click a button on Main, then press Tab
and Shift+Tab through every control, including the ones past the screen edge: the focus ring moves
but the buttons stay put (drag the toolbar back to see the focused ones). Repeat with a vertical
toolbar (Structure, Arrows) and the Ring Inspector: the wheel, swipe and Tab never shift their
tools either. On a screen too short for a vertical toolbar, its tools scroll up and down only, so
the last tool is still reachable, and never sideways. Ctrl+wheel over a fixed toolbar does nothing
(by design: zooming a content-fit toolbar would break its fit). Open Drawn Structure Settings and
the Molecular Inspector, make each smaller than its content, and check the wheel, swipe and Tab
still scroll their content. Repeat the wheel and Tab passes on GNOME, at 100% on macOS and at 150%
on Windows.

Toolbar right-click menu (macOS, Windows and Linux): right-click the Main toolbar on its grip column,
on a gap between buttons, and on a tool button (Single Bond, then Undo). Each time a native menu
appears at the pointer with Customize Toolbar… and Hide Toolbar; it is a system menu, not a box drawn
inside the toolbar or the document. The button under the pointer does not fire: the tool does not
change, the button shows no pressed state, Undo undoes nothing, the toolbar does not move,
no flyout opens, and a tooltip showing for that button hides rather than sitting over the menu. On
macOS, Control-click does the same as a right-click (no drag, no command). Choose
Customize Toolbar…: the Main toolbar's customize gallery opens (Done bar and gallery tray), the same
as View ▸ Customize Main Toolbar…; press Done. Right-click again and choose Hide Toolbar: Main hides
and View ▸ Toolbars shows it unchecked; bring it back from there. Press Escape or click away
with the menu open: nothing runs. Repeat on another toolbar (Arrows, Style) and on an inspector
(Molecular Inspector): the menu has Hide Toolbar only, because the gallery customizes Main only, and
Hide hides that toolbar, not Main. Afterwards, left-click a tool and drag the grip: both still work,
and the document keeps the keyboard (M switches tools). On Windows also check that the toolbar never
takes the taskbar or the keyboard while its menu is open, with the toolbar on a second monitor at a
different scale: the menu opens at the pointer on that monitor. Still on Windows, click another
application (Notepad) so it is in front, then right-click a ChemDraft toolbar without clicking
ChemDraft first: no menu opens and ChemDraft does not come forward; click the document, then
right-click the toolbar again and the menu opens. With a plugin that contributes a toolbar
installed, right-click that toolbar: the menu has Hide Toolbar only, and Hide hides that toolbar.

Palette first paint (Windows): quit ChemDraft, then cold-launch it. The Main toolbar and the other
open palettes appear with their content in the palette's light grey, with no black frame and no
blank light frames first. Press and hold a flyout button and open a color picker: each popover, and
the first hovered tooltip, appears with its content and no black or blank frame. Focus stays on the
document throughout (its title bar stays active and M switches tools). Close a palette from
View ▸ Toolbars right after launch: it stays closed. Minimize the document right after launch,
before the palettes appear: no palette shows until the document is restored, and then they all do.
If a palette appears before its content, it shows only an empty panel in the palette's own grey,
never the darker document-window grey. With the agent bridge diagnostics on, the
`[windows-activation]` log has one `palette reveal label=... ms=... trigger=ack|fallback|release
result=...` line per palette; on a cold launch `trigger=ack` is expected, since the fallback waits
5 s.

Palette field input (macOS and Windows): in Drawn Structure Settings, click Target bond length,
type 30 and press Return; the value changes, the canvas does not, and no hotkey fires. Switch to
another app and back, then click the field again; Customize gallery search still types.
After clicking or double-clicking Target bond length, select its text, type 26 and press Return.
Immediately press Delete/Backspace, Cmd/Ctrl+A and digits: all edit the same focused box, with no
document deletion, selection change or hotkey. Repeat after an ArrowUp/ArrowDown commit and its
canvas update; clean-number Cmd/Ctrl+Z still undoes the document without leaving the box.
With the document initially key (also immediately after leaving a previous palette edit), click
the number and immediately press Cmd/Ctrl+A, digits and Delete/Backspace before acquisition can
settle. Keys either reach the box or are dropped; the document must never Select All or change.
With “No molecule”, click the disabled Chain angle box and type digits, Delete/Backspace and
Cmd/Ctrl+A: the palette ignores them until Escape or a click elsewhere. In the Text toolbar,
click the size dropdown and repeat: type-ahead and arrows belong to the select, Escape dismisses
its popup, and Select All never selects canvas objects. Choosing a size keeps keys in the select.
After each case, click a palette tool button or its background and verify tool hotkeys work again.
While a number box or Text size select holds the keyboard, verify Save, Open, Export, View and
Copy still work; repeat Save immediately after mouse-down, before the lease reply. During that
pending interval, Cmd/Ctrl+A, Cut/Paste, Undo/Redo, Delete/Backspace and tool/bond typing must not
reach the document. Cmd+Q, Cmd+H, Cmd/Ctrl+W and preferences must retain their menu behavior,
including after a disabled-field click. Repeat on Windows with the document WebView2 focused.
Windows menu routing: Ctrl+S saves exactly once from a held number box, the Text size select,
the disabled Chain angle sink, and immediately after mouse-down while acquisition is pending;
the control/sink keeps focus (a Save As chooser may take it). Repeat Save As, Open, New, Close,
Export, Preferences and zoom/view shortcuts. Ctrl+A/C/V/X and draft Undo/Redo stay in the field;
clean-number history keeps its existing document route. On macOS Cmd+S uses the native menu
exactly once with a clean field; a dirty typed draft commits first and the page saves exactly once.
With a dirty draft, Save As/Export include the value and Ctrl+Tab commits to the original tab
before switching. From a held checkbox/slider on macOS, Cmd+= zooms, Ctrl+Tab switches tabs,
and Cmd+W closes the document tab. Hover the disabled number box itself:
its real wrapper shows not-allowed, even before the palette becomes key; no title means no tooltip.
Foreground after editing: type ahead in the Text size select, dismiss its popup, then press
Escape again with the select closed. Press M immediately: the document must receive it. Repeat
on macOS and Windows by opening the list with a pointer, and with Space/Alt+Down where supported:
the first Escape only dismisses the list, typing 18 and Arrow Down still act on the select,
and a further Escape hands the keyboard back to the document.
Tab out of the palette and a control finishing with no palette destination, on both platforms.
Tab/click between palette controls keeps their keyboard lease. Switching apps, clicking another
palette, or opening a native color/select chooser must never pull focus back to the document.
Foreground after dragging: on Windows drag the Text toolbar by its grip column and background, release,
then immediately press M. The document receives it and the toolbar stays where dropped. Repeat
a press with no movement and a drag while a keyboard lease is held: dragging ends any lease,
and the document has the keyboard afterwards. Switching apps during the gesture must not steal
focus. On macOS verify dragging still leaves the document key.
Nested palette scrollbars: in Object Settings, drag the panel's vertical thumb and press its track,
then on a tall palette that scrolls as a whole on a short display; contents scroll without moving the
palette. Repeat with pointer and mouse input on Windows/WebView2 and both macOS builds (System
Settings scroll bars both automatic/overlay and always shown), at mixed display scales. The grip
column and palette background still move the window. The one exception is the own box of an
element that is showing a scrollbar (it scrolls and its content overflows): a press anywhere on it,
including its blank area beside or below the contents, stays with the webview and does not drag,
since a macOS overlay scrollbar cannot be told apart from that area. Presses on non-interactive
descendants and rows inside it, and on a scroller whose content fits, still drag; buttons, inputs,
selects and links never drag. A tall vertical floating tool
palette (e.g. Structure) on a short display scrolls with hidden scrollbars, so pressing its blank
background still drags the window on both platforms. With Target bond length holding the keyboard,
press the panel's scrollbar: the lease ends without a drag, and after release M reaches the
document.
Drag the palette background (including a press without movement), close it on pointerdown, switch
apps, and click the canvas or another window: no guard may remain. With a loading/unresponsive
palette page, editing hotkeys must recover after about one second. Rapidly click a button then a
number box while native IPC is delayed: the old button release must not clear the new click.
Hold Shift across a palette click and release it: document modifier state must not stay latched.
Double- and triple-click a number box, then type 3, Delete and Backspace: the box keeps focus and
the drawing never changes. With another app in front, clicking a palette field does NOT bring
ChemDraft forward or take its keys, by design: floating palettes never yank focus from another app.
Click the drawing first, then the field to edit it.
While typing 30, the field shows 30 and applies on Return; three list-pasted molecules show one Target bond length, not Mixed.
Type 30 in Target bond length and Tab to its slider: exactly one edit applies 30, and releasing Tab
or leaving the slider keeps 30. Tab out of an untouched Mixed field: no edit. The first spinner
click on an unfocused field steps once; holding ArrowUp or the spinner increases each tick without
duplicate undo entries or backward jumps as delayed snapshots arrive, and blur adds no edit.
Arrows/spinners leave Mixed alone until typing or moving its slider. Pointer drag/click on the
slider applies changed values. Clicking a checkbox,
slider or select takes the keyboard on both platforms; Delete, Backspace, arrows, Home/End and
PageUp/PageDown never reach the drawing. Slider arrows apply each changed value once on release.
Repeat a checkbox click, click checkbox A then B, and click a number then its slider:
each clicked control keeps focus and Delete/Backspace stay off the drawing, even when WebKit's
click default briefly leaves focus on the page body.
Selects retain native type-ahead; Escape dismisses an open popup, and Escape with the popup
closed returns the keyboard to the document, as it does in other controls. Enabled tool/command
buttons never borrow it; disabled controls use the palette shell as their typing sink.
Cmd/Ctrl+Z still reaches document history from non-text controls; tool hotkeys still work from
checkboxes, sliders and color controls. A focused number follows undo immediately unless it holds typed, uncommitted
text. Focus Target bond length at 22, step ArrowUp three times to 23.5, then press real Cmd/Ctrl+Z
inside the box: the document undoes once and the focused box shows 23. Choose Edit > Undo from
the menu to reach 22.5, then Edit > Redo to return to 23: the box refreshes immediately, and Tab
adds no edit. Repeat with a main-window text input left focused before activating the palette.
Redo with Cmd+Shift+Z on macOS and Ctrl+Shift+Z / Ctrl+Y on Windows, and repeat after spinner
clicks. An untouched number
also forwards history. Type an uncommitted value: keyboard and menu undo/redo now edit only its
text. Retype an exactly equal model value and Tab or Enter: no undo entry; type a different value:
exactly one entry. With molecules selected, typing the value already shown adds no undo entry, even when the selected
molecules differ by less than 0.01 px (they show one value); type a different value to set them all.
Step to 22.5, start typing 22.5, and change
the document's value elsewhere to 40: committing the draft must apply 22.5 once again.
Click Bond color, Label color, Atom label background color, Custom ring fill color and Ring
effect color: each opens its native picker on both platforms (the Windows palette may activate
for it). Leave it open through palette snapshots; clicking the canvas dismisses it without
changing the drawing. Open the color popover, type a hex shorthand and press Enter: the color
commits once and shortcuts return. Keep two palettes open, edit a field in each in turn, and switch
apps: their leases stay independent and the first palette can acquire focus again.
Color transaction regression (macOS and Windows): select a molecule, pick blue in Bond color's
native chooser and close it, draw a new bond, then pick green and close the chooser again. The
bond must remain and the new color must apply to the current target. Undo green, then the bond,
then blue as separate steps; cancelling the green pick must also preserve the bond and blue.
Repeat with Label color, Atom label background color, Custom ring fill color, Ring effect color,
and the color popover's system picker. A pick commits when the chooser sends change, even without
input blur; moving focus afterwards adds no duplicate undo step. If the chooser stays open during
a canvas edit, that edit must end the earlier preview, so a later commit/cancel cannot erase it.
Use real mouse/keyboard events for the native chooser and its color grid, and separately for
the application's color-grid popover (synthetic input/change pairs do not cover WebKit's event
order). Select Blueberry in macOS Colors: the drawing and well must agree before and after closing
the panel. Repeat for an art object's fill/stroke. A grid swatch must apply on its first click.
One Undo restores the previous color; the next Undo removes the preceding drawing edit, never
a second color entry. Repeat on Windows with its actual native chooser and both grids.
For a focus trace, directly launch this worktree's binary from a terminal using the existing
`--chemdraft-agent-bridge` switch (or `CHEMDRAFT_AGENT_BRIDGE=1`). Save stderr's `[palette-focus]`
lines while opening Text size by pointer, pressing Escape, typing 18, then pressing Escape again.
The first Escape must leave type-ahead/arrows in the select; the second returns tool keys to the
document. Repeat with Tab, a click elsewhere, and switching apps while the list is open: those
must end the select interaction without pulling focus from the destination. The trace includes
window activation/deactivation, lease requests/results, pending-click set/clear and hand-back
decisions. A release with `returnFocus=true` immediately after the first Escape identifies page
handling; an earlier `activation ... active=false reason=window` identifies native key loss.
Repeat without the bridge switch/environment setting and confirm there are no `[palette-focus]`
lines. Neither diagnostic mode nor synthetic bridge events replace the real-event pass.
Text commit clicks (macOS and Windows): edit a text object with Bond or Select restored, then click empty canvas or an existing atom; that click commits only, preserves bonds and selection, and focuses SECTION.canvas-region for shortcuts; the next click works normally. Repeat Enter/Escape/Tab, toolbar actions, double-click editing, and IME composition (no mid-composition commit).
With nothing focused, press Shift+F10: the app menu opens, never the browser menu, and mouse and keyboard input keep working.
On Windows, right-click and press Shift+F10 in text fields (including textareas) in the document,
dialogs, plugin panels, Preferences, and color popovers: no browser menu appears and real mouse,
typing, and Tab input keep working. Ctrl+X/C/V/A still work in text fields. Repeat right-click on
palettes, tooltips, and the 3D debugger; app menus and subsequent input must keep working.

## Unspecified E/Z (macOS and Windows)

Paste `CC=CC`, then a list containing two copies of it.
Each stereogenic double bond keeps unspecified E/Z, shows a small (!) beside its midpoint without
covering the bond or labels, and its hover text reads exactly "E/Z was not specified for this double
bond. Confirm the geometry by redrawing the bond or choosing 'Use drawn geometry'." The paste status
reads "E/Z was not specified for N double bond(s) in the pasted structure. Confirm the geometry."
with N = 1 for the single paste and N = 2 for the list. Repeat with plain text, chemical MIME
clipboard text, and native Paste. `C/C=C/C` keeps E and shows no notice; `CC=O` and `CC=C(C)C` have no flag.
Select a double bond in the floating inspector: E/Z unspecified and Use drawn geometry (E)/(Z)
each make one labeled Undo entry, keep the bond selected, and survive Undo/Redo and save/reopen.
Verify the drawn geometry label with both E and Z drawings and unequal CIP priorities. Carbonyls,
symmetric ends and small rings disable E/Z unspecified with a specific reason. Reapply double order
with the bond tool or hovered-bond shortcut: the (!) disappears and the bond becomes geometry-defined.
Move atoms, rotate and restyle first: these keep the flag and badge. SVG, PDF, CDXML exports and
browser/system print preview contain no badge or hover text.

With a real mouse, click the (!) badge with nothing selected, then with its bond selected and a
resize handle overlapping the badge: the badge receives the click, no resize starts, and the
popover stays open without a document/canvas blur. Repeat cold and warm opens. Focus the canvas,
Tab to the badge, and press Enter or Space: this keyboard open focuses the first enabled action.
A small native popover anchors below it, showing “E/Z not specified”,
the geometry explanation, both geometry choices (correct E/Z labels), and Keep unspecified.
Confirm and flip each record exactly one labeled Undo entry, retain bond selection, and Undo/Redo
restore geometry and the badge. Flip moves only one end's substituents; test unequal CIP priorities,
nearby stereocenters, conjugated bonds and charged/isotopic substituents. Keep unspecified, Escape
and click-away change no document/history, close, and return focus to the canvas. Repeat click-away
from a floating toolbar and keyboard Tab/Shift+Tab within the popover.
Right-click an open bond: “Mark E/Z as unspecified” is absent. On a non-stereogenic double bond it
remains disabled with its reason. The inspector retains its previous behavior.
Scroll, pan or zoom the canvas and move or resize the document between monitors at 100% and
150%/200% scaling (including negative monitor coordinates): the popover closes. Reopen it at the
badge; mouse opens and their action buttons preserve document focus, have no taskbar entry on
Windows, and close when switching tabs/documents. Click elsewhere in the document or press Escape
while the popover has never had focus: it must still close. Alternate keyboard and mouse opens to
check that the reused window resets its focus mode. Open the Art color picker afterwards and type
in its hex/RGB inputs: those shared-popover inputs still accept keyboard focus.
Check print and SVG/PDF/CDXML again with the popover open: neither badge nor popover is included.
Dismiss during the first cold open, then immediately reopen from a badge. Only the newest request
may appear or act; an older create/reveal finishing late must not hide it. Change the selection or
switch tabs while it opens and verify that a late action cannot affect the new selection/document.
Ring bonds refuse the flip with a reason. If retained isotope/radical properties cannot be mapped
through a label expansion, both geometry choices refuse rather than discarding those properties.

## Interactive 3D availability (macOS, Windows and Linux)

- In an aarch64 Linux build (the one target that leaves Interactive 3D out): Interactive 3D
  Workspace is absent from the Structure menu, from every toolbar (Main and Structure), from
  Customize Toolbars and the Main toolbar's Customize gallery, and from the palette flyouts. There
  is no greyed-out copy anywhere, and no empty separator at the end of the Structure menu. Spin 3D
  is still on its toolbar and works. A saved toolbar layout that holds Interactive 3D keeps it: in
  any other build the button is back in the same spot.
- In every other build (macOS, Windows, x86_64 Linux), Interactive 3D runs on the built-in
  WebAssembly module: it shows in the Structure menu and on its toolbar, enabled, and opens on a
  selected molecule.

## Spin 3D (macOS and Windows)

Paste `c1ccccc1.CC(C)(C)C.OCCO` as one native molecule object; with RDKit and the OCL fallback,
check that all three fragments open apart in their drawn arrangement, stay spatially separate while
rotating, and remain apart after flatten, save/reopen and Spin again; Copy As SMILES and formula
must stay unchanged.

On macOS, Windows and Linux, open Spin 3D on a molecule, then click Clean Up Structure 2D on the
Main toolbar while the overlay is still up. Click outside the molecule: the status bar says the
drawing changed, the 3D overlay closes, and the cleaned-up drawing stays. Do it again, but this time
click Spin 3D a second time instead of clicking outside: Spin 3D starts over on the cleaned-up
molecule (no "already active" message), and a click outside flattens it.

Marks follow their own atom (1.2.3 blocker). Paste aspirin `CC(=O)Oc1ccccc1C(=O)O`, hover the
carboxylic acid OH oxygen and press `-`; repeat on fresh copies with a radical dot, a lone pair and
a radical anion (RDKit cannot verify a singly bonded O•−, so Spin 3D and the 3D rotations may refuse
that one with a message: a refusal is fine, a misplaced mark is not). For each, run Spin 3D twice:
once with the molecule and its mark selected, once with only the molecule selected (click the
molecule, not the mark). The moment the overlay opens, before any drag, the mark sits beside the
carboxylate O, never beside the ester O or on a bond, and stays beside it, with its selection box
when it is selected, through a long drag in several directions; no box is left behind at the old
spot. Click outside: it is committed where the overlay drew it. Then check it is still beside that O
after typed X, Y and Z rotations of the stored model, after Interactive 3D (tug the O, click
outside), after 3D Clean Up, in a transparent PNG/TIFF and an SVG export, and after Save As, close
and reopen. Throughout, each variant's chemistry stays its own: Copy As SMILES and the formula stay
exactly what they were right after its mark was placed (for the `-` charge, `...C(=O)[O-]`; the
radical dot, lone pair and radical anion each keep whatever their own copy gave then, never another
variant's), dragging the carboxylate O still pulls the mark, and one Undo after any of these restores the drawing and the
mark exactly as before.

Marks keep off other molecules and off labels. Draw a second molecule (ethane, and separately
methylamine `CN`) right where the aspirin's `-` will land after a Spin 3D of the first: during the
drag and after the click outside, the `-` never sits on the other molecule's atoms, bonds or its
`NH2`/`H2N` letters; it turns to a free side of its own O at the same distance, and the other
molecule does not move. Draw methylammonium (`CN`, `+` on the N, drawn `H3N` with the `+` at its
lower right) and Spin 3D it half a turn about the vertical: it is committed as `NH3`, and the `+`
is not left on the `H3`. A `2+` (or `3-`) mark, drawn larger, is carried clear of bonds by its larger
circle. A molecule turned on the page (rotation not 0, for example from a turned import or group)
with a `-` on it: during Spin 3D the `-` is painted where the click outside stores it, turned with
the molecule (the overlay itself still draws the projection unturned, so mid-spin the mark may sit
apart from the drawn atom; after release the mark is beside its atom and the molecule is still
turned). Copy As SMILES never changes.

## Automatic plugin update notices (macOS and Windows)

On both platforms, launch with an installed official plugin and a check due (no successful plugin
check within 24 hours). After the catalog is ready, wait 15 seconds: startup and drawing stay usable;
no modal opens. With an update available, Plugins gains exactly one **Plugin Updates Available (N)…**
item. Open it: the existing Plugin Manager shows cached versions and Update buttons without another
Check. Close/reopen it, change tools, and open floating palettes and panels: menus remain usable;
Windows attaches the menu only to the document window and never crashes during the menu change.
Update must still download for review and require explicit confirmation; checking alone installs nothing.

On macOS and Windows, check an incompatible release with no usable fallback: an older host sees
**Needs ChemDraft &lt;Min-App&gt; or later** (or **Needs a newer ChemDraft** without Min-App); a host
newer than the supported API sees **Not yet available for this ChemDraft version**. There is no
**Review update…**, download or automatic announcement. An installed version equal to or newer
than the latest release still says **Up to date**. With fallback releases, both fresh installs and
installed-plugin updates choose the newest marked compatible version (updates must be newer than
installed), then unknown compatibility only if no usable marked candidate exists. Skip drafts,
prereleases and candidates with malformed/missing assets; fresh-install review explains the choice.
No installed plugin changes until installation is confirmed.

Simulate GitHub HTTP 403 with `x-ratelimit-remaining: 0`, HTTP 429, offline/network failure and a
metadata timeout. An unavailable release list falls back to the latest version with the install
gate still enforced; unavailable latest metadata preserves existing offers. User-initiated
**Check for updates** shows **Couldn't reach GitHub to check for plugin updates. Try again later.**
**Install from the catalog** shows **Couldn't reach GitHub to download the plugin. Try again later.**
Verify both messages inline, including a successful fallback after a release-list outage. Background automatic checks stay silent. Verify the log names
`api.github.com` and the error kind, including an allowlist denial. With two installed plugins,
one successful check must not refresh the timestamp of an offer retained after the other check's outage.
No error dialog, repeated network diagnosis or retry loop appears. A later manual
check remains usable, and automatic checks stay bounded to their daily interval.

Restart within the day: no automatic request or repeated status notice. At the next due check,
the same version stays quiet; a new version gets one status-line notice. Disable **Check for plugin
updates automatically** in Preferences before the delay expires: no automatic request occurs, while
manual Check works. Re-enable it and verify the daily limit. Repeat offline: automatic failures
produce logs without alerts or status errors, do not advance the successful-check timestamp, and a
manual Check still reports failures. Also launch without official plugins and use the web preview:
neither makes an automatic request. Include a long-running session across the daily interval.

- **Plugin Manager, plugin that cannot load (macOS and Windows):** launch with an installed plugin that cannot load (for example one that needs a newer plugin API): Plugin Manager lists it with **Could not load:** and the reason, and no toggle; **Uninstall** removes it, a bundled plugin with the same id stays enabled, and the same id then installs again.

## Plugin 3D chemistry (macOS and Windows)

With a plugin that declares `chemistry.compute`, embed a two-component complex, arrange and minimize
it with interfragment forces, then flatten and insert it. The components must not interpenetrate,
flattening must retain stereochemistry, and one Undo must remove the insertion. Confirm Spin 3D is
unchanged.

Ring-fill labels: fill every ring of pyridinium, CBPQT4+ and 1,3,5-oxathiazinane with light blue
(25%), solid blue and a vivid alternating palette (90%). Check N+, NH, O and S: each fill reaches
every bond, and each label sits straight on the fill with no outline (no white glyph outline, box or
halo), every bond ending a small gap before its letters, at shared-ring nitrogens too. Repeat with
linear/radial gradients, shadow/glow/sketch, explicit label background colors (each draws an outline
of its own colour around the letters) and transparent backgrounds. Compare canvas, PNG, SVG and PDF
on both hosts.

Label bond ends and charge signs (macOS and Windows): draw nitrobenzene in the default style and in
ACS 1996 and turn it in 45-degree steps; also open a CDXML nitrobenzene whose labels carry only a text
position (no label BoundingBox), so each label sits off its atom, flat and as a rotated 3D projection.
At every angle no bond runs under a letter or a charge sign, every sign keeps a small gap from every
bond line and never sits on a bond, and a sign whose usual upper-right place is taken moves to another
corner (moved a little where that clears it). A sign stays in its usual place beside the letter's upper
right whenever its ink there keeps at least half a line width from each of its own atom's bonds (and the
full bond gap from other atoms' bonds): in ACS 1996, with the N's bonds to the =O at -24 degrees, the O-
at 96 and the ring at -144, the N's "+" sits beside the N's upper right, not lifted above it. Click each moved sign: it selects its atom,
and its old place selects nothing. Spin it in Spin 3D and release: the signs stay where the overlay
showed them. Export SVG, PNG and PDF and compare each with the canvas. At every angle both lines of the
N=O and the N-O- line stay clearly drawn (at least max(3 pt, 20% of the bond length), or, where the letters crowd
it, everything between them but half a line width at each end), never a dash or a dot, and the N's "+"
never sits on any of its bonds, the C-N included (turn it to 210 degrees). Repeat with a sulfonate,
methyl azide (N=N+=N-) and Ca2+ bonded to a carbon at 0, 30 and 60 degrees. Draw a sulfonate whose O-
carries an Ag+ by a dashed (dative) bond, turn it in 45-degree steps in both styles: the dashed bond
always shows at least three whole dashes and no cut one, in the canvas and in SVG, PNG and PDF.

Ring corners and chain bends (macOS and Windows): draw benzene, cyclopentane and a zigzag chain in the
default style and in ACS 1996, export PNG at the largest scale and SVG, and zoom the canvas to its
maximum. Every corner of an unlabelled carbon is a clean point (or a short flat bevel at very sharp
bends) where the lines' outer edges meet: no round knob past the edges, no notch, no light seam between
the lines. Wedge and hashed bonds, ring double bonds' inner lines and bonds ending at labels keep their
ends. Check a branch point (isobutane, neopentane) the same way. Set the bond line cap to round, then
square, and look again: round corners stay round with no knob past them, square ones come to a point.
Spin a chain in Spin 3D and release on a tilted pose, so the bonds' widths differ: no join ink stands
past the thinner line at any bend.

Document window placement (macOS and Windows): move/resize, quit, and relaunch; the window must
reopen where it was left, without flashing at the OS cascade position. With no saved frame it
centers. Record a normal frame, maximize, quit while maximized, then relaunch: it must come back
maximized, and un-maximizing must return to the recorded pre-maximize frame. Repeat with the saved
normal frame on a disconnected display: relaunch must center then maximize, without a cascade flash.
On Windows repeat with top/left taskbars and different display scales. On macOS also repeat fullscreen
and Dock reopen. Cold-open a file from Finder/Explorer, relaunch after an update, and open another
file/launch again while running: the main window must appear, preserving its live frame and maximized
state when already visible. Repeat with session recovery and crash-report consent pending.

Nested plugin workers (packaged macOS and Windows builds): install the NMR Shift Predictor package,
select a molecule, and invoke prediction from real menu input. On Windows/WebView2, confirm the
entry bootstrap loads with the unchanged installed-plugin CSP, the nested module imports from its
real `http://tauri.localhost/installed-plugins/…` URL, its reference JSON resolves relative to that
module, and prediction answers without `ERR_ABORTED` or `NMR_PROVIDER_FAILURE`. Repeat after
disable/re-enable and uninstall/reinstall. Exercise nested worker `postMessage`, replies, name,
credentials, error listeners, and termination; confirm blob URLs are released after module startup
and on load failure. Probe external fetch/module imports: the installed worker and its blob child
must still be blocked by CSP without host permission. On macOS, confirm the entry and nested
worker still load directly from `tauri://localhost` with working prediction. In a Windows web
preview, confirm construction remains native; classic and cross-origin calls must remain unchanged.

Request tools: perform each check in packaged builds on macOS Apple silicon and Intel (WKWebView)
and Windows x64 (WebView2). Record the build, platform, probe results and any errors.

- Install [Request Tools Probe](../examples/plugins/request-tools-probe/README.md) through
  **Plugins > Add or Remove Plugins… > Add plugin from package…**. Check that the nine **Probe**
  commands appear in **Plugins**. The API 0.1.26 worker opts in to request capabilities, tool
  calls and document-change delivery.
- Package the [Request Tools Legacy Fixture](../examples/plugins/request-tools-legacy-fixture/README.md)
  with `pnpm plugin:package -- examples/plugins/request-tools-legacy-fixture` and install its ZIP
  with the adjacent `.sha256` file. Verify that **Legacy Fixture: Read active document** and
  **Legacy Fixture: Read selection** report the current document and selection.
  **Legacy Fixture: Attempt to start request** should report `unsupported`. Switch tabs and run
  **Legacy Fixture: Show document-change events**. The report should show zero received events.
- In tab A, click **Plugins > Probe: Read pinned document**. When the report says **Switch tab now**,
  click distinct tab B. Verify that the report shows A's document and captured selection.
- In tab A, click **Plugins > Probe: Insert text and molecule**, then switch to B when prompted.
  Verify B is unchanged, then switch back to A and check that both insertions appear and are selected there. **Edit > Undo** restores the
  exact original state in one step. **Edit > Redo** restores the result without another prompt.
- Select one object and leave a text object unselected. Click **Plugins > Probe: Attempt out-of-scope edit**.
  Expect a `scope` refusal, unchanged documents and no new history entry.
- Click **Plugins > Probe: Request page space**, then **Ask for page space** in the panel. Use a fresh
  request for each answer. **Keep Page Size** preserves the page
  dimensions and requested positions; **Enlarge** fits the content and includes any page translation
  in the single undo entry. Undo and redo restore the exact page and object states. Dismiss the prompt: it acts as **Keep Page Size** and inserts at the requested position. Undo it.
  In a fresh request, leave the prompt unanswered for five minutes: expect `unanswered` and no write
  or history entry.
- Repeat **Probe: Request page space** and click **Ask and end after 10 seconds**. Leave the prompt
  open past the timer, then answer it if it remains visible. Verify the report says `PASSED`, no write or history entry appears, and
  the request and its session ended.
- Use **Plugins > Probe: Print active-document events** before and after a tab switch, opening a
  file into a pristine tab, and closing a tab. Verify that
  keys identify the current document instance (or null when none is active), sequences increase, and
  an edit within one instance does not generate a change. Closing or replacing the pinned document
  ends its request and session.
- Click **Plugins > Probe: Open tool session**. Verify that the panel lists `get_document` and
  `get_selection`. Inspect listeners with `lsof -iTCP -sTCP:LISTEN` on macOS or `netstat -ano` on
  Windows and verify that the server listens on 127.0.0.1 only. Click **Plugins > Probe: End request**
  and verify the listener disappears when the probe owns the only session. With a host-authorized
  client, check separately that the tools return the pinned context after switching tabs and fail
  after the request ends.
- Select a text object or molecule and click **Plugins > Probe: Measure selection**. Inspect the
  reported ink bounds and document units.
- Click **Plugins > Probe: Render selection PNG** with the same selection. Verify that the panel
  displays the 400 × 300 PNG of the measured region.
- Run **Probe: Open tool session** and disable the probe in **Plugins > Add or Remove Plugins…**.
  Verify that its commands and listener disappear. Switch tabs and re-enable the probe. Verify
  that **Probe: Print active-document events** shows a fresh worker log. With a host-authorized
  client, verify separately that subsequent calls to the original session fail.

Plugin panel focus (both macOS and Windows): open/re-show a panel from Analyze or a plugin command;
click a panel button, heading, chart, empty area and title/drag area, hover its controls and scroll.
Buttons must run exactly once and hover feedback must work; after each ordinary click the drawing
must have keyboard focus. On Windows at 200%, repeat with the Mass Analysis heading, table cell,
value text, empty content, and title bar (press/release without moving, then drag). Use a 15 ms
GetForegroundWindow logger alongside a Main toolbar button as the control: a transient panel
foreground interval is allowed, but it must hand back to the document promptly after release,
without a document click. Press a drawing-tool shortcut immediately after each click; foreground
ownership alone is insufficient if keyboard focus remains in the panel's WebView2 child.
Click a panel text/number field, textarea, select or
editable text, type/change its value, then press Escape: the panel stays open and a drawing-tool
shortcut works again. Single-line Enter commits and returns focus; multiline Enter stays in the
field. Tab between inputs, then Tab out of the last (and Shift+Tab out of the first), and click back
on the document while editing: keyboard focus returns to the drawing. Move/resize and close a panel
(including the native close shortcut): ownership, shadow, no taskbar entry and plugin close notification
remain intact. On Windows 10 and 11 at 100%, 150%, and 200%, resize from every edge and corner,
also on a second monitor at a different scale. Measure the top target against
`GetSystemMetricsForDpi(SM_CYSIZEFRAME, GetDpiForWindow(panel))` plus
`GetSystemMetricsForDpi(SM_CXPADDEDBORDER, GetDpiForWindow(panel))`: the entire physical-pixel
band from the outer window top must resize, including its last row and both top corners,
with no gap where Tauri's original SM_CYFRAME overlay ended. Check the appropriate vertical
or diagonal resize cursor. Immediately below that band, in the client title strip (including
below the wider corner targets), title text must receive its trusted DOM pointerdown and
move the window rather than resize it; the native left/right border still resizes sideways.
Windows 10 must never show a native caption above the DOM title.
The panel must
have a single frame like the toolbars, content reaching its edge, and no white inset or black
left/right/bottom bands during or after resizing. Repeat after hide/show, live resize, and moving between
100%, 150% and 200% DPI monitors (including monitors above/left of the primary). Confirm WebView2
still paints beneath the enlarged top input band without a blank margin. Re-measure the top
target and check the first draggable row after each DPI transition; if maximized, no edge
may resize, and restoring must recover the current-DPI band. Confirm WebView2
buttons still receive exactly one trusted pointerdown/click and return keyboard focus, and
text/content is not clipped. Repeat ordinary content clicks after ending an input
lease; test right/middle presses too. Hover and wheel alone must not trigger a focus hand-back.
On Windows, rapidly click ordinary content then an input while the first hand-back IPC is delayed:
typing must stay in the input after the old request completes. Repeat with report-text selection.
Activate a panel button with Enter/Space (no pointerdown): its action runs once without queuing
a pointer hand-back or ending an existing text-selection lease.
During an input/text-selection lease, press a resize border without moving: drawing shortcuts resume.
In both inline and Full size spectra, change frequency/comparison selects, then Escape/Enter/Tab out;
replace the report while a select is focused and confirm drawing shortcuts work again. Without making
the panel key, hover peaks/atoms to check linked highlighting and pan across peak hit areas (and out
of the spectrum while captured): panning must continue until release. Programmatic `input.focus()`
and dispatched pointer events must not start a keyboard lease. In Full size, focus a select and
press Escape: the first closes only the overlay, preserving the report window. Drag-select report
text and double/triple click a word/paragraph, then Cmd/Ctrl+C: paste into another app and confirm
the report selection was copied. On Windows at 200%, log window blur/focus around pointerup
and double-click: the activation's transient blur/focus must not clear the selected range,
including when native acquisition replies before or after the blur and WebView2 focus recovery
takes more than 32 ms (repeat with 100 ms and 1 s delays). Repeat for input typing and a select;
then click the document or another app while acquisition is pending and after it settles.
Log the generation-tagged native chemdraft://plugin-panel-focus events: a genuine native
deactivation must end the lease even if a delayed success reply or DOM focus arrives afterward.
The selection must clear immediately on that event; it must survive DOM blur alone.
While the first input acquisition is delayed, click that input again and then click the document.
The first native deactivation (or failed acquisition) must cancel the queued retry, with no focus
stolen back. Repeat with the retry already pending when the first generation's loss arrives.
After drag-selecting report text and copying it, press Right or Down, then M: the selection
must clear and drawing shortcuts must resume even on WebView2, without scrolling the report.
Repeat with Home/End/PageUp/PageDown, letters, digits, Tab, Enter and Space as the release key.
Cmd/Ctrl+C, Cmd/Ctrl+A, Shift+arrow/Home/End and bare modifier keys must keep the selection lease;
arrows in an editable input must keep its input lease. Check on macOS and Windows.
Moving the range outside report text must also end the lease.
Reload a panel webview using developer tools after several input leases; a fresh input click must
still acquire focus. Repeat with an old acquisition pending at reload. Inject a native resize-hook
installation failure: opening must report the error and leave no live panel window.
A plain text click keeps drawing shortcuts active. With text
selected, Escape or a click elsewhere in the panel/document clears selection and returns drawing
shortcuts; report replacement must also end the lease. Script-created ranges and synthetic drags
must not start a lease. On both platforms, with another app frontmost, click an exposed panel input
or select text, and also switch apps before a delayed focus request executes: ChemDraft must never
activate or come to the front. On Windows repeat with a non-client edge/corner press/resize while
the other app is foreground; it must stay foreground and receive no phantom Alt keystroke.
Also repeat ordinary content/title clicks and switch apps between pointer release and IPC delivery;
the guarded hand-back must not raise ChemDraft. With two panels open, a delayed hand-back from
one must not interrupt an input lease in the other.
After a background request returns false, the input/selection lease must end immediately even
without any DOM blur. Close the foreground application so Windows activates the idle panel:
drawing shortcuts must work, with no stale lease suppressing hand-back. Then activate the document
and click the same input again: typing works. Repeat while rapidly ending one lease and acquiring
another: an ended lease's deactivation must never clear an independent new input/selection lease.
An obsolete generation must likewise not clear a newer acquisition that has already settled.
On Windows, put File Explorer (then another application) in front and close it without clicking
ChemDraft. If Windows activates an idle panel, the document must promptly receive keyboard focus
and the next drawing shortcut. Repeat with two panels; another panel's input lease must not be
interrupted. Repeat with delayed activation notification/hand-back while clicking an input or
selecting text: an active or pending lease must supersede that hand-back. Switching to a third
application before delivery must not bring ChemDraft forward.

Drawing-tool surfaces added since: each reaction-arrow kind by click and by drag (heads render per
kind, resize handles work, rotate and flip move the arrow itself and not just its frame), both
bracket kinds placed and resized, dagger and submenu symbol stamps, atom labels through `tool.atom`,
chains dragged off an existing atom (a ring atom and a chain's end atom, with the chain growing
along the whole drag, not stopping at the one carbon placed on press) and off empty canvas
including against a page edge, reaction and art arrows drawn starting on top of a molecule
(the arrow stretches with the drag rather than landing at its default length), a long chain
(about 200 carbons) dragged on empty canvas and off an aromatic ring that stays responsive for the
whole drag and has its SMILES after release, through undo/redo and save/reopen, formula text
applied to a typed formula, one undo entry per gesture, and SVG export parity with the canvas for
arrows, brackets, and orbitals.

Toolbar and arrow surfaces added since: the curated arrow flyout (bold, dashed, curved 90/180, both
fishhooks, no-reaction) opened cold, warm, and after a long idle — the first press of a session must
place the popout under its button, not offset from the screen origin; the selection-aware Main style
widget in all four variants (text, molecule, arrow, shape) including its no-reaction ✗-size select,
with a gesture canceled mid-press (the layout must not freeze on the previous selection); Shift-hover
transform boxes on arrows — the box latches to the first arrow for the whole hold, its rotate, 3D
rotate, and resize handles all work under the arrow tools, and dismissal leaves no ghost pixels;
arrowhead resizing on a scaled equilibrium (the head must land at the pointer, and an untouched shaft
handle must not move the shaft); "Set as Default Arrow Style" captured from a dashed arrow made solid;
tooltips on a palette dragged to a second monitor; and toolbars restored after being left off-screen
or on a since-detached display.

Keybinding and molecule-editing surfaces added since: the Chain tools flyout (Chain / Flexible
Chain) opened cold and warm, with a flexible-chain drag that turns corners both free and
atom-anchored while a straight drag still reproduces the straight planner exactly; the numeric
hover hotkeys (rings 3–0 attach/fuse over atoms and bonds, wedge/hash
sprouts 4/5, carbonyl 2, gem-dimethyl 9, the 0-key cyclic bond closing a ring), `g` over an atom or bond
for cyclopropyl or fused cyclopropane, `u` over a bond for fused cyclobutane, and `.` over an atom
for a radical; each edit undoes in one step. `v` mirrors `g`. Check these on both platforms — `e`
over an atom applies the Et nickname, while `e` over empty canvas with nothing selected arms the
arrow tool; charge stacking
by hotkey and by the charge tool up to ±9 and back down to mark removal;
hover an atom of a selected and an unselected ring and press + (Shift+= and numpad +) and then -; a PHYSICAL main-keyboard Shift+= must be pressed by a person, because automation tools inject "=" with code NumpadEqual and do not prove the physical path; holding the pointer still after Shift raises the rotation handles: each charges that atom; with nothing hovered (including after moving off the canvas) and no atom selected, + and - do nothing (the charge tools have no default key), while with one atom selected and nothing hovered, + and - charge the selected atom (as a literal + did before);
with **Direct electron-mark editing** off (the default), check radical/lone-pair painted-ink-only picking over
atoms, bonds and filled rings, repeated radical/lone-pair tool placement on existing ink, and
absence of mark resize/rotation handles.
With the Lone Pair tool, click an atom to auto-place in its largest free gap; repeat for a second pair.
Press an atom and drag: check the live tangent pair follows in 15° steps; hold Alt/Option for a free angle.
Release once, then Undo/Redo once to remove/restore the exact pair; confirm molecular identity is unchanged.
Escape, pointer cancellation or lost capture during placement must remove the preview without an Undo entry.
Enable the preference live, then drag circled/plain
charges, radical ions, radical dots and lone pairs from blank corners of their rotated frames
with Select and electron tools; check overlap picking and no duplicates. Resize with corners,
rotate with handles and typed entry, and check one labeled Undo/Redo per gesture. Adjust Art
toolbar Size (8–108 px) and Thickness (0.5–5.5 px) in either mode; check preview, cancellation,
labeled Undo/Redo, save/reopen and custom appearance after disabling the preference. Check all
eight variants plus multi-charges at 18, 60 and 108 px and thickness extremes: default marks
with the preference off match the previous rendering, while custom/scaled lone-pair dots and
radical-ion dot/sign geometry remain separated. Compare canvas, SVG and PDF; CDXML must warn by
mark ID that annotation position, size, thickness and rotation remain in the native payload only.
Check charge/radical counts, formula and canonical SMILES before and after appearance-only edits.
With each direct-editing preference setting on macOS and Windows, drag a floating + to 20 px above
Boc-glycine's carbonyl O: no target highlight, "Moved electron mark", O neutral and mark floating.
Select All, click blank canvas, insert text, change mark appearance, and save/reopen the native file:
the binding, atom charges, formula and SMILES must stay unchanged. Repeat at 8 px: highlight O,
attach with a status naming its charge change, and retain that binding through the same operations.
For O–C–C–N in frame (100,100,100,20), rotation 180°, drop + at (200,110): both highlight and
commit target O, leaving N neutral. Repeat unrotated at (100,110), and check exact Undo/Redo.
Move marks within the original atom's radius, onto nearby/far atoms and into empty space; charge
moves retain the previous nearest-atom reassociation, while radical/lone-pair moves keep sticky
anchors until out of range or unsupported. In a crowded placement, a general charge transform
can reset its sticky anchor and reassign it even with a stationary center; retain and record this
existing behavior pending the owner's policy choice. The owner has not yet chosen whether chemistry changes
from moves should be kept, warned about or forbidden. Repeat native pointer capture, palette focus
and these checks in macOS and Windows; DOM tests do not establish native interaction results.
Also exercise the Clear/Restore
Warnings context menu under whole-molecule and partial selections; element-symbol text converting
to a naked atom on every edit-ending gesture (Escape, click-away, tool switch), and Delete
stripping a labeled atom back to skeleton carbon before the second press deletes it; a bond
dragged onto another molecule object's atom merging the two objects into one; magnetic
canonical-geometry snap during atom drags, partial-selection drags, and fragment rotations — a
release outside the capture window must land exactly at the pointer; junction-pivot rotation
holding the junction and attachment bond fixed; and changing a key in Preferences ▸ Keyboard live
with the main window, detached palettes, and the native menu accelerators all following.

File open: with ChemDraft quit, double-click a `.chemdraft` in Finder (macOS) / Explorer (Windows); the app opens with that document and does not crash.

Windows surfaces added since (the port on `windows-port`; `pnpm smoke:windows-menu-churn` automates
the crash part): a second launch and a double-clicked `.chemdraft` file handed to the running app by
single-instance, which then opens and can save that file; closing the document window (title-bar ✕,
File > Exit, Alt+F4) quits the app after flushing the session, so a drawing made seconds earlier
survives relaunch; F5 and Ctrl+R never reload the webview (a reload discards the document) while a
Ctrl+R the app binds still runs; Ctrl+Y redo; the color picker's HEX field — six digits apply live,
shorthand applies on Enter or blur, Escape abandons a half-typed value — and RGB/CMYK fields that
settle a typed value once, on blur or Enter; palette, popover, and tooltip windows staying off the
taskbar and never stealing focus from the document; palette toggles that bring a palette hidden
behind the document to the front instead of hiding it; popovers and tooltips landing under their
button across two monitors at different scale factors; a maximized window restored maximized; and
the clipboard round trips (text, ChemDraft selection, SVG, PNG, and CDX/MDL paste from ChemDraw); and the app
updater — an older signed build offered the newer one by the launch check and by File ▸ Check for
Updates…, the document saved before the passive installer runs and restored after it relaunches, and
a branch build or `pnpm dev` session never checking (`docs/releasing/windows-updates.md`); an update
accepted while autosave is off (the last session unreadable) refusing to install over unsaved work; and
opening from Explorer a `.cdx` (binary import, including at a cold start that
then restores the last session), a UTF-16 `.cdxml`, and a CDXML file whose molecules sit inside `<group>`
elements (they open grouped).

Binary CDX file IO, on **macOS and Windows**:

- Open a `.cdx` through File > Open, shell Open With (cold and warm start), and drag/drop. Repeat
  with CDX renamed `.cdxml` and `.data`: header detection must preserve the binary bytes. Open
  UTF-16 CDXML and a `.chemdraft` beside it to check the existing text path.
- Save As `.cdx`, reopen, edit and Save again, then restart with that saved tab and Save. Verify
  native objects, styles, atom/bond counts, isotopes, charge, stereo and coordinates survive;
  canceled Save As leaves the document dirty. Check the normal warning list for unsupported data.
- Export CDX and reopen it: verify the supported visible drawing and chemistry with compatibility
  warnings. Export must omit native metadata. A truncated CDX gives a specific import failure.
- On macOS, confirm CDX is an Alternate handler. On Windows, install the CI-built installer and
  confirm neither `.cdx` nor `.cdxml` is associated; `.chemdraft` is the only registered extension.

Undo/redo surfaces added since: Edit ▸ Undo/Redo from the menu and ⌘Z/⇧⌘Z — one press is one undo
on the canvas, and the same shortcut inside a focused text-entry field (the atom-label box, a
palette search box, a text object) undoes that field's own text instead; and typing half an atom
label, clicking a palette, clicking back into the label box, and finishing the label leaves it
intact rather than reverting or duplicating characters.

Aromatic surfaces added since: paste benzene, pyrrole, indole and porphine as type-4 MOL and as
CDXML `Order="1.5"` — formulas right, pyrrole-type N drawn NH, the tautomer badge shown only where an
N–H was inferred, and its reason in the status bar on hover; ring picking and atom clicks still work
over a badge; a CDXML pyrrole with `NumHydrogens` N-methylated leaves no stale badge; Copy As MOL and
CDXML of a pasted aromatic reopen with the same tautomer; and Spin 3D on a pasted aromatic.

Stated hydrogen counts (1.2.3): open a CDXML ethanol whose O has `NumHydrogens="0"` — the import
warning names the O, the O shows the red (!) badge, and hovering it says it states 0 H but its bonds
give 1; move, rotate and duplicate it and the badge stays; Save As, close and reopen and it is still
there; the problem window offers "Use the derived hydrogen count (1)", which clears the badge;
changing the O to S, or its bond to double, clears it too. The same file without `NumHydrogens`
opens with no warning and no badge.

Stated hydrogen counts shown everywhere (1.2.3, `cdxml.atom_hydrogen_count_kept`): open a CDXML C–C–O
whose singly bonded O has `NumHydrogens="0"` — the label reads "O" (not "OH"), the red (!) badge shows,
and the formula reads C2H5O; Copy As SMILES gives `CC[O]` and the mass matches C2H5O. Move and paste
it and the label stays "O"; apply "Use the derived hydrogen count" and it becomes "OH" (C2H6O).

Abbreviation surfaces added since: every table abbreviation (`packages/template-library/README.md`)
placed by hotkey and by typing on a chain end, where it is valid, and on a ring carbon, where it is
badged (hover the badge for its reason); Ome, OME and ome badged as unrecognized text with the "did
you mean OMe?" hint; a lone typed OMe badged, then given its one bond by the bond tool, which refuses a
second; OMe with a − charge (methoxide) unbadged; R, X, ? and a bonded Ar never badged; Ph–OMe showing
C7H8O; Copy As SMILES, MOL V2000 and V3000 of Ph–OMe pasted into another program as anisole; save and
reopen, CDXML export and reopen, and undo/redo of a relabel, all keeping the label "OMe".

Label anchoring surfaces added since: OMe typed on the left and right ends of a horizontal bond and
on a ring carbon, with the bond meeting the O each time and the label drawn "MeO" with its bond on the
right; the same for CO2Me (MeO2C), NHBoc (BocHN), and for Ph and TMS (the letter nearest the bond on
the atom), with the bond going up and down as well; SCN never drawn "CNS"; a label moved, rotated or
flipped redrawing the right way round while its formula and Copy As SMILES stay the same; Spin 3D on
a chain of three or more atoms ending in OMe, the label reading toward its bond as the overlay draws
it and turning as the bond swings to its other side (the overlay opens on the conformer's own view,
not the drawing's layout); SVG and PDF export matching the canvas; the label editor still opening
centered on the atom.

## External tools (macOS and Windows)

Install Claude Code and Codex from the dialog: confirm download progress, cancel part way through,
then retry successfully. Confirm the consent dialog names Anthropic or OpenAI and says the page
leaves the computer. Probe must find Homebrew, npm, WinGet, and `~/.local/bin` installs, while never
running a `.cmd` shim. Start sign-in: it opens Terminal on macOS / a new console on Windows, then
refresh status until it flips. Quit during a run and confirm no `claude`, `codex`, or `node` process
remains. On Windows, confirm no console flash and that the Job Object kills child processes.

## ChemDraft Assistant tools (macOS and Windows)

On both platforms, stress the assistant's one-box controls:

- Upgrade from a Codex installed by an older ChemDraft: Setup offers Update; it installs and works.
- With the Main palette docked at the drawing-area top, drag the chat's top edge and its whole
  header upward to the limit: the header stays at least 72 px below the drawing-area top. Shrink
  the window, quit/relaunch, and verify the saved height fits the current cap. Drag down to shrink;
  double-click the header to restore the 280 px default height, showing about three transcript lines
  above the composer (or the available height in a small window).
- Type or paste 4,256 characters. The full draft remains, the counter reads “4,256 / 4,000”, and
  Enter and Send show “Your request is 4,256 characters; the limit is 4,000. Shorten it to send.”
  without starting a request. Shorten to 4,000 and send; the complete shortened draft is submitted.
  Check the same behavior in a plugin panel prompt.
- During a slow request, type another draft and try Enter and Send. Both show “Wait for the current
  request to finish, or press Stop.” The draft stays editable and no request runs automatically
  after the first finishes. The refusal hint clears when the request ends, when the plugin re-enables
  Send, when the draft changes, and when the document changes. Stop stays available; after completion,
  explicitly Send the kept draft.
- Relaunch, then expand the assistant icon before using its menu or Send. Its saved AI heading and
  status (or setup content on first use) appear immediately. Collapse/re-expand without resetting
  setup or conversation; initialization runs again only if plugin content is absent.
- Click Finish setup, New conversation, Stop, and other assistant action buttons, wait for completion,
  then type “draw aspirin”: typing goes into the prompt and the drawing tool does not change, even
  when the activated button disappeared. Click the drawing or Tab to another control before an action
  completes and verify completion leaves focus there. Tab to a still-mounted action without activating
  it and verify a content update keeps focus on that button.
- With an API 0.1.14 plugin, decline provider consent before a request is sent: the submitted text
  returns to the empty prompt without sending. Repeat while typing a new draft during the pending
  consent: restoration must preserve the new draft, including whitespace. Clear the draft afterward;
  unrelated status/transcript updates must not replay the restoration. A new `setContent` restoration
  can restore the same text once again. Immediately follow that restoration with `setContent` without
  `restoreDraft`: an empty prompt must still receive the text, without sending. While Send is settling,
  type and erase a new draft before the pending restoration applies: the prompt must stay empty.
- The collapsed icon is half opaque until hovered or focused. Drag it, relaunch, and check that
  its position remains remembered and its hover/focus feedback still works.

Exercise this section once the Assistant plugin is installed. Submit an insertion request and verify
that its objects land directly on the page (no approval window) and finish selected. One Undo removes
the entire request; Redo restores exactly those objects and selection without starting the AI or
making another provider/tool call. Select one existing object, then ask to edit, restyle, move, and
delete it: each is allowed; a request targeting an unselected object is refused. Repeat with nothing
selected: insertions work, while edits, restyles, moves, and deletes are refused.

Ask to draw a methyl group (`CH3`), `Ph`, `Boc`, and `OTs`: each is one editable native molecule
label, not a caption or placeholder. Compare rendering, formula and valence warnings with typing
the same isolated atom label on the canvas. Unknown labels are refused with accepted examples.
Mix groups, molecules and captions; check placement, selection, Undo/Redo, and the growth question
when the page is full. An isolated `Ac` is an element in the native grammar and must be refused as
a group rather than changed to acetyl.

On both platforms, insert an oversized labeled molecule, a tall text block, a reaction, and a set
that wraps past the bottom: one document-owned native box names the item and new page size;
Verify exactly two buttons on each platform: **Enlarge Page** and **Cancel**. Enlarge Page preserves
molecule size and grows the page, with one Undo/Redo restoring page and objects together. Cancel
omits non-fitting items and their captions but keeps fitting ones; the assistant reports the refusal.
Fitting calls never prompt. Esc or Cancel declines; Enlarge Page (Return where the platform makes
it the default) enlarges, and one Undo reverses it. Closing the box must also decline; if the platform
offers no close button, verify Esc instead. The native box is modal by design: its overlay Stop button cannot be clicked until
the box closes. Cancel is the stop for that item. Immediately after answering, verify Stop can again
cancel the remaining request and typing returns to the prompt.

While an Assistant MCP session is open, use `lsof -iTCP -sTCP:LISTEN` on macOS or `netstat -ano` on
Windows to confirm the listener is on `127.0.0.1` only, never a LAN address. Quit during a running
request: no Claude/Codex CLI process remains and the listener closes. Confirm web search works; its
consent text must say that it does and that page content can leave the computer.

## Plugin panel input and canvas overlay (macOS and Windows)

On both platforms with a real mouse and Japanese IME, compose in the text tool and in the assistant/plugin overlay prompt and commit with ONE Return. Click the empty page: the composed text stays committed after that one Return, and canvas keyboard shortcuts work. Repeat after launch and after closing a dialog with nothing focused.

On both platforms, shrink the window to 405 px high, resize the canvas region, and move between display scales: Send stays reachable, the collapsed icon stays inside, and growing restores the remembered height; flick-drag the resize grip outside its bounds and cancel/interruption then hover (no stuck resize); double-click the header/grip (no text selection) and select text normally in the prompt and transcript.

With an API 0.1.12 overlay-only plugin, use its Plugins menu command to expand and focus the
prompt; repeat `open` without `focus: true` while drawing and verify focus stays on the drawing.
Show setup text, key/value rows, buttons and an image above the transcript. Content should grow
the box only as needed, up to about 70% of the drawing area, with scrolling for overflow; clearing
it restores the user's remembered height. Repeat after resizing and moving the collapsed icon beside a ruler
and after changing display scale. Drafts and focus survive updates. Disable/remove a button while
clicking it: the stale control must not run. A plugin with no panel never shows an "Open …" link
or opens a native panel on menu commands, prompt submissions, setup actions, or re-expansion.
For a plugin that also has a panel, `showPanelLink: false` hides only the overlay's shortcut.

With an API 0.1.11 chat plugin, verify the compact overlay shows the latest reply and distinguishes
user, assistant, tool, notice, and error entries. Scroll back while replies arrive: the reader stays
put; returning to the bottom resumes following replies. Drag the top edge up and down: the bottom
edge stays fixed and the box cannot cross rulers, scrollbars, or the status row. Shrink the document
window and check the box fits again. Resize, Escape, expand, then reopen the document window:
height is remembered separately from icon/box positions. A second document window has its own size.
Enter still sends, Shift+Enter adds a newline, and transcript updates never steal input focus.

In a DEV build, open the `panel.fixture.chat` fixture panel (Fixture Plugin → Chat). Type a message
and verify Enter sends it while Shift+Enter inserts a newline. Repeat while composing with an IME:
the composition must not submit early. Force a host refusal (for example by making the panel stale
or disconnecting it) and confirm the inline host refusal keeps the draft; after host acceptance, the draft
clears. Confirm a panel report containing a prompt hides Run again. A refusal or failure from the plugin's
own command appears in that plugin's transcript or overlay status, while command failures also reach the
document status line. While the transcript grows, scroll
away from its bottom and submit or receive another report: it must not pull the reader down; submit
from the prompt and it may follow the new output. Keep typing while a report refreshes: focus and the
draft must stay in the textarea. Also invoke a plugin contribution at location `plugins` and confirm
its item appears and works in the native Plugins menu.

Exercise an installed or DEV canvas-overlay fixture: expand and collapse its icon, type and submit a
prompt, and check the status line. Drag it toward every viewport edge and resize the viewport; its
frame must remain clamped inside. Quit/reopen or hide/re-show the window and confirm its position is
remembered. Begin a drawing gesture and start an export: the overlay must be hidden in both cases
(and absent from exported output). Press Esc from the expanded overlay: it collapses and returns
keyboard focus to the drawing. It takes focus only when clicked or explicitly opened with
`focus: true`, never merely when content changes. Drag the collapsed icon more than four pixels: it must move without opening; a click
or slight pointer jitter must still expand it. Resize the box upward, then collapse: the icon returns
to its own position. Restart and verify both positions persist independently. Shrink the drawing area
while either mode is visible; neither mode may overlap rulers, scrollbars, or the status strip when
next shown, and the box must fit even when the drawing area is narrower than 300 px.

For a plugin that contributes both surfaces (including older Assistant packages), use its overlay's
"Open …" button and panel menu command. Each must show a titled report in a detached window.
Close/reopen it and repeat after restarting the app; the initial report broadcast may precede the
new webview, so the authenticated snapshot replay must also work. With the overlay-only Assistant,
Plugins → ChemDraft Assistant… instead expands the one box; setup and conversation stay there.

On Windows specifically, confirm the detached panel has no taskbar entry, actions and report updates
do not steal focus from the document or an actively typed prompt, and normal panel/overlay use does
not cause a foreground flash. Repeat the focus checks on macOS and Windows with the panel and drawing
window on separate monitors.

This list is repo-wide and cumulative. Add to it when a slice ships a new interactive surface; do not
replace it with a slice-scoped list, or the standing checklist is lost when that slice ends.

User-feedback surfaces added since: rotation snap on molecule, group, and art-object rotation —
magnetic absolute 15° multiples for whole objects, exact absolute multiples when Shift is held
mid-drag, and 15° increments for groups; held-mouse placement of bonds (including wedge, hashed,
dashed, and bold), rings, and templates snapping to absolute 15° multiples, with Alt/Option for
free aiming on both macOS and Windows. Drag a bond from an atom and empty space toward 23°:
the preview and released bond should both aim at 30°, or exactly 23° with Alt/Option held, at
standard length for short drags. From an atom, drag past about 1.4 bond lengths (including a 240 px
drag): check that the custom length and Å readout remain, with the angle still snapped unless
Alt/Option is held. Drag back below breakaway and check custom length stays unlocked. Aim near
the page edge: the endpoint should shorten to the edge while retaining its angle.
Toggle Alt/Option mid-drag, check the status hint (⌥ on macOS, Alt on Windows),
and verify release matches the preview, click geometry stays unchanged, and one Undo removes
the placement. Check straight chains' first bond snapping; flexible chains should follow a long curved
trace without rotating the path or showing a snap hint. Check a one-click ring placement,
a short toolbar press selecting the tool, a long press opening its flyout, and a ring clicked on a full atom
placing separately with an accurate status message; OMe, CF3, and NO2 typed over a hovered atom
building the label without activating the Eraser, including with an IME active; a text-box editor
surviving focus moving to a palette flyout or popover and back; an orbital lobe placed on an atom
putting its tip on the atom and rotating about that tip; a Text-tool click on an atom opening its
label editor and Convert Text to Atom Label working on a selected text box; centered double-bond
position from the inspector for a whole molecule and Shift-clicked bonds, by dragging the second line
onto the bond axis at 50%, 100%, and 200% zoom, and through Spin 3D and flatten; centered defaults
for acyclic C=X double bonds; status-line modifier hints on interaction start/end, tool changes,
and modifier presses/releases, including Shift toggled mid-rotation, Alt selection/eyedropper,
arrowhead sizing, stretching, measurement angles, and wheel zoom, with result messages retained,
held keys cleared on window blur, no focus stealing, hints hidden during inline text/label edits,
and macOS glyphs versus Windows key names (check all of these on both platforms); and sketch-style
hashed, dashed, and wedge bonds showing no line through the hashes.

On macOS and Windows, type OMe on all six atoms of benzene/cyclohexane, exercise nickname hotkeys and text conversion, then Enter/Tab/click-away/tool-change/Escape and Undo/Redo: check restored ring carbons, preview/commit placement, new-atom selection, valence guards, and specific status messages.
Save with an OMe draft open (the saved file has the attachment; the editor stays open), retype a ring SCN to its starting text (no split or Undo entry), place Text during an open OMe edit (Undo removes text, then the attachment), and accept a plugin proposal recolouring another atom during an open OMe edit (refused: the status reads "<plugin name>: finish or cancel the label you are typing, then try again.", the drawing is unchanged and the proposal stays pending; press Escape and accept it again: the recolour lands as one Undo step).
Escape after another atom was recolored during an open OMe edit: the recolor remains.

Cold launch on Windows: launch and quit ChemDraft ten times in a row, with its palettes open (on a busy
machine as well as an idle one); no "ChemDraft ran into an error" dialog appears at launch, and tool
shortcuts, palette commands, popovers and tooltips all respond afterwards.

Quit and close timing: on Windows, launch and close the document window (title-bar ✕) 2, 4, 6 and 20 s after
launch, and right after drawing, a hover-typed label and an undo; once the session is saved each exit follows
within about 2 s, even on a busy machine and while the palettes are still building their popovers and
tooltip, and the next launch starts a fresh process rather than handing off to a dying one. A preference
changed just before the close (Preferences, a keybinding) is still set on relaunch. Double-clicking a `.chemdraft`
while the app is exiting is ignored rather than shown in the dying window; once it has exited, the same
double-click opens a fresh app with that document. On macOS, ⌘Q
and the application menu's Quit the same way, with a palette open.

Ring placement valence: with the cyclohexane, benzene, and chair tools, hover and click a bond of
neopentane (a four-bond carbon): the ghost previews the fused ring and flags the invalid attachment;
the click fuses it onto the existing molecule, the over-valent carbon shows (!), and the status
reports the fused template. Undo once restores neopentane. Press 6 over the same bond and check
the ring also fuses with (!) and one Undo step; benzene and cyclohexane on a benzene or cyclohexane
bond still make naphthalene and decalin (both platforms). Label an atom OMe with one bond (the Atom
Label tool on a chain end, type OMe), then click a bond to it with the cyclohexane tool: the ring
fuses onto that bond, the OMe label stays and shows (!) for its extra attachment, and Undo once
restores the original molecule. Setting the C–OMe bond to double or triple is still refused: a
multiple bond to a group label cannot be represented by that label, so the bond stays single and
no Undo entry is added.

Open warnings list: open `packages/fixtures/cdxml/ten-metals.cdxml` (11 warnings) and
`invalid-element.cdxml` (3 warnings); the status line keeps "N warnings" (and says "1 warning" for a
one-warning file) after its text moves on; clicking it lists every warning with its message, what it
names (Whole file, a molecule by its CDXML fragment, or "Atom * in …"), and its code; Show selects that
molecule or atom with the Select tool; tool shortcuts work straight after any click there; Esc closes
the list without cancelling a drag or leaving the eyedropper, and with the list closed does what it
always did; File ▸ New or a cleanly opening file removes the count; and on Windows the list fits and
scrolls in a small window at 125% and 150% display scale.

Native file warnings (macOS and Windows):

- Open either warning fixture above. Move a palette over the status button, click the warning count,
  and verify the list appears above all palettes. Click Show on molecule and atom rows: the correct
  target is selected and centered; missing/whole-file rows offer no invalid Show action. Scroll long
  lists and repeat at mixed display scales. The warnings window cannot be dragged.
- Close with ×; wait with it hidden, then reopen repeatedly. Repeat with keyboard focus on the
  count and Enter/Space. Escape, outside clicks in the document or a palette, and switching apps
  dismiss the list and clear the count button's expanded state. Reopen after each dismissal.
- Open warnings and minimize the document (yellow button on macOS, taskbar/minimize on Windows):
  no warning window remains visible. Restore the document: the transient stays dismissed, the count
  button is collapsed, and clicking it opens the list again above palettes. Closing/hiding the
  document also leaves no orphan warnings window.
- Click inside warnings to give it keyboard focus; press Cmd+Z / Shift+Cmd+Z / Cmd+A on macOS or
  Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y / Ctrl+A on Windows. Undo, Redo and Select All affect the drawing
  exactly once, return focus to the document and leave no stuck canvas pointer state. Repeat through
  the native Edit menu on macOS; F5 and Cmd/Ctrl+R never reload the warnings webview.
- On Windows, verify warnings have no taskbar button or Alt-Tab entry; repeatedly open/dismiss them
  while using context menus and palettes, including `pnpm smoke:windows-menu-churn`.

Status row: at the 900×640 minimum window, open a file with warnings under a long name; the status text ends
in an ellipsis, "N warnings" stays whole and clickable, and the build stamp at the right never overlaps either,
in a branch build (long stamp with the worktree label) and in a stable build (short stamp), on both platforms.

1. **Document tabs, on macOS and Windows:** start with one document and confirm the tab strip is visible.
   File ▸ New and the + button after the last tab add and activate an Untitled tab inside the same
   document window. Tab to + and activate it with Enter and Space; confirm its "New tab" accessible
   name and tooltip. With many tabs, scroll the tabs and confirm + stays visible. The strip stays
   below the toolbar and above the canvas rulers, clear of the status row at minimum window
   size and 125%/150% display scale. Open, file drop and OS open-with reuse a never-edited,
   never-saved Untitled; otherwise they add a tab, and reopening a file activates its existing tab
   without replacing edits. Give three tabs different drawings, selections (including atom/bond
   fragments), undo/redo histories, warnings, zoom and scroll; switch by click and Ctrl+Tab /
   Ctrl+Shift+Tab and verify every state follows its tab. Check inspector/style controls, native
   palettes, Copy/Paste, Save/Save As, Export and Print against the active drawing. Close dirty tabs
   by their button and CmdOrCtrl+W: the native Save/Don’t Save/Cancel prompt blocks document actions and stays above floating native palettes.
   Cancel keeps the drawing, a canceled or failed Save keeps the tab, and successful Save closes it. Close an
   inactive tab too; a clean tab's × closes without prompting. Close the only tab by ×, both clean
   and dirty: Cancel keeps a dirty drawing, Save closes only on success, and closing leaves one fresh
   pristine Untitled with no undo history. With one tab, CmdOrCtrl+W and the window close still close
   the window without prompting and keep the work in the session; with multiple tabs CmdOrCtrl+W
   closes the active tab with the dirty prompt. On macOS, the native menu reads Close Window for one
   tab and Close Tab for multiple tabs. Relaunch with only a pristine blank Untitled: the strip is
   visible with one fresh tab, and no restored-session announcement appears.
   Quit immediately after an edit with three tabs (one untitled and dirty, one pristine Untitled),
   then relaunch: all tabs, file associations, dirty states and the active tab return without a quit
   prompt. Repeat using a pre-tabs session file. Invoke a plugin and inspect the agent snapshot after
   switching tabs; both must use the active document. Keep the worktree label visible throughout.
   On **macOS and Windows**, open a named `.chemdraft` (also a `.cdxml`) from outside the default
   filesystem scopes, via a launch path argument / Open With. Edit it, close the window, and relaunch
   with no arguments. Verify the restored tab is dirty and Cmd+S / Ctrl+S writes those edits to its
   original path without a picker; reopen the file to confirm the bytes changed. Repeat via the
   dirty-tab close prompt's Save. Then quit dirty again, move/delete the original file before
   relaunch, and Save: a clear restored-file message and Save As picker appear, cancel keeps the
   drawing dirty with its content, and choosing a new location saves it. Check the same fallback
   for a restored path replaced by a directory or symbolic link; no linked target should be written.
   Queue a recognition proposal, switch tabs (also during recognition), and check its document name
   in review; Accept must activate and edit only its source tab with one undo entry. Close that tab:
   Accept must explain that its document was closed and keep the proposal pending; Reject must work
   from any tab.


Kept drawings at launch — run on **macOS and Windows**: with ChemDraft quit, back up the dev
build's `document-session.json`, then change one saved tab's document schema in its `contents`
to `chemdraft.document.v999` (leave the session envelope version unchanged). For a CDXML native
payload, change the Value of the `org.chemdraft/schema-version` objecttag; for legacy JSON,
change `schema`.
Relaunch: readable tabs open and one native summary box says “1 drawing didn't open”, explains
why the drawing is kept, and lists its name. Repeat with several tabs: one summary box lists all
names and offers exactly Save Drawing…, Delete and Cancel. Its message says “Cancel keeps the
drawings for the next launch.” Cancel, Escape (including macOS) and closing the box keep all
drawings; relaunch asks again and retries their contents. Save Drawing… opens a native save panel
for each drawing, suggesting its name and extension, and writes its exact saved text to the path
chosen. A successful save removes only that drawing. Canceling a panel returns to the summary
box, keeping that drawing and all unattempted ones; a failed write shows its reason in the next
box without losing the drawing. Delete opens a second native confirmation saying “Delete the
kept drawing? This cannot be undone.” Cancel occupies the ok/default slot; Delete occupies the cancel slot.
Escape declines except for the known Windows issue below. Cancel returns to the summary; Delete removes
the kept drawings. Floating toolbars stay
hidden through the entire sequence, including save panels, failed saves and both confirmation
boxes, then return once it ends. Check there is no in-app dialog and no recovery File menu item.
Restore a kept drawing's supported schema and relaunch: it opens normally without a prompt.

Native simple prompts — run every item on **macOS and Windows** with the floating Drawing, Rings,
and Art toolbars open, including at 125%/150% display scale:

- For every prompt below, confirm the message box uses the OS appearance, stays above the floating
  toolbars, and belongs to the document window. Every prompt with a choice shows a button labeled
  exactly Cancel, and Escape (on macOS too) and closing the box choose it, except for the known Windows
  issue below; a notice has one OK
  button that Return dismisses. No button appears twice. A destructive single-action confirmation (Delete,
  Clear Overrides, Remove Engine) puts Cancel in the ok/default slot and the action in the cancel slot.
  A non-destructive single action (Enlarge Page) occupies the ok/default slot, with Cancel in the cancel slot.
  Known pre-existing Windows issue (tracked for a separate fix): Esc on a destructive single-action confirmation currently returns the action; expect and report it.
  Repeat in the web preview with `?agentBridge=1`: the retained in-app dialog renders and its buttons
  and Escape produce the expected outcomes without the native Windows issue.
- With Main, Art, Drawing and Rings toolbars visible, open a native box. All floating toolbars,
  open flyouts/popovers, tooltips and visible plugin panels disappear. Click where a toolbar was:
  nothing happens and the active drawing tool stays unchanged. Close the box: exactly the previously
  visible windows return at their original positions; hidden or minimized windows stay that way.
  Repeat with overlapping prompts: windows return only after the last box closes. Inspect
  `toolbar-state.json` during the box: temporary hides and frames must not be saved. Disconnect the
  monitor holding a toolbar while the box is open: closing it recovers that toolbar onto a visible
  monitor. Quit while a box is open: dismissing it must not resurrect floating windows.
  Open/save panels (including Save As, exports, template, image and plugin pickers) keep toolbars,
  popovers, the tooltip and plugin panels hidden until the last box/panel closes. A close prompt →
  Save panel → canceled-save re-ask keeps them hidden throughout, then restores them on every ending.
- Close a dirty foreground or background tab: Save / Don’t Save / Cancel. Cancel retains drawing,
  selection, dirty state, and history; Don’t Save removes only that tab (or leaves a fresh Untitled
  when it was the last one). Save closes only after success. Cancel the save picker, simulate a write
  failure, and edit during a slow save: the tab remains open and the next prompt includes the reason.
  Queue an OS open-with while prompted: it waits, and Save still writes the prompted drawing.
- Import oversized CDXML: "Change the page to … to fit the imported
  content?" Use the recommended page (e.g. Use A3 Page) / Cancel. Escape keeps the original page and overflow; resize remains one undoable layout operation and
  preserves chemical identity and editable objects.
- On macOS and Windows, paste an oversized selection, a SMILES list, MOL/RXN, picture, plain text or
  Office table; insert a template or table; run Name to Structure, Clean Up and a plugin batch.
  Before insertion, expect exactly one native box: "This doesn't fit on the page. Enlarge the page
  to fit? Content on the page may shift to make room." with Enlarge / Keep Page Size. Enlarge and all content undo together; Keep Page Size keeps
  the exact proposed positions without resizing. Fitting content asks nothing. Repeat with an
  legacy assistant request containing several tool calls and direct patches: only one question per request,
  one Undo, and Redo never reopens the question. Check template/table dialogs targeting an inactive
  tab, changes or tab closure while a question is pending, and Stop during an assistant question.
  Duplicate, structure-editor Save, Spin Flatten/Release and native ring/bracket/symbol/art stamps
  also use this question when they overflow. Hand gestures must ask nothing: drag/move, rotate
  (including typed rotation/tilt), resize, drawing/freehand/Bezier/marker/path edits, typing text
  (including first typing and font changes), atom labels/hotkeys, table cell/row/column edits, and
  arrange/align/distribute/rotate/flip commands. Check that these retain main's page and history behavior.
  Repeat with left-only, top-only, left+bottom and all-four-side overflow, including an affected second
  page. Enlarge must translate every object on only that page right/down without changing chemistry or
  relative positions, leave only inserted/edited content selected, and undo/redo positions and size
  together. Keep Page Size must retain the proposal's exact coordinates.
  The exact Keep Page Size title has no automatic Escape binding in AppKit; click it
  explicitly on macOS. Windows Escape/close maps to Keep Page Size.
- Apply a whole-molecule appearance change to a molecule with per-ring attributes:
  Keep Overrides / Clear Overrides / Cancel. Cancel changes nothing; Keep retains ring attributes;
  Clear removes them for the selected molecule with the existing labeled undo entry. Undo restores
  the attributes. Enter must not choose Clear Overrides.
- Request the local recognition engine: Install / Cancel (or Install engine again / Cancel).
  Escape declines without installing; Install starts only on that choice. The progress dialog stays
  in-app, keeps byte/phase feedback, and Cancel still stops only an install owned by that request.
  An unsupported-computer notice has only OK and never installs anything.
- Uninstall the recognition plugin, then answer "Also remove the recognition engine?" with
  Keep Engine / Remove Engine / Cancel. Keep Engine is the default; it, Cancel and Escape leave the
  engine on disk; Remove Engine deletes only the engine and reports the same result.
- Open an image request with no available source: OK acknowledges the specific reason and
  cancels that request; no image acquisition or recognition runs.
- Open a file whose visible CDXML disagrees with its embedded document: Import Visible CDXML /
  Restore Embedded / Cancel chooses the same document as before; Cancel and Escape restore the
  embedded document. Open the same file again while its choice is still showing (wait more than
  two seconds): after answering, there is one tab for the file, never two.
  If no visible subset can be read: Restore Embedded / Cancel, and Escape cancels the open.
- Crash-report consent: Email Report / Cancel. Escape creates no email draft; Email Report opens
  the same reviewable draft. On Windows, check app-update consent (Install and Restart / Cancel) and
  informational result boxes (OK): cancellation does not install; accepting keeps the existing download/install/session-flush flow.
- Windows document-window close still flushes the session and quits (without a new dirty-tab
  prompt); relaunch restores every retained dirty tab. Check the same session retention on macOS.
- On both platforms, leave “Ask to save unsaved changes before quitting” off and verify the
  existing quit/session-recovery flow. Turn it on: clean tabs quit without a prompt, and a dirty
  foreground or background tab opens a native Save / Don't Save / Cancel message box with
  floating palettes hidden. If the native box cannot open, check the accessible in-window
  fallback instead; it must expose the same choices and keep palettes hidden.
  Cancel and Escape keep the app open; Save writes all dirty tabs before quitting. Cancel a save
  picker or fail a write: the app stays open. Discard quits with existing session recovery.
  Leave the prompt open beyond three seconds, then cancel and quit again. A document window
  that never answers the quit event must still quit after the native grace period.
- Keep dirty tabs A and B open, request closing B, then Quit before answering its close prompt:
  Save must write both documents to their own paths. Repeat with untitled tabs and cancel each
  Save As picker. Delay a Cancel reply and request Quit again: the newer prompt must remain.
  Stall the session flush after Save and after Discard: quit must still use the bounded grace
  and Windows exit watchdog. Toolbar/Preferences/debugger calls to prompt-control commands
  must be refused. On macOS, hide the dirty document with the red button and use app-menu or
  Dock Quit: the window must reappear with a visible prompt. Repeat minimized, with the
  preference off, and during system logout/restart/shutdown (which must not wait for a prompt).
  If an OS tab-close alert is already visible, answer it first; only afterward should the quit
  modal appear. While cancelling or saving, native Undo and queued OS opens must not mutate
  the documents. Hide/minimize after the quit modal appears and request Quit again: the prompt
  must be raised again. Cancel must balance suspension even when its acquisition is still pending.

## Compound layout tools (opt-in)

On macOS and Windows, enable Formatted Reaction Conditions under Compound layout tools (both off by default), right-click an ordinary arrow, insert symbols and sub/superscripts in the movable native editor, Save/Undo/Redo, Cancel and blank Save, then double-click its label to reopen. Move/rotate/scale/flip/duplicate/copy-paste/delete the arrow, save/reopen and compare SVG/PDF; disable authoring and confirm existing labels still render and follow the arrow. Save while its original tab is inactive during an assistant request, then verify later assistant writes preserve the user Save as its own undo entry.

On macOS and Windows, verify that a fresh Settings/Preferences has Compound layout tools off and
no layout button/flyout/context/gallery entry is visible. Enable it with a native palette open;
Main, Art and Layout should update live. Select unequal-size compounds, optionally grouped captions,
and open Arrange › in the selection context menu. Try Circle, Oval, all three Grid justifications,
Row and Column; check click, hover and keyboard access to the submenu. Confirm unchanged bond lengths,
labels and stereo, selected compounds retained, one Undo/Redo step, and no generated arrows.
Switch Circle/Oval/Grid to Row and Column on a page too small for their usual gaps but large enough
for the compounds: gaps tighten evenly, molecule sizes stay fixed, and one Undo restores the former
layout. If even 12 document pixels between compounds will not fit, the drawing stays unchanged.
Group a molecule with a wide caption rotated 90°, then arrange it with other compounds in each
layout and adjust spacing. Keep the rotated caption inside the page and clear of other items,
retaining its angle, size, text and offset from the molecule. A caption taller than the page
after rotation must cause a fit refusal with no document change.
Open Adjust spacing on macOS and Windows: it must be a movable, resizable native window,
centered over the document on first open, with the originating drawing in its title, no utility menu,
and no Windows taskbar entry. Move it to another monitor, close, and reopen; retain position.
Reopen while still open: retain slider draft and focus the existing window. Check Escape,
Cmd/Ctrl+W, title-bar close, Tab, Enter, IME composition, and reload prevention.
On page two, preview Adjust spacing: only that page appears and Save changes only that selection.
Check the full white page and outlined boundary against its gray surround. Move the slider:
the page framing and molecule sizes stay fixed. Spreading stops at the page edge or 150%.
Try initially overlapping compounds with space to expand: a feasible expansion must be reachable
even if 150% exceeds the page. Intermediate overlap values show an error and disable Save.
Align a row or column with a page edge using decimal coordinates, then reopen Adjust spacing:
valid expansion/compaction remains reachable; rounding alone must not pin the slider to 100%.
Place a sticky charge label near a neighboring atom, then arrange, adjust spacing,
Undo/Redo and save/reopen. Layouts and spacing keep the charge on its original atom.
Switch tabs before Save: change only the original tab, keep it selected there, and Undo once there.
Change the source drawing while its preview is open: stale Save must fail without an undo entry.
Close/replace its drawing or quit during startup: no orphan or late mutation. Rapidly drag the slider:
Save stays disabled until the latest complete preview arrives and double Save commits at most once.
Native creation failure must report an error, never show an in-page desktop fallback. Check the
browser-only shared form separately. Check native prompt hide/restore and Cmd-Tab/Alt-Tab behavior.
Cancel/Escape makes no change. Check close/far/page limits and native save/reopen. Disable the setting
with a preview/flyout open: it closes, controls disappear and direct commands report why unavailable.

- Export preview and presets (macOS and Windows): with a fresh profile, verify Preferences >
  Export preview and size presets is unchecked. Export must show the original Scale/Max dimension
  controls and JPEG quality slider, prefill the last destination, and let Choose work with an empty
  filename. Confirm no preview requests, frame computations, native rasterizations or preview IPC.
  Toggle the preference on with Export already open: the preview and presets must appear live.
  Toggle off while rendering and while Choose is open: legacy controls return and stale previews
  must not appear. Reopen Export and restart to verify persistence. Compare saved files with equal
  options in both modes (fix PDF time/ID when comparing bytes). With the preference on, export molecules, text, arrows, and an
  object crossing the page edge. Compare preview with saved SVG, PDF, and PNG; check clipping
  warnings. Switch slide/poster/publication presets and edit linked pixel/physical dimensions.
  The 7200 px poster preset must keep preview rendering at most 800 px on its longest side;
  only the saved export uses the requested size. Choose content crop and transparent PNG,
  verify JPEG numeric quality changes the preview, and check PNG density/PDF physical dimensions.
  The PNG density hint must be absent until explicit sizing is set. Type an atom label without
  committing it and verify the preview matches the pending edit and the final export.
  Close during rendering and switch formats rapidly: stale previews must never replace the
  current format, and updates remain debounced. Repeat each preset with an empty portrait
  Letter page and a tall drawing; submit after editing pixels and physical dimensions.
  Verify saved SVG millimeter dimensions and PDF drawing bounds match the displayed physical
  size. Request 8190 x 4095 px at 36 DPI in PDF: a specific 14400-point limit message must
  prevent export without clipping. Typing a filename must not rerun the content crop.
  Verify Enter submits a valid export, unlink/relink dimensions, clear and retype numeric
  values, and check manual edits select Custom. Navigate presets with arrow keys: dimensions
  change only on Enter or leaving the field. Choose a file, change format/name, then cancel
  and retry the new location picker; only explicitly chosen paths may be written, and
  failures must show inside the dialog. Check rounded SVG units. With a ring and arrow, PDF
  must show both in the image labeled “Preview of the PDF page layout”, with no embedded
  PDF viewer or extra tab stop. Toggle PDF page guides and compare with the exported PDF.
  Repeat previews for BMP, GIF and TIFF. For TIFF, place both a White page and a Transparent
  export over a colored background in an image editor; the color should show only through
  the transparent TIFF. Check that both TIFFs report the requested DPI.
  Keep Export open while editing its source drawing,
  including edits that preserve its bounds: the preview must refresh and keep the filename and
  size settings. Repeat while another drawing is active and while Choose is pending, then cancel
  Choose. The refreshed preview and final file must describe the originating drawing.

## Name from Structure (Orthonym) (macOS and Windows)

- Structure ▸ Convert Structure to Name inserts the verified name below the structure; Structure ▸ Convert Name to Structure… opens the OPSIN prompt; both items appear only when their plugin is installed (macOS app menu and Windows document-window menu).

- Install the Orthonym plugin from a package. Run Name from Structure with the engine absent: the movable
  “Naming needs a local engine” dialog opens owned by the document window, centered the first time (no
  Windows taskbar entry), and the floating toolbars stay usable beside it. Move it, close it, reopen
  it: it returns where it was left.
- Start the install and cancel partway: no `naming-engine.partial` remains and no python or java
  process is left running (Activity Monitor / Task Manager). Then run the full install to completion.
- Name each of these and read the result: ethanol (a PIN), aspirin, L-alanine (the stereo warning is
  shown), a sodium salt, TEMPO (a radical). Name an isotope-labeled structure, such as CD4 or CH3OD
  pasted as SMILES `[2H]C([2H])([2H])[2H]` or `CO[2H]`: the name must reflect the isotope or the
  structure is declined; a name for the unlabelled molecule is a FAIL. Exact-match handling is also
  covered by the real-RDKit test (`pluginStructureNaming.rdkit.test.ts`).
  Glycine zwitterion is declined with no name;
  `[Fe]` is declined as an unsupported element. A declined structure never shows a guessed name.
- Select several molecules: one row each, capped at 10. Copy puts exactly the name on the clipboard
  and nothing else. Insert Name as Text adds one text object below the molecule with one undo entry;
  undo removes it, redo restores it.
- Quit with the sidecar running: no python or java process remains afterwards. Use Remove engine and
  confirm the engine folder is gone and Name from Structure offers the install dialog again.
- Intel Mac: Name from Structure reports the engine unsupported rather than offering an install.

## About ChemDraft (macOS and Windows)

- On macOS, open the ChemDraft menu and verify About ChemDraft is first. On Windows, open Help
  and choose About ChemDraft. Check the packaged version and build stamp, and paste the result
  of Copy Version into a text editor on each platform.
- Confirm the window centers over the document on first open. Use the canvas and floating tools
  while About stays open. Move it to another display, invoke the menu again, then close and reopen
  it. Verify the window raises in place and restores its position. On Windows, check that it has
  no separate taskbar entry and closes with the document window.
- Navigate to Contributors and Open-source components and provenance with the keyboard.
  Follow the website, repository, and a component link in the system browser, and open an
  included full license inside About. Check that the component list scrolls at the minimum size.

## Guided tour (macOS and Windows)

- With a new profile, launch ChemDraft and verify the tour opens shortly after the document is
  ready. Repeat by upgrading an earlier profile with existing drawings and shortcuts. Hold a
  restore prompt or open a drawing from the command line and verify the tour waits until both
  the prompt and file open are complete. Open Preferences while the tour is pending and verify
  it waits for Preferences to close.
- Confirm the tour centers on the document the first time, floats above the drawing, and leaves
  toolbars usable. Move it to a second display, close it, and reopen from Help > Take the Tour.
  Verify the window remembers its position. On Windows, check that it has no taskbar entry.
- Check that Skip tour is visible on all seven steps. In separate fresh profiles, dismiss it
  with Skip tour, Escape, the title-bar close button, and Finish. Relaunch after each and verify
  it only opens again through Help.
- Change the shortcut radio choice and check Preferences and the active drawing keys. On macOS,
  verify the shortcut examples use Mac glyphs and the last step points to the ChemDraft menu.
  On Windows, verify Ctrl labels and the File menu.
- Open an existing drawing and run each Try it button. Verify drawing practice opens a clean
  Tour tab with a real molecule and one Undo entry. Close it without editing and confirm no
  save prompt. Verify Name to Structure with the plugin installed and the Molecular Inspector
  both use the practice tab. Check the original drawing is unchanged.

## Native Custom Page Size (macOS and Windows)

- Preferences frame regression: open Preferences with no saved position; it must center over the
  document, including when the document is on a secondary monitor. Move Preferences outside the
  document bounds, invoke the Preferences command again: it must raise the open window. Close with
  its title bar and reopen: restore its position. Repeat after an app restart and after a drag begun
  within 500 ms of opening followed by immediate close. That immediate user move must be restored
  on reopen.
  Test both directions between 100% and 150%/200% displays on Windows and different display scales
  on macOS, including negative monitor coordinates and work-area edges. Disconnect the saved
  monitor and reopen: center over the document with the title bar reachable. Repeat after owner
  minimize/restore and native-message/file-picker suspension; transient frames must never replace
  the saved user position. Verify no Windows taskbar entry or utility-window menu appears.
- With a saved Preferences or Page Size frame fully off-screen on a still-connected monitor, reopen
  each dialog: clamp to that monitor's work-area edge rather than centering over the document.
- From this worktree's labeled build, open Custom Page Size. Verify the first opening is centered
  over the document with a movable native title bar, and the title/form name the originating drawing.
  On Windows verify no separate taskbar entry; on macOS verify a floating-level focusable document child,
  not a sheet. Confirm no utility-window menu is attached.
- Drag the dialog over a floating toolbar and plugin panel, then click the dialog: it must come
  in front. Click the toolbar: it must remain usable, including flyouts and tooltips above it.
  Reopen the retained dialog: it must come forward. Repeat on macOS and Windows; neither platform
  should gain global always-on-top behavior. With the dialog in front of a toolbar, open and dismiss
  a native box: preserve that dialog-above-toolbar order.
- On macOS, move an open dialog, then Cmd-Tab to another application: the dialog and toolbars
  must hide. Cmd-Tab back: preserve the dialog's position and sibling stacking; reopen it and
  click its fields to confirm focus still works. Repeat with a native confirmation box open:
  the suspended dialog must stay hidden when returning, then restore in place only after the
  box closes. Also dismiss the box while inactive and return: restoration must wait for activation.
  Quit with the box open: no dialog may reappear during teardown. On Windows, verify the existing
  document-owned dialog behavior with Alt-Tab and a native box remains unchanged.
- Leave it open and draw, use shortcuts and floating toolbars, then switch tabs. Apply to the
  original drawing while another tab is active; the visible drawing must stay unchanged. Return
  to the original drawing and Undo once: restore its former page size and margins. Close that tab
  while the dialog is open: its dialog must close too.
- On a pristine Untitled tab, open Page Size, then open a saved file into that same tab. The old
  dialog must settle without changing the file. Repeat with a tab closed immediately after choosing
  Custom Page Size, while the dialog is still starting: no late window may appear.
- Choose Custom Page Size twice for the same tab after moving it and editing a draft. The existing
  window must come forward with field focus, its draft and its position intact. Double-click Apply
  or press Enter repeatedly: one change and one Undo entry; Apply stays disabled through closure.
- Move it beyond the document bounds and onto another monitor (including mixed DPI), close and
  reopen: remember its position without recentering. Remove that monitor and reopen: recover onto
  the document monitor with the whole title bar reachable. Verify the dialog's minimize control is
  disabled/absent on both platforms. Minimize/restore the owner and repeat; choose Custom Page Size
  again and verify the retained dialog is visible and focused, never stranded minimized.
- Windows mixed-DPI pass: use 100% and 150%/200% monitors, including a negative-coordinate display
  and a taskbar-reduced work area. Keep the owner on the 100% monitor, save the dialog near the
  bottom-right of the high-DPI display, close, and reopen. Verify its client is about 420 × 300
  logical pixels (not scaled twice), the full measured frame stays inside the work area, and the
  title bar remains reachable. Repeat in the opposite direction with the owner on high DPI. Drag
  rapidly across displays, close immediately, and reopen: retain the final genuine position.
  Disconnect the remembered monitor and reopen: recover within the owner's work area. Repeat
  after owner minimize/restore and after native-box suspension; no restore movement is saved.
- Open a native message box and a file picker with Page Size open, including nested boxes. Verify
  it hides with the toolbars and returns in the preserved #140 stacking order, without changing
  remembered toolbar visibility or frames. Close the dialog during suspension: it must stay closed.
- In a dialog, right-click and press Shift+F10 on non-editable content; no browser menu appears and mouse and Tab input still work. On an editable field, confirm its native menu remains available on macOS; Windows shows no browser menu and Ctrl+X/C/V/A still work.
- Check first-field focus, invalid dimensions, valid Enter, IME composition Enter, Escape,
  title-bar close, Cmd/Ctrl+W, field-local Undo/Redo, and reload prevention. Test screen-reader labels.
- With a dialog width/height field focused on macOS, use Cmd+A and Edit > Select All. Only that
  field's contents are selected; the drawing selection stays unchanged. Repeat with no field focused.
- Quit while it is open and while it is still starting: quit promptly after session flush, with
  no dialog restored during teardown. On macOS document Close must dismiss it before hiding the
  document; reopening the document must not resurrect the dismissed dialog.
- In the browser preview, check the same form/validation in the documented in-page fallback.
  Force native creation failure on desktop: show an error and never display the browser overlay.

## Tables (macOS and Windows)

- Insert a table from `Insert > Table…` and from the dialog. Type in cells with Tab, Shift+Tab,
  arrows, Enter, Shift+Enter and Escape; verify focus and the caret behave at cell edges. Enter
  Japanese or another IME composition in a cell and confirm it commits as text.
- Enter `CH2Cl2` and `Ti(OiPr)4`; format formulas and verify subscripts. Undo once: only the
  subscript formatting disappears. Add and delete rows and columns; drag a column boundary and
  double-click it to auto-fit.
- In the Table inspector, choose three-line and grid styles and change each rule width. Save and
  reopen the drawing. Export SVG and PDF and compare table geometry, text, rules and alignment with
  the canvas.
- Copy a table into Word using default paste, Paste Special HTML and Paste Special RTF; into Excel
  and confirm values land in cells and numbers remain numbers; and into PowerPoint, Google Docs and
  Pages. Check borders, alignment, subscripts, widths and font in each destination.
- Copy a table from Excel, Word and Google Docs into ChemDraft. Check cell contents, alignment,
  subscripts and widths. Select a table together with another drawing object and copy: it must copy
  as a ChemDraft drawing selection.
- While editing a cell on Windows, press F5 and Ctrl+R: neither may reload the webview or discard
  the document.

## Structure template picker (macOS and Windows)

- Open Insert > Templates…; confirm Insert follows Edit and precedes View. Add Templates… from
  Customize Main Toolbar, exit customization and open it there. It is absent from the default bar.
- Confirm the picker is a separate movable, modeless window, centered over the originating drawing
  on first open. Draw and use floating toolbars alongside it. Invoke Templates… again: the retained
  window comes forward with its search and position intact.
- Search `β-CD`, `beta`, `BETA cyclodextrin`, `CD`, `cucurbit[7]`, `crown`, and `pillar`; check
  normalized substring matches, family headings/order, names, formula/synonym descriptions, and an
  honest empty state. Pillar[n]arene and its 1,4-dimethoxy variant must be side by side.
- Tab/Down from search into tiles; use arrows, Home/End, Enter and Space. Each activation inserts
  once and leaves the picker open. Test IME Enter, Escape, title-bar close and Cmd/Ctrl+W; F5 and
  Cmd/Ctrl+R must not reload. Check screen-reader names and descriptions and visible keyboard focus.
- Insert every populated family (crowns/cryptands, cyclodextrins, cucurbiturils, calixarenes/
  pillararenes/resorcinarenes/CTV, cyclophanes, porphyrins). Compare bond size with a newly hand-drawn
  bond, including after changing a selected molecule's style. The template stays at default size,
  is centered in the visible source view, remains editable and is selected. Undo once removes one
  insertion; Redo restores it exactly. Repeat with the source tab inactive; only that tab changes.
- Close or replace the originating tab while the picker is open or still starting: it disappears
  and late actions cannot edit a replacement drawing. Repeat with two source tabs and two pickers.
- Move the picker outside the document window and onto another monitor, close/reopen, and confirm
  its saved position. Repeat with mixed DPI and a removed monitor. On Windows verify no taskbar
  entry, document ownership, normal focus/Alt-Tab behavior, and no menu attached to utility windows.
  On macOS verify floating toolbar usability, app deactivation, native-box suspension and restoration.
- In the browser preview, exercise the same picker body in the documented in-page fallback.

## Native Export (macOS and Windows)

- Launch this worktree's labeled build. Choose Export and verify a movable native window centered
  over the originating drawing on first opening, about 520 × 620 logical pixels. Resize to its
  420 × 360 minimum: all controls and messages remain reachable by scrolling. There is no minimize
  control and no utility-window menu; Windows has no separate taskbar entry. On macOS measure its
  floating level and confirm it is unparented, matching Page Size.
- Leave Export open and draw, use the floating toolbars and shortcuts, switch tabs, and export.
  The file must contain the originating drawing as it was at the press, including edits made after
  opening. Verify a live atom-label/text edit is included. The other tab must stay active and
  unchanged. Close the originating tab, or open a saved file into its pristine tab: Export closes.
  Repeat during startup, rendering, and a picker round trip; no stale write or late dialog appears.
- Check filename, format, destination, SVG warnings/page guides, PDF compression/page guides,
  raster scale/background/size/JPEG quality, CDXML creation program, and unavailable formats against
  the existing export behavior. Compare files with the same options against main (PDF comparisons
  must hold metadata date/ID constant); raster output must use the same SVG and raster options.
- Move Export off the document and onto a second monitor. Reinvoke Export with a draft: focus the
  same window without moving or resetting it. Close/reopen and verify its saved position. Repeat
  across Windows 100% ↔ 150%/200% DPI, negative-coordinate monitors, work-area edges, monitor removal,
  and owner minimize/restore. Page Size's saved position must be independent.
- From Export itself choose a location. While the native save panel is open, Export and utilities
  hide. Accept, cancel, then repeat with a panel failure: live Export returns at the same position,
  in the preserved stacking order, and its fields/buttons work. Repeat after changing apps while
  the panel is open. The hidden toolbar stays hidden; dialog moves never move toolbars. Close the
  source document or quit during suspension: no closed Export window returns.
- Choose a path, then change the filename or format. Export must ask for a new grant, and write
  exactly the newly chosen path. Repeat with a path without an extension and with a different
  extension: no silent `forbidden path` error or additional file. Check ordinary accepted grants
  are used directly when options are unchanged.
- Double-click Export, press Enter repeatedly, and simulate delayed rendering/writing: one press
  writes at most one file. Success and warnings remain in Export, with Export disabled and Close
  available. Force a denied/unwritable destination or full-disk error: the failure is visible
  inside Export and an explicit retry works. Cancel a save panel: Export remains usable.
- Verify filename focus on opening; valid Enter submits, invalid values and IME composition Enter
  do not. Tab/Shift+Tab remain inside the native window. Escape, title-bar close and Cmd/Ctrl+W
  cancel; field Undo/Redo and Select All stay local. F5 and Cmd/Ctrl+R must not reload the webview.
- Overlap Export with toolbars/panels, click each, and use toolbar flyouts/tooltips. Reopen Export,
  then open/dismiss a native message box or save panel: preserve the prior relative stacking.
  Cmd-Tab on macOS hides Export with the utilities; switching back restores it without AppKit
  attachment or a level change. Repeat Windows Alt-Tab and owner close/quit.
- In the browser preview, verify the shared in-page Export form and validation; raster formats
  remain desktop-only and supported exports download. On desktop force native creation failure:
  report the error without an in-page fallback.

### Export dialog regression checks (macOS and Windows)

- At default size and minimum size, with PDF options and long warnings, scroll the body and verify
  Cancel/Close and Export stay visible; repeat in the browser build.
- With focus on a field and then on the page body, try Escape and Cmd/Ctrl+W before export, while
  busy, after an error and after success. Each closes Export; success first focuses Close.
- Open Choose from Export and both Save and Cancel the native picker. Export becomes key/active
  again. Repeat an Export that needs a picker. Close the source tab while the picker is open and
  confirm no closed or newly reopened Export receives focus. Switch to another app before the
  picker completes and confirm ChemDraft does not take foreground.

## Orbital overlap and rotation

- On Windows/WebView2 and macOS, select Lobe, Shaded Lobe, p Orbital and s Orbital. Click repeatedly without reselecting the tool; each press/release adds one object and Escape returns to Selection.
- Connect two lobes at their pointed ends, then place three p orbitals at a common center. Repeat on molecule atoms, across rotated/overlapping orbitals and near page edges. New clicks choose an unused direction and drags set the exact angle.
- Drag from the node to aim freely; hold Shift for 15-degree steps. Preview and release must match. Cancel a page-started and object-started drag; the pre-gesture document must return. Undo/Redo each placement once.
- Select an orbital: its rotation handle should be visible without Shift or a double-click on its body. Rotate to an arbitrary angle about its node; Shift snaps and double-clicking the handle permits exact numeric entry. Direct Edit must still expose path nodes.
- Verify existing orbitals and molecules do not move or change chemistry, and native save/reopen plus SVG/PDF export retain all overlapping shapes. Test zoomed and mixed-DPI configurations.
- Orbital size (1.2.3): on a small chain drawn in the default style, place each orbital tool on a carbon. One lobe reaches about 0.8 of a bond length from the atom, a p orbital about 1.6 bond lengths tip to tip, and an s orbital's diameter matches one p lobe. Change the document style's bond length (for example to an ACS style) and place them again: they scale with the new bonds. Reopen a document saved by 1.2.2 or earlier that has orbitals: they keep their old size, and the document is not marked edited. SVG, PDF and CDXML exports of the new orbitals match the canvas. The tunable is `ORBITAL_LOBE_LENGTH_IN_BOND_LENGTHS` in `apps/desktop/src/orbitalSize.ts`.

2. **Fresh-document startup, on macOS and Windows:** with the preference OFF, create named and
   unsaved tabs, quit, and relaunch using the approved worktree launch command; confirm restoration.
   Toggle Start with a fresh document while editing and verify content, selection and undo/redo
   remain intact. Quit and relaunch with it ON: confirm exactly one clean Untitled drawing, default
   new-document view and no old history or file path. Quit this untouched blank and confirm the
   previous session file is unchanged. Launch by opening a file and confirm no old or extra blank
   tabs; repeat with the app running and with an invalid file. Edit and save new work during a fresh
   run, quit, turn the option OFF and relaunch: confirm the new run restores. Repeat with retained
   unrestored tabs and a corrupt outer session: recovery data must remain and corrupt reads must
   keep autosave blocked. Record native results separately for each platform.

## Direct multiple-bond tools (Windows and macOS)

- In Preferences, switch Default double bond between Offset and Centered; draw by click/drag, extend/connect atoms, press hover key 2 over atoms and bonds, and click a bond to cycle order. Only newly created double bonds follow the choice; ring/structure templates keep their explicit placement. Reopen Preferences and relaunch to confirm persistence and live document-window sync. Existing drawings, undo/redo, opening files, import and paste must retain their display and chemical identity. Repeat on macOS and Windows.
- On macOS and Windows, confirm default Main has Single/Double/Triple Bond together and Chain in the Bonds & Chains gallery; existing customized layouts retain their prior order and Chain, without newly added Double/Triple Bond. Reset restores the new defaults; activate both bond tools and verify distinct icons and active highlight.
- In an existing customized layout without Double Bond or Triple Bond, add both from Customize Main Toolbar, then activate each; verify distinct icons and active highlight.
- Click and drag on empty page, extend from an atom, connect atoms and separate molecules, and click an existing bond to set its order. Confirm the requested order, normal snapping/Alt behavior, and one Undo/Redo step per gesture.
- Allow growth or order changes that exceed available valence and show (!) on the affected atoms; retain existing atoms and coordinates, with only the requested graph changes. Still refuse unrepresentable multiple bonds to group labels or dashed dative bonds. Check save/reopen and SVG/MOL export, including valence warnings. Switch back to Single Bond and wedge/hash/dashed/bold tools.
- Transition metals use a coordination ceiling (Pt: 6 in `packages/document-workflow-core/src/atoms.ts`); check (!) only above it, such as Pt with 7 attached atoms. The Ru example's (!) belongs on N.
- Repeat in native Windows/WebView2 and macOS, including customized Main layouts, reset, and narrow palettes; verify browser fallback.
- Double Bond, One Line Dashed (Double Bond flyout, after E/Z-unspecified; on macOS, Windows and Linux): draw one on the page and from an atom, with Default double bond set to Offset and to Centered. Only the second line is dashed (the inner line in a ring); the first line joins its neighbors as a plain double bond's does, at carbons and beside labels such as C=O. Click a single, triple, bold, crossed and plain double bond with it: each becomes this bond in one Undo step; clicking it again moves the second line left, center, right. Hover it and press 2: it becomes a plain double bond; press 1 or 3: the style goes. Check the formula is unchanged, Clean Up, copy/paste, Spin 3D release, save and reopen, CDXML and CDX export and reopen, and SVG, PDF and PNG export (one dashed line). Search Customize for "fishhook" and "half-headed": both find Half-Headed Arrow (Radical, One Electron).

## Isotope insertion (macOS and Windows)

- Paste single and list SMILES containing `[2H]`, `[3H]`, `[13CH3]c1ccccc1`,
  `c1cc[15n]cc1` and `CC(=[18O])C`; verify isotope labels and attachment positions.
- Type D and T as atom labels; each uses one hydrogen valence. Verify 13C displays a superscript mass.
- Save/reopen, then export/import CDXML; isotope labels, bonds and attachment positions must survive.
- Ask the assistant to insert `[O-][N+]#Cc1ccccc1` plus `[2H]/C=C/c1ccccc1` and product
  `[2H]C1C(c2ccccc2)ON=C1c1ccccc1` (D at C4). Repeat with `[2H]C(=C)c1ccccc1` and
  `[2H]C1(CC(=NO1)c1ccccc1)c1ccccc1` (D at C5), then with `[3H]` versions.
- With a deliberately lossy depiction, single paste must insert nothing and name the identity loss;
  list paste must skip that entry and report its SMILES and reason while retaining valid entries.

## Inserted drawing defaults

Draw a bond, then paste a SMILES and insert a structure through a plugin and through the
assistant. All four must have the same bond length, line width and atom-label size. An assistant
caption must use the atom-label size. Existing structures on the page must not change size.

# Reaction labels

- Ask the assistant for a two-step Sharpless-style scheme and run `pnpm -s chemdraft reaction` with `--above`, `--below`, and `--caption`. Check that reagents stack above and conditions below, close to and centered on the arrow, which is only as long as the widest line; CH2Cl2 and Ti(OiPr)4 show subscripts while step numbers, mol%, °C and h do not. Check the caption sits under the scheme and old single-string conditions still work.

## NMR panel (macOS and Windows)

- Click in the panel and press Cmd+W on macOS or Alt+F4 on Windows: only the panel closes.
  Reopen it, click a panel button, then use a drawing shortcut: it reaches the document.
- Open Export and use its menu by keyboard: it stays open and each choice works. Export
  JCAMP-DX, PNG, SVG, and PDF and open each file to check it. Paste valid SVG with and
  without xmlns: each becomes a picture with “Pasted picture”. Malformed or sanitizer-refused
  SVG shows the specific “Couldn't paste the SVG: ...” message. SVG never becomes a text box.
  Copy into Word and a rich-text editor; check the size is sensible.
- Drag every edge and corner using the system's own grab band on macOS (within about 1.5 pt of
  the border) or 6 px inside on Windows. Use Full size, then Esc: the
  exact previous frame returns. Repeat across monitors with different scaling.
- Hover over peaks and verify no empty tooltip appears.

## Text editing

Text editing (macOS and Windows): edit an existing text box next to another label. Confirm only
one copy of its text is visible while typing, rich formatting remains intact, the other label stays
visible, and clicking away restores the updated drawing. Check Select/Text tool entry and Undo/Redo.

## Toolbar popovers and dropdowns (macOS and Windows)

- Hover Main/Art toolbar button A until its tooltip appears, then slide across B, C and D without
  pausing. Each neighbor's tooltip must replace the previous one promptly; none may be skipped.
  Leaving for empty space must hide it, and returning after a pause must use the normal hover delay.
  Include the Art style row (paint target/type, color swatch, stroke width, dash and effects) and
  opacity/gradient controls: all must use the same app tooltip appearance and existing text, with
  no delayed browser tooltip underneath or behind another window.
- Select a graphic and click the Art Stroke color swatch: the picker opens; clicking the same
  swatch again closes it. Repeat with Fill, then dismiss by click-away, Escape and app deactivation;
  the next swatch click must reopen it. A swatch click with a tool flyout open must switch to color.
  Verify document focus, no taskbar entries, and placement on monitors with different scaling.
- Hover a palette button until its tooltip appears, then mouse-open a toolbar flyout, the Art
  color picker, or the E/Z popover. The tooltip must disappear as the popover appears; hovering
  buttons on this or another palette must show no tooltip while any popover is visible. Include a
  rapid hover/open sequence to catch delayed tooltip shows. Dismiss the last popover and hover
  again: normal tooltips must resume. Repeat on a second monitor with different scaling. Mouse
  opens must preserve document focus, and utility windows must not cover other applications.
  sliding across buttons shows each tooltip
- Open the native palettes' toolbar selects: Text font, Text size, Stroke width,
  Dash pattern, Fill/Stroke paint type (including None), and Line ends; Main's style widget:
  Bond line width, Atom label font/size, Double bond spacing, Text font/size, Fill/Stroke paint
  type, Stroke width, Dash pattern, Corners, No-reaction mark size, Arrowhead style/size.
  In Molecule/Ring inspectors open Bond spacing mode, Double-bond position, Bond line cap,
  Atom label font family/face, background mode, alignment, and placement. Every option
  must have readable dark text on an opaque light background with the OS in both light and dark
  appearance. Confirm the existing macOS light appearance is unchanged.
  Also check the Export, Page Size, and Insert Table dialog lists and the Molecular Inspector,
  plugin report/composer, linked figure controls (nucleus and axis units), NMR panel controls, and
  plugin settings lists on both platforms. On Windows use WebView2 with both light and dark OS
  appearance: open lists must have dark text on an opaque light background; closed styling stays
  consistent with the surrounding panel. Include an installed plugin rather than only a fixture.
- With a drawing tool active and objects selected, mouse-open a toolbar flyout, Art color picker,
  or E/Z popover while focus stays in the document. Escape must dismiss it without changing the
  tool, selection or drawing; a second Escape performs the existing canvas action. Repeat from a
  palette and with the inline browser fallback. Check the submenu owner's expanded/controls state
  and keyboard reopening. Choose a flyout command, then Escape: no stale open state may consume it.
  Also switch applications with a flyout open, return after the OS hides it, and press Escape:
  the first Escape must perform the normal canvas action. Close and quickly reopen a flyout:
  a delayed close for the earlier opening must leave the new one dismissible with Escape.
- Keep a text or atom-label editor open, mouse-open a flyout, and press Escape in the editor:
  the editor must retain its cancel behavior. Repeat with a native dialog focused and with a leased
  color field or E/Z popover focused: their existing Escape behavior must remain local.
  With delayed native visibility IPC, press Escape from the canvas and open an editor before the
  response arrives: that same Escape must cancel the editor. Repeat with a newly opened dialog;
  the delayed Escape must reach the dialog, with no canvas action.
- Bond dropdown face (1.2.4). The Bond button always shows Single Bond.
  With Selection active on the Main toolbar, open the Bond dropdown (the native flyout on macOS)
  and choose Dashed: the separate Dashed button lights, the Bond face still shows Single Bond and
  is not lit, and a drag draws a dashed bond. Click the Bond face once: it lights and draws a
  single bond. Choose Wavy from the Bond dropdown: the face still shows Single Bond, no toolbar
  button is lit, and a drag draws a wavy bond. Choose Cyclohexane from the ring dropdown: its face
  shows Cyclohexane and is lit. Repeat the first two checks on the floating Structure toolbar:
  Main's buttons stay plain. Press the Bond tool's shortcut: the Bond face lights. Open Customize
  Main Toolbar: the Bond icon looks as before.

## Formatting several text boxes

Text formatting (macOS and Windows): select two or more text boxes and change font family, then
font size. Every selected box must update regardless of creation/selection order; unselected labels
and selected molecules must stay unchanged. Bold, Italic, Underline: if every selected box already
has the style, the command removes it from all; otherwise it applies it to all (never per the first
box). Superscript and Subscript apply to every selected box. Each command must undo/redo all boxes in
one step and preserve selection. Highlight characters inside one box and confirm only that range is
formatted.

- **Vibe Code guide (macOS and Windows):** Open and reopen the guide, move it, save or cancel the starter, open the plugin manager, and close with Close and Escape; check ownership, focus, placement, and taskbar behavior.


### Content-sized native dialogs (macOS and Windows, 1.2)

- With fresh dialog frames, open Preferences, Insert Table, Export (preview preference off and on),
  Custom Page Size, Adjust Arrangement Spacing, Engine Installation, Tool Installation and the
  Vibe Code guide. Each first opens centered over the document at its natural content height, capped
  inside the current monitor's work area with a visible margin. Check there is no old 60px empty
  band in Insert Table and no needless Export scrolling when the screen has room. Preferences is
  wider than the old 460px window; on a short display only its content body scrolls.
- On each resizable form, resize shorter and taller and change its width. Buttons stay visible,
  fields/messages scroll as needed, and no form content is squeezed out of reach. Close and reopen,
  including after restarting the app: both position and user client size return. Move without
  resizing and verify it does not overwrite a previously chosen size. Custom Page Size remains
  nonresizable. Templates keeps a browsing viewport and also restores its chosen frame.
- Repeat with the document on a 100% monitor and the dialog remembered on a 150% or 200% monitor,
  then swap their monitors. Include a display above/left of primary. The restored client keeps its
  logical size, decorations stay inside the destination work area, and there is no double scaling.
  Repeat on macOS between Retina and non-Retina monitors.
- Save a large dialog near a screen edge, close it, then lower the display resolution, enlarge/move
  the taskbar or Dock, or remove that display. Reopen it and also reopen a still-live hidden
  Preferences window: the whole outer frame fits on the available screen, with a reachable title
  bar and actions. An oversized remembered frame must shrink rather than open off-screen.
- Minimize the document (and, with an external window tool if necessary, a dialog), restore it,
  then close/reopen and restart. No minimized coordinates or tiny client size may be saved. Check
  immediate close after a drag/resize and a burst of resize events still saves the latest frame.
- In Preferences, check Windows ownership/no taskbar entry, macOS hiding on Cmd-Tab, front ordering
  above floating toolbars, raising the open window via its menu command, native-prompt suspension/restoration,
  and dismissal when the document closes. Test keyboard access to every setting after scrolling.
- Increase OS text scaling or webview zoom and use long drawing names/disclosure/error text. Verify
  content fits when possible and otherwise scrolls above the actions; install progress, failures,
  Export format changes and preview results must never move the buttons below the window edge.

## Drawing unsupported valence (macOS and Windows)

- Draw a Ru donor complex with neutral N bonded to Ru and two carbons. Set the solid Ru–N bond
  to double using hover `2`, order cycling, and the bond tool. Each edit must land with (!) on N;
  Undo/Redo restores the exact authored graph without adding charge. Dashed Ru–N stays single.
- Transition metals show (!) only above their coordination ceiling (Pt: 6; test 7 attached atoms); the Ru example's (!) belongs on N.
- Draw neopentane, relabel its center S and endpoints O, then raise two S–O bonds to double one
  at a time. The intermediate S(V) has (!); the final H2SO4 has no (!). Repeat with literal S/O
  labels and explicit OH for the acid oxygens. Keep every atom, coordinate and charge as drawn.
- Grow, connect, merge and chain-drag from full atoms and group labels. An eighth bond must not
  hide the growth target or arrow, and a full target must still snap. Only actual overlaps or page
  edges may prevent placement. Hover `8`, `0`, ring hotkeys and fused/spiro ring tools must land
  with (!) where needed; a chemistry warning must never place the requested ring separately.
- Hover the central CH of isobutane and press `9`: one bond attaches a new CH bearing two methyls;
  the source carbon has four bonds. On a secondary carbon it adds two methyls directly. One Undo
  removes the whole fragment, and Redo restores it without recomputing. On an already four-bond
  carbon, `9` leaves the graph unchanged so this command never makes pentavalent carbon.
- Place + on a four-bond C, then a second + on four-bond N+. Both stay on the clicked atom with (!).
  Place a radical on full carbon and edit surrounding bonds: the mark must not jump to a neighbor
  or float because its atom becomes invalid. Deliberately dragging a mark away still detaches it.
- Confirm C–OMe cannot be raised to a multiple bond, a dashed dative bond cannot be raised, and
  dashed display cannot be applied to a multiple bond. Ignore hides only (!); exports still warn.

### Adjustable wavy lines (macOS and Windows)

- Draw/select a Wavy Line, then open Object Settings (the Art controls). Check Wave smoothness,
  height and width sliders: angular → rounded, peak-to-trough height, and wavelength respectively.
- Drag each slider: preview follows the pointer, release saves one Undo step; Undo/Redo restores it.
  Escape or cancelling a drag restores the previous shape. Check keyboard arrows and Home/End.
- Check short/long, diagonal and reversed waves with/without arrowheads, mixed wave selections,
  save/reopen and SVG/PDF export. Non-wave shapes must not change or show these sliders alone.
- Open an older document and select its wavy art without adjusting a slider: its geometry must stay
  identical through save/reopen and export. Only explicitly adjusted lines get the new geometry.
- Select waves together with a molecule, straight line and rectangle; adjust every slider and
  confirm only selected waves change. Check the molecule's bonds, stereo, charge and labels, and an
  unselected wave. Repeat Undo/Redo and cancel; mixed wave values should read Mixed until adjusted.
- Value-specific wave smoothness/height/width commands are hidden from the Customize gallery on purpose
  (they remain registered; `galleryModel.ts` excludes `object.wave.*`). Search “wavy” finds Wavy bond
  and Wavy Line; adjust waves with the Object Settings sliders.

## Newer native documents (macOS and Windows)

Open a versioned future native JSON file and a `.chemdraft` envelope with a greater `minAppVersion`,
an unknown visual field, a future bond style and a future drawing preset ID. Repeat through File
Open, OS Open With and file drop. Each newly opened document must show exactly one
native OK message with that file's full minimum version, owned by the document window. Verify that
floating utilities hide and restore around the box, focus returns correctly, and Windows gains no
taskbar entry. Activating an already-open file must not repeat the box. Legacy and same-version
files remain quiet. Detailed named warnings must reach the log.

Edit unrelated content, Save and Save As, then reopen and inspect the embedded native JSON: unknown
values and at least the source minimum must survive. Quit and restore several future tabs: each
restored file gets one message and retains its data. With fresh startup enabled, skipped session
tabs show no message. For a modified visible CDXML layer, choose the visible subset and confirm
that unused future embedded content produces no update message. In browser preview repeat file
upload and drop, acknowledging the shared prompt fallback.

## Custom Color Swatches (macOS and Windows)

- In Customize Main Toolbar, place two different Custom Color Swatch items from Object Style.
  Each has two independent `?` slots; none are on the factory toolbar. Reorder them and restart:
  placement and colors must survive.
- Click empty slots and set colors using Hex, RGB and CMYK. Check prefilled conversions, live
  preview, inline invalid-input messages, disabled OK for invalid input, and the CMYK approximation
  note. OK stores the color without changing the drawing. Other open palette windows update.
- Apply each color to a selected bond, atom, whole molecule, text object, selected text run,
  reaction arrow, and shape. Compare with a preset; only the intended targets change, chemistry
  stays unchanged, and Undo/Redo restores the color in one operation (or within the text edit).
- Right-click both empty and set slots to edit. Tab to a slot and use Shift+F10/the context-menu
  key, including a set slot with no selection. Change a color, Cancel a draft, and Clear a set
  slot; only Clear removes its stored color. Restart again to check persistence.
- Move the modeless dialog outside the document window and to a monitor with different scaling.
  Toolbars remain usable; reopening remembers its position. On Windows it has no taskbar entry
  and stays owned by the document window. Check Escape, Cmd/Ctrl+W and title-bar close.

## 1.2 hands-on pass (macOS and Windows)

Run each section on both systems. Use the macOS app menu or the Windows document-window menu;
Windows utility windows have no menu. Native prompts and file choosers use the operating system's
controls. For Undo use Cmd+Z on macOS or Ctrl+Z on Windows; for Redo use Cmd+Shift+Z on macOS
or Ctrl+Shift+Z or Ctrl+Y on Windows.

### Recent 1.2 fixes (macOS and Windows)

- Open `compound.v2.cdxml` and export to each available format. The suggested filename in both
  the Export dialog and native save box has one format extension and keeps `compound.v2`; changing
  format replaces the extension. For an unsaved document titled `Reaction 1/2`, check the suggestion
  is `Reaction-1-2.<ext>`. The format list has no `(planned)` or `(deferred)` rows or developer
  notes. Export CDX with a warning: the warning says CDX. (Commits 6f976878, 5e8bb2ce, a6a76c1c.)
- Move and resize Preferences, minimize it (using an external window tool if needed), then close it
  while minimized. Reopen and restart: its last valid position and size return, not minimized
  coordinates or a tiny frame. (Commit 2863755b.)
- Add a Custom Color Swatch to the Main toolbar, set a slot to `#123456`, and hover it in the
  floating palette: its tooltip shows `#123456`. Right-click an empty slot: one color dialog opens.
  Apply a stored color to a selection and Undo/Redo: the status names the applied color.
  (Commit 0be2429a.)
- Select a Wavy Line and focus each Wave smoothness, height and width slider in turn. Press an
  arrow key and Undo: the status names `Updated wave smoothness`, `Updated wave height` or
  `Updated wave width` respectively, and the shape is restored. Redo restores the edit.
  (Commit 37f2049e.)
- In a development build, choose Check for Updates: the message says “Updates are off in development
  builds. Install the released ChemDraft to get updates.” Check the released app too: its usual
  update path remains available. (Branch review/devbuild-updates, commits 312162bf, 180f09f7.)
- Draw a single bond, choose the selection tool and click one atom. Shift-click its adjacent atom
  where the compact selection frame's resize handle overlaps it: both atoms are selected as molecule
  parts, without resizing or changing the drawing. (Branch fix/shift-click-small-selection, commit 210ad20c.)
- Minimize the document window, then choose Settings… or press Cmd+, on macOS / Ctrl+, on Windows:
  the document is restored and shown before Preferences opens or is raised. A visible document is
  not restored, and no restore occurs during quit. On failure the status says `Preferences unavailable:
  <reason>`. (Commit 67d5d7b4.)
- Open a CDXML whole-molecule structural repeat unit (SRU), then drag a Single Bond from another
  molecule onto a member atom. Copy As MOL V3000 writes no SRU and shows the edit warning. Delete
  the whole member molecule and Copy As MOL: no SRU is written and the warning appears. Delete one
  member atom of an atom-level SRU: no SRU is written and the warning appears.
  (fix pending in Toolbar groups 1.2; verify against its commit)

### Clean Up Structure 2D on a selection

Draw a ring with a distorted side chain, select only
the chain atoms (then repeat by selecting its bonds), and clean up. The chain should have standard
bond lengths/angles and join the ring at the document bond length; every unselected atom must stay
where it was placed. Repeat with one ligand on a metal complex, including a metal with more than
four bonds, and with selected parts in two molecules. The metal and other ligands stay fixed unless
explicitly selected. Selection remains highlighted; one Undo labeled “Clean Up Selection” restores
the exact drawing and one Redo restores the result. A lone selected atom is deliberately a no-op.
Repeat beside wedges/hashes and E/Z double bonds: stereo must remain identical, or cleanup must
refuse with a stereochemistry message and leave the drawing unchanged. Compare no-selection and
whole-molecule cleanup with the existing behavior, and check save/reopen and export.

### Wavy single bond

- Choose Wavy bond from the bond flyout and draw a bond, then click a single bond to convert it.
  It displays a wave. Undo and Redo restore each edit; export MOL and check the unknown stereo survives.
- Choose it from the Customize gallery too; click a wavy bond again to reverse its unknown stereo
  end, then convert back to wedge. To make wedge/hash/wavy plain, hover the bond and press 1, or click
  it with the Single Bond tool; each is one Undo step labeled “Made bond plain”. Check label clearance and
  canvas/SVG/PDF/PNG parity, no R/S at the wave's `from` atom, SMILES without `@` there, MOL V2000
  stereo 4 and V3000 CFG=2.

### Round brackets and repeat units

- Draw round brackets around a molecule. Right-click a bracket and mark a repeat unit; double-click
  its n and enter m. The label changes. Copy as MOL and check for an SRU SGroup; copy as SMILES
  with the molecule selected and check the warning about the omitted repeat label.

### Electron-mark editing

- With Direct electron-mark editing off (the default), drag a charge mark onto an atom: it lands
  beside the atom label. Undo and Redo the drop. Enable Direct electron-mark editing in Preferences,
  then move, resize and rotate the mark; Undo and Redo restore each edit. With the mark selected,
  dragging from its center moves it; corner handles resize. Repeat at 50%, 100% and 200% zoom,
  including a rotated mark.
- With either preference setting, grab positive/negative, plain/circled and radical-ion charges
  outside their drawn sign and saved frame, within the centered 36 CSS-pixel move area. Repeat at
  25%, 50%, 100%, 200% and 400% zoom, using Select and the matching charge tool: one mark moves,
  without a duplicate. With direct editing enabled, grab each separate resize corner and use Shift
  to stretch non-uniformly; clicking a corner without moving changes nothing. Undo/Redo each move
  and resize. Check nearby overlapping objects still follow drawing order, and SVG/PDF contain
  only the original drawing, with no enlarged invisible rectangle or changed charge size.

### Reaction conditions

- In Preferences turn off Compound layout tools: Formatted Reaction Conditions is disabled. Turn
  on both options, right-click an ordinary arrow and choose Reaction conditions…. The native editor
  opens on the first click. Enter text, Save, and double-click the label: the saved text reopens.

### Custom color swatches

- In Customize Main Toolbar add a Custom Color Swatch from Object Style. Click an empty slot, enter
  a color and choose OK. Select a bond and click the slot: the color applies. Undo and Redo it;
  restart and check that the swatch retains its color.
- Export a drawing with colored objects and formatted, differently colored text runs as CDXML.
  Reopen it and check that the text, style runs and colors survive.
- Eyedropper checks are in the 1.3 hands-on pass below ("Custom color eyedropper"), which
  runs on macOS, Windows, and Linux; they are not part of this 1.2 pass.

### Double and triple bond tools

- On the default Main toolbar choose Double Bond and draw, then choose Triple Bond and draw. Each
  has the selected order. In Preferences change Default double bond between Offset and Centered;
  new double bonds follow the setting and existing bonds stay unchanged.

### Drawing style presets

- Select a molecule and apply the ACS 1996-style preset from Structure's drawing style items, then apply
  Drawing style: Sketch. Sketch shows uneven strokes and Patrick Hand labels. Undo and Redo, then
  save and reopen: the applied style remains without changing the chemistry.

### Plugin text prompt (Name to Structure) (macOS and Windows)

- With the OPSIN plugin installed, choose Structure ▸ Convert Name to Structure…. The **Structure from
  Name** question opens as its own native window owned by the document window: no Windows taskbar
  entry, centered over the document the first time, nothing dimmed or drawn inside the drawing, and
  the floating toolbars stay usable beside it. It names Name to Structure (OPSIN) as the requester.
- Type a name and press Return/Enter: the structure is inserted and focus returns to the drawing.
  Move the window, ask again: it reopens where it was left. Repeat with Cancel, Escape (hold it: the
  window closes only on release, and nothing in the drawing reacts), Cmd+. on macOS (no effect on
  Windows), and the title-bar close: nothing is inserted and focus returns to the drawing each time.
- Type with an IME (Japanese or Chinese input): the Enter that confirms the composition does not submit.
- Type a name, then switch to another tab: the question stays open with the typed name, **Insert** is
  disabled, one line reads "Switch back to <tab name> to insert.", and Return/Enter does nothing.
  Switch back: the line disappears, **Insert** works, and the structure lands only in the tab that
  asked (the other tab is unchanged; one Undo there removes nothing).
- With the question open, switch to another tab and close the tab that asked: the question closes
  and nothing is inserted. Repeat with File ▸ Open into the tab that asked (its document replaced):
  the question closes too.

### Page-enlarge question

- Paste a list of SMILES large enough to overflow the page. In the native question choose Enlarge:
  the page grows to fit. Repeat and choose Keep Page Size: the page keeps its size. Undo each insertion.

### Newer files

- Open a `.chemdraft` file made with a greater minimum app version through File > Open. A native
  message gives the minimum version. Acknowledge it, edit unrelated content, save and reopen; the
  future data and minimum version remain in the file.

### Structure search

- Select a molecule and choose Search PubChem (opens browser) from Tools. On first use only, cancel
  the consent prompt: no browser opens. Run it again and choose Continue: the browser opens with the
  selected structure. Consent is remembered per site across restarts, and dev builds share app data.
  With nothing selected the search is disabled.

### Name dictionary

- With the name-to-structure plugin and its local engine installed, choose Structure > Convert Name
  to Structure… and enter `64-17-5`. The inserted structure is ethanol and the status identifies
  the Wikidata dictionary match. Try an unrecognised name: it reports failure instead of inserting.

### Binary CDX import

- Use File > Open to open a binary `.cdx` with known structures. Check bonds, labels and any import
  warnings against the source. Open a truncated CDX: it reports an import failure. On Windows use
  the file chooser or Open With; the installer does not register `.cdx` as an association.

## 1.3 hands-on pass (macOS, Windows, and Linux)

Run each section on all three systems — Linux included; a section here is not done because it
passed on macOS and Windows. The eyedropper targets 1.3 and its Linux path (desktop portal) is
a first-class check, not an afterthought to the 1.2 pass above.

### Custom color eyedropper (macOS, Windows, and Linux)

- Open a Custom Color slot and choose Eyedropper: the system picker appears (macOS sampler,
  Windows webview picker, Linux desktop portal), with no screen-recording permission prompt.
  Pick a known color outside ChemDraft (e.g. a solid swatch of known hex) and compare the exact value in Hex/RGB mode (CMYK is approximate, one decimal): it lands
  straight in the form in the current mode, with no confirmation step; OK then commits
  the picked color and Cancel discards it.
  While the picker is up the whole form is locked ("Picking…", mode select, inputs,
  Clear/Cancel/OK disabled) and Cmd/Ctrl+W reaching the webview does not close the
  dialog (verify per platform whether the native menu accelerator bypasses the
  webview guard; the titlebar/menu close below is the intentional abandonment
  path, not a failure of this check). Choose Eyedropper again and
  press Esc (each platform): the form is unchanged and still open, with focus back on the
  Eyedropper button (on Windows a sub-300 ms Esc may instead show "could not be opened"
  — the instant-AbortError discrimination — with the form still unchanged). On Linux with no
  portal installed / not activatable, the failure is shown in the dialog instead of looking
  like a cancel. Portal backends differ on Esc: GNOME reports a
  cancellation; wlroots/Sway (xdg-desktop-portal-wlr) surfaces Esc as portal response 2,
  which shows the neutral "The color pick ended without a color." with the form unchanged
  (indistinguishable from a real failure, so it is never reported as a cancel); KDE
  reports cancelled for any failed KWin reply. These two, the Windows
  sub-300 ms Esc above, the 900 s lease / supervised-cleanup-bound stacking exception below, and a
  Response missed before the handle-token resubscribe (next paragraph) are
  protocol-level exceptions to "failures distinct from cancellations" /
  "Esc unchanged" and need explicit maintainer sign-off before merge, not
  silent acceptance. Verify the Esc
  wording on GNOME, KDE, and a wlroots compositor. On Windows, a webview runtime whose EyeDropper rejects instantly
  (WebView2 158) shows "could not be opened" as a failure, not a cancel; verify on the
  current runtime. On Windows with no webview EyeDropper, no Eyedropper
  button shows. Close the dialog window itself mid-pick (titlebar/menu), reopen, and pick
  again: no second system picker stacks on the first. On Windows closing the
  dialog aborts the pick only if the webview unmounts cleanly; if the host
  destroys it, the lease is held until expiry, so the reopened dialog may
  report a pick is already in progress (bounded by the 900 s lease) instead
  of picking again immediately — either outcome is correct, stacking is not. On macOS the abandoned
  pick stays in flight until the sampler itself answers — the 600 s timeout only ends
  the wait, it does not release the pick — so the reopened dialog reports a pick is
  already in progress instead of picking again. Bounded exception on every platform:
  after the 900 s lease a still-live abandoned picker can be stacked on, so a dead
  holder never disables picking until restart. On Linux the clocks stack: up
  to ~92 s of bounded stages (bus, portal activation, setup, PickColor call,
  resubscribe, probe) can precede the 600 s response wait, so the outcome can
  land ~692 s from the click; supervision then runs up to 600 s from that
  timeout, but the 900 s lease (from acquire, i.e. from the click) expires
  first — stacking becomes possible at 900 s even while supervision
  continues, and "already in progress" is correct only before 900 s. The
  lock is held until the portal request closes, its answer arrives, the
  supervision bound, or the 900 s lease expires, whichever comes first. If
  closing fails (600 s response timeout, 30 s call timeout, or a failed
  re-subscribe), supervised cleanup retries the close and watches for the
  answer, holding "already in progress" meanwhile — but only until its own
  600 s bound, which on the call-timeout and failed-re-subscribe paths lands
  ~680 s / ~690 s from the click, before the lease: stacking on a
  possibly-live late picker becomes possible then, not at 900 s (the
  sign-off exception above covers both bounds; never until app restart). A portal that
  ignores the handle token is followed to its returned request handle; a
  Response fired before that resubscribe lands is lost and surfaces as the
  neutral "ended without a color" failure (sign-off item above), while one
  fired during the existence probe is still honoured. On Windows the app-wide host lock (not the per-dialog guard) is what makes
  the second dialog report "already in progress"; verify with two real dialog windows. If a Cancel/Close send
  itself fails, the error shows in the dialog and Cancel works again (retry closes);
  Eyedropper re-enables once any action the cancel interrupted has settled. With a pick
  up in one Custom Color dialog, start one in another tab's dialog: it reports a pick is already in progress
  instead of stacking (with a modal system picker up this may only be reachable
  via the abandoned/hung/timed-out picker routes above — use those). Force a
  picker failure on macOS and Windows too (not just Linux):
  each shows its message in the dialog, distinct from an Esc cancel. (Fault-injection
  items above — portal-close failure, Cancel/Close send failure, forced picker failure,
  600 s timeouts (and the frontend's 720 s native-invoke bound), the 900 s lease / supervised-cleanup-bound stacking exception, and the portal handle-token
  fallback — need a shortened-timeout/fault-injected build or a stopped portal;
  they are not reachable from the stock UI.) Also spot-check the shared cancel paths
  this slice touched: Skip tour during a pending tour command, Cancel during a pending
  export, and Cancel during a pending page-size apply — a successful cancel closes the
  dialog; with a fault-injected cancel-send failure the dialog stays open, shows the
  error, and Cancel can retry while the interrupted action settles.
- On Linux in a minimal session where xdg-desktop-portal is installed and activatable but not
  yet running (e.g. a bare wlroots compositor, portal not started by the session), the first
  Eyedropper pick activates the portal and picks normally instead of failing; with no portal
  installed at all, the failure message names the portal error and the form stays unchanged.
  (Fault-injected, Windows: a lock acquire that hangs or whose reply is lost after the host
  granted it fails within about 2 s (about 4 s worst case if the separately
  bounded release hangs on the same wedged IPC) with "could not start in time"
  or the invoke error, the form unlocks, and the next pick is not blocked by a leaked lease.)

## Preferences > Keyboard

- On macOS and Windows, step 2 of the guided tour is "Keyboard shortcuts": it shows a few keys and
  no choice of presets, and Preferences > Keyboard has no preset chooser either. Use **Try it** on
  that step. Preferences should open or
  raise with the Keyboard search field focused. Filter for Save and assign a new shortcut.
  Check the File menu label and trigger Save from the document window with the new shortcut.
- Assign Save's shortcut to another action. Cancel first, then repeat and choose Replace.
  Check that only the replacement action runs. Clear and reset a menu, tool, and hover action,
  then use **Reset all to defaults**. Relaunch to verify custom keys persist. Repeat with the
  Preferences window already open. Eraser, Lasso and Cyclopentane have no default key: assign one
  each and use it.
- While the recorder is active try F5, Ctrl+R, and Cmd/Ctrl+Q and W. Verify the reserved-key
  explanation for keys delivered to the recorder and that the document never reloads or closes.
  Try Escape to cancel and verify normal menu accelerators work again afterward.
- Record and use B and Shift+B with Caps Lock both
  off and on. Only Shift changes the hover key. Lowercase b sets Br and uppercase B sets boron.
- Upgrade check, on macOS and Windows: start from an install whose `preferences.json` has
  `"shortcutScheme": "chemdraft"` and a custom key under `shortcutOverrides.chemdraft` (one free,
  such as F6 for Eraser, and one taken, such as E). Launch the new build: the status line says once
  "Keyboard shortcuts now use one standard set. You can change any key in Preferences ▸ Keyboard."
  (the same words on Windows); F6 still erases, E is the arrow tool, and the
  message does not come back on the next launch. A corrupt `preferences.json` must not stop the
  app from starting on the one set.
- Try the normal Cut, Copy and Paste menu items with focus on a text field and with canvas
  selection, before and after changing their shortcuts. Check that Windows utility windows
  stay menu-free and the macOS app menu restores its shortcuts if Preferences loses focus mid-recording.

## App handoff (macOS and Windows)

Run on the owner's MacBook for macOS UI and on a Windows CI-built installer; use the Intel iMac
for processor-specific behavior. Use an eligible official catalog plugin and its native menu command.

- Pick an app, decline consent, then accept and send a file. Revoke consent in Plugin Manager and
  send again; verify consent is requested again.
- Bounded retry (API 0.1.29): run a build whose plugin sends two alternative inputs and a retry
  condition, with the companion reporting a poor value for the first input. Verify the build
  confirmation says up to 3 builds, that the next input moves no atom more than 0.1 Å, and when it
  builds again, that no box appears between attempts, that only the final build opens, and that the
  status names the attempt count. Revoke consent, or replace the companion, while the first attempt
  runs and verify no second attempt starts. While a step runs, close the document window (macOS:
  reopen it from the Dock afterwards), then separately reload it, and separately choose the plugin's
  menu command again: verify no later step or attempt starts and nothing opens, and that a new build
  from the menu afterwards runs normally. Repeat the close with a single build (no retry). Have the
  plugin send an alternative with another comment line, or with one atom moved 0.2 Å, and verify
  the request fails with `bad-param` before any box. Repeat with a companion that exits nonzero or
  times out and verify there is no second attempt.
- Alternate sending a file and running a build with the same app. Each asks for consent once. Revoke one operation and verify the other stays allowed.
- With a fresh app pick, approve only a pipeline. Remove or change its companion executable while
  leaving the main app intact. Check that app status still reports the app as available and includes
  the companion error. Try a build and verify it is refused. Send a file and verify it asks for
  separate consent and opens the file after approval. Restore the original companion executable
  before continuing, and check that app status no longer reports the companion error.
- In the development app's consent store, duplicate the rows for one plugin and app using a version 1
  fixture. Verify handoff for that group is refused and a different app or plugin can still hand off.
  In Plugin Manager, verify one "Conflicting consents" entry appears for the affected app. Revoke it,
  pick the app again, and verify that every operation needs fresh consent. Restore the fixture and
  uninstall the affected plugin to verify its rows are cleared and other grants still work.
  Uninstall a plugin that never received handoff consent and verify every listed consent remains.
- Move the chosen app and retry. Check for an `app-changed` or `app-missing` failure, then restore
  the app to its previous location or pick it again before continuing.
- Send file names with spaces, non-ASCII characters, and a reserved Windows name; check the opened
  file and sanitized name.
- Run a companion build with warnings and verify the confirmation shows them before launch. Cancel
  and verify no build starts; repeat and accept. Check the success status is attributed to the
  plugin, and native failure or cancellation takes precedence over success text.
- Check the plugin sees the running host version. Select individual atoms and mark connection
  points; verify each anchor gains one single-bonded X in one undo entry, and undo/redo restores it.
  Then select another atom of that molecule, mark it as a repeat unit, undo twice and redo once;
  verify the X atoms are selected again.
  Check that a whole-object selection and an invalid anchor do not silently mark atoms.
- Check palette focus behavior and, on Windows, that no console flashes. Quit ChemDraft and verify
  the receiving app remains running.

## Linux startup and session end

- Disable “Start with a fresh document”, make an unsaved edit, and log out before the autosave
  debounce expires. Log back in and verify that the last edit is recovered. Repeat with
  `kill -TERM`, `kill -HUP`, and `kill -INT` against ChemDraft, including with the Save on Quit
  prompt open. Stall the renderer and verify that shutdown is bounded and reports an
  unconfirmed flush. On GNOME, a stalled renderer at logout must make the session manager
  name ChemDraft with "ChemDraft could not save your open documents", and logout must still
  finish within a few seconds.
- In a directory containing `drawing.cdxml`, launch `/path/to/ChemDraft.AppImage drawing.cdxml`.
  Verify that the drawing opens, then launch from a different directory containing a second
  `drawing.cdxml` and check that the running instance opens that file. With no remembered folder,
  verify that Open and Save for an untitled document start in the primary launch folder, or home
  when `OWD` is unavailable. Repeat from a launch folder with mode `000` (accessible parents):
  the dialogs must start in home.
- Create a drawing whose file name is not valid UTF-8 (for example
  `cp drawing.cdxml "$(printf 'caf\351.cdxml')"`). Opening it from the first launch must show
  an error naming the file, not open it. With ChemDraft running, launch the AppImage with that
  file and a normal one: the normal file opens in the running instance, the second launch shows
  the same error and exits with status 1. Check that opening a report link, revealing saved screen captures,
  and running OPSIN work while WebKit runs from the AppRun working folder.
- Start a native Wayland session with XWayland disabled. With `DISPLAY` and `GDK_BACKEND` unset,
  launch both packages and verify that the document window and drawing canvas appear. Repeat
  on Wayland with XWayland enabled and check the default and an explicit Wayland override.
- One-time Linux notice (Linux desktop build): on a first launch with the key
  `chemdraft.linux-untested-notice.shown.v1` cleared from the webview's local storage, a native box
  titled "ChemDraft on Linux" appears once, a couple of seconds after the document shows. On Linux
  it may be free-standing rather than attached to the document window. Press "Report an issue…" and
  verify that https://github.com/jgassens/ChemDraft/issues opens in the default browser. Clear the
  key, relaunch, press "OK", and verify that it only closes the box and opens nothing. Relaunch
  again and verify that nothing is shown. On macOS and Windows verify that no notice ever appears,
  even with the key absent.

## Linux floating palettes and the Window menu (1.2.2)

Run under KDE Plasma (Wayland session, so the app uses XWayland) and on GNOME.

- Palette sizes: launch with the default toolbars. Each palette fits its content with no empty
  grey band: Main is about 85 px tall (not 200), and Arrows, Orbitals and Style are about
  60x93 (not 200x200). `xprop WM_NORMAL_HINTS` on a palette shows min = max = its content size.
  Change the Main toolbar's contents (Customize Toolbars) and check that it grows and shrinks to
  fit. Palettes still cannot be resized by dragging an edge. `<select>` dropdowns inside a palette
  open at their normal size.
- Window menu: it lists Minimize, Maximize / Restore and Close Window. Minimize iconifies the
  document window; Maximize / Restore toggles it; Close Window closes it the same way as the
  title bar button (Save on Quit prompt for unsaved edits, then ChemDraft quits). File ▸ Close
  Window does the same. Ctrl+W still closes the current document tab. These items are registry
  commands (`window.minimize`, `window.toggleMaximize`, `window.close`) routed like every other
  menu item: run each with a palette focused (click a tool in Main first) and check that it still
  acts on the document window, never on the palette. With the document window minimized from the
  menu, restore it from the taskbar and check the palettes come back with it.
- Window menu on macOS and Windows (regression): it still shows the operating system's own
  Minimize and Zoom/Maximize items with their usual shortcuts (Cmd+M on macOS), and no
  "Maximize / Restore" item or disabled copy of the Linux items appears in any menu, toolbar or
  the Customize gallery.
- 1280-wide screen: set the display to 1280x800 and relaunch. The Main toolbar keeps its natural
  width (two rows of tools, about 1400 px with the zoom widget), stays where it was saved and runs
  off the right edge of the screen. It is not shrunk, does not wrap and shows no scrollbar. Drag it
  left, from a blank spot between its tools (its grip column cannot pass the screen's left edge with
  the pointer), until the last tool is on screen and its grip column is off the left edge: it stays
  where it was dropped, and is still there after Shift+Ctrl+S then Esc, after Ctrl+O then Esc,
  after closing and reopening it from View ▸ Toolbars, and after quitting and relaunching (at
  launch it may show at the left edge for a moment before its content fit puts it back). Its last
  tools are clickable there. At 1680x1050 the Main toolbar also keeps its full width and saved
  position.
- Toolbar wider than the screen, lost (Linux): with Main wider than the screen as above, drag it
  left from a blank spot near its right end until only a sliver of it is left on screen (less than
  about 256 px; 512 px at 200%), or so that its top edge is above the screen, then press
  Shift+Ctrl+S and Esc. It comes back on screen at the work area's left edge. Left with a wider
  stretch on screen, it stays, and that stretch always has a blank spot to drag it from.
- 1024-wide screen and 150% scale: set the display to 1024x768, relaunch, and repeat at
  1920x1080 with 150% scaling (and on a 1366x768 laptop at 100%). Each time the Main toolbar
  shows both rows at full width with no horizontal or vertical scrollbar and runs off the right
  edge; dragging it left reaches every tool, up to the last one, and each is clickable. Palettes
  that fit the screen (Arrows, Orbitals, Style) are unchanged. (Native Wayland only, with
  `CHEMDRAFT_NATIVE_WAYLAND=1`: the compositor places palettes, so there Main is still capped to
  the screen and scrolls sideways.)
- Moving between screens without relaunching (a 1024x768 and a 1680x1050 monitor side by side):
  drag the Main toolbar from the wide monitor onto the narrow one and back. It keeps its natural
  width on both, never gains a scrollbar, and is not resized on its own. Neither move
  leaves the palette flickering.
- Palette positions after Save/Open: place Main and Art somewhere distinctive, then press
  Shift+Ctrl+S and Esc, and Ctrl+O and Esc, several times. Every palette comes back exactly where
  it was, and after quitting and relaunching it opens at that same spot (toolbar-state.json is
  unchanged by the dialogs).
- Work-area fits are not saved (B9, all four builds; on Linux run under XWayland): open Drawn
  Structure Settings at 1680x1050 and drag it to the right half, top edge about 160 px down.
  Switch the display live to 1024x768. It is pulled onto the smaller screen, and its top edge
  is below the Main toolbar, never under it: look at the grip column to confirm it is fully visible and
  clear of Main, but do not drag or click it, because a drag saves a new position. Without touching it,
  switch back to 1680x1050: within about a second it returns to the exact spot and size it had
  before (toolbar-state.json still holds that frame throughout). Repeat, but this time drag it a
  little while at 1024x768: back at 1680x1050 it stays where you dropped it. The same holds for
  the Main toolbar on Linux: at 1024 it keeps its natural width and stays at its saved spot while
  its grip column is on the screen or, being wider than the screen, while at least about 256 px of
  it (512 px at 200%) are on the screen with its top row inside the work area; only a Main saved
  farther off than that is moved, to the work area's left edge (running off the right edge). Back at
  1680 it returns to its saved position. Quit at 1024x768 and relaunch at 1680x1050: palettes open
  at their 1680 positions, not the squeezed ones.
- Document menu bar stays clickable (Linux and Windows; macOS has the global menu bar and is
  unchanged): start from a fresh profile (delete toolbar-state.json) so every palette takes its
  first-ever position. With the document window unmaximized at its default size, the Main toolbar
  and the other palettes sit below the document's menu bar, never over it or the title bar: open
  each menu by clicking it. On Linux, check at 1680x1050 and 1280x800; on Windows, check at
  1920x1200 (or 2560x1440 at 125%), where the old default covered the menu bar, and at 1920x1080,
  where Main keeps its old spot. Then move Main elsewhere, quit and relaunch: it opens where you
  left it, not at the default.

## Linux Interactive 3D (1.2.2)

Run under KDE Plasma (Wayland session, so the app uses XWayland) from a terminal, with
`CHEMDRAFT_ENGINE3D_LOG=1` set, using the x86_64 package.

- Paste `CCO` (ethanol), select it and open Interactive 3D from the Main toolbar's 3D button and
  again from Structure ▸ Interactive 3D Workspace…. The status line reads "Drag empty space to
  rotate · click outside to flatten · Drag an atom to change the shape. On release, it relaxes to
  a realistic shape, so atoms may move back. · Esc to close" (a force-field readout may follow
  the ready label). It never shows a raw name such as `tug-ready`,
  `attaching`, `beginDrag`, `updateDrag`, `endDrag` or "3 atoms · coord rev 2".
- Drag in empty space inside the selection box, away from the atoms: the molecule
  rotates with the drag and stays rotated after release; drag again to keep rotating. stderr shows
  `[engine3d] webview: press 1 at …: rotate` and `release 1: rotate ended after N moves` with N
  above 0. If the view does not turn, keep that log: `press` lines missing means the press never
  reached the 3D view; `rotate ended after 0 moves` means no pointer moves arrived during the drag.
- Drag an atom: while dragging, the status reads "Pulling the atom · release to let the structure
  settle" and the atom follows the cursor; after release it reads the instructions again. stderr
  shows `press … pull atom …`, then the engine lines `-> beginDrag`, `-> updateDrag`,
  `<- event coordinatesChanged reason=drag`, `-> endDrag` and
  `<- event coordinatesChanged reason=settle`, each answered by `<- response ok`.
- Arrow keys and typing a number (for example "90" then Enter) with the canvas focused do not
  rotate the 3D view: Interactive 3D has no keyboard rotation on any platform. They must not
  change the drawing either; Esc still closes the view with "Spin canceled" and the original 2D
  drawing.
- Click outside the selection box: the view flattens to the rotated perspective as one undo step.
  Repeat with `C[C@H](O)CC` ((S)-butan-2-ol, one wedged stereocenter): rotate, pull and flatten,
  and the Molecular Inspector still reports (S) afterwards.
- Without `CHEMDRAFT_ENGINE3D_LOG`, the same session writes no `[engine3d]` lines.

## Linux palette tooltips, work-area changes and the Save dialog (1.2.3)

Run under KDE Plasma (Wayland session, so the app uses XWayland) and on GNOME.

- Tooltip hides when the pointer leaves (B5): hover several palette buttons about 1-2 s apart,
  then move the pointer straight onto the canvas. The last tooltip disappears at once. Repeat,
  moving the pointer quickly off a button at the palette's edge, onto another application's
  window, and onto the desktop. Hover a button, then open a window over the palette without moving
  the pointer (for example Alt+Tab to another app, or a dialog opened from the keyboard): the
  tooltip goes away. Move back over the palette: hovering a button shows its tooltip again after
  the usual delay.
  As a last resort, a tooltip left with the pointer resting still on its button hides after about
  8 s; moving the pointer within the palette keeps it up.
- Tooltip size follows its text: hover a long tooltip that wraps (Single Bond), then a short one
  (Orbital Lobe Tool, Eraser Tool, Formula Text Style). Each tooltip window hugs its text with no
  blank band below or beside it; `xwininfo` on "ChemDraft tooltip" shows a size close to its
  text box, and `xprop WM_NORMAL_HINTS` shows min = max = that size. Then hover short, long,
  short again: the window shrinks as well as grows.
- Work-area change with no window event: with the 1024x768 display from the 1.2.2 section (Main
  running off the right edge at its natural width), remove or auto-hide the bottom panel without
  touching the palette, then put it back. Main keeps its width and position both times. On a wide
  display, add a vertical panel on the left or right that narrows the work area below Main's
  width: Main keeps its natural width, shows no scrollbar and is not moved. No palette flickers or
  keeps resizing afterwards (watch for a few seconds).
- GTK Save dialog file types: open a `.cdxml` file and press Shift+Ctrl+S. The file-type dropdown
  at the bottom of the dialog is not blank: it reads CDXML, the existing file is selected in the
  list, and the dropdown also offers ChemDraft and CDX. Repeat with a `.chemdraft` and a `.cdx`
  file, and with a new untitled document. Export (File ▸ Export) dialogs show their format name.
  macOS and Windows Save dialogs list their file types in the same order as before.

## Linux paste from LibreOffice (1.2.3)

Run under KDE Plasma (Wayland session, so the app uses XWayland), on GNOME, and on an X11 session.
Use the LibreOffice your distribution ships.

- Writer text: type "Hello benzene" in Writer, make it bold, copy it and press Ctrl+V on the
  ChemDraft canvas. The status reads "Pasted editable text" and the text box says "Hello benzene",
  never `{\rtf1\ansi…`. Repeat with plain text, a bulleted line, a heading, and
  "Ångström β-lactam 日本語 ± 5 °C".
- SMILES typed in Writer (`c1ccc(O)cc1`): the paste matches pasting the same text from a plain
  text editor.
- Two Writer lines with a tab between columns (`Name⇥MW`, `benzene⇥78.11`) paste as a 2×2 table,
  as on macOS and Windows. A 2×2 Writer table and a Calc range A1:B2 paste as tables, as before.
- Paste a Writer copy into a focused text field (a text box being edited, a table cell): the plain
  text goes in.
- Copy from a text editor (gedit or KWrite), a browser and ChemDraft itself: paste is unchanged.

## Linux copy with a picture-saving clipboard manager (GitHub #304)

Run under KDE Plasma (Wayland session) with GPaste 51 installed and its picture support
(`images-support`) on. Start ChemDraft from a terminal so its stderr is visible.

- Copy a molecule in ChemDraft, wait about one second, then press Ctrl+V on the canvas: the
  structure pastes as an editable molecule, never as a picture. Repeat five times with different
  molecules.
- With GPaste running, stderr shows the `[clipboard] a picture-only offer … replaced ChemDraft's
  copy` retake line at least once over the five copies, and never more than once per copy. Its
  list of type names is on one line.
- Copy a molecule in ChemDraft, then straight away copy text in another app (KWrite or a browser)
  and paste it into a text editor: the text pastes, not ChemDraft's copy. ChemDraft never takes the
  clipboard back from the other app's copy.
- With GPaste stopped, or with Klipper as the only manager, a copy and paste works as before and
  stderr shows no retake line.

## Image drag and drop (macOS and Windows, 1.2.3)

Run on macOS (Retina and a 1x external display) and on Windows at 100%, 150% and 200% display
scaling. Prepare a small and a large PNG, a phone JPEG with an EXIF rotation, an animated GIF, a
lossy and a lossless WebP, an SVG with gradients and `<use href="#id">`, a BMP, a TIFF, a HEIC, a
`.svgz`, a picture over 20 MB, a `.cdxml`, a web link (`.url` dragged from a browser on Windows,
`.webloc` on macOS), a Windows shortcut (`.lnk`) and an 8000 × 8000 PNG photo.

- Each format: drag it from Finder / Explorer onto the page. It appears centred under the pointer,
  at its natural size, selected; the status names it. The JPEG stands upright (EXIF honoured); the
  GIF and WebP show their first frame. A picture larger than 80% of the page in either direction is
  shrunk to fit the centred 80% of the page, the status says "scaled to fit the page", and all eight
  selection handles are on the canvas with page margin around them.
- Drop point: drop a small picture with a sharp centre (a crosshair PNG): the pointer's tip is the
  picture's centre within 1-2 px, horizontally and vertically, never a title bar's height below it.
  Check it in a normal window, in full screen (macOS: no title bar shown, then again with the title
  bar revealed by moving the pointer to the top), after resizing the window, with the window on a
  second display, and on macOS with a window tab bar showing (View > Show Tab Bar where offered). On
  Windows check it with the window menu bar shown, at each display scaling. Then repeat at 50%, 100%
  and 400% zoom, scrolled, near each page edge (the picture is
  shifted fully onto the page) and over the pasteboard beside the page and over the toolbar (it goes
  to the nearest point of the visible page). With rulers shown and the canvas scrolled, drop over a
  ruler and over each scrollbar: the picture lands just inside the drawable area, never under the
  ruler or scrollbar. Move the window between displays with different scaling and drop again: the
  picture still lands under the pointer.
- Several files: drop five PNGs at once, of clearly different sizes, the largest last. The first is
  centred at the pointer, and where there is room each following top-left corner steps 24 page
  pixels down and to the right, so every earlier picture stays reachable along its top and left
  edges and each can be clicked on its own. They land in one "Insert Image" undo entry, all
  selected. Undo removes all five; Redo restores them exactly. The first Cmd/Ctrl+Z after the drop
  undoes the drop. Drop five near the bottom-right corner: they cascade up and to the left, and each
  can still be clicked on its own. Drop fifty small pictures: every one has its own position on the
  page.
- Mixed sizes: drop a page-sized picture together with two small ones. The large one shrinks into
  the margin box, keeping its margin on every side, and the small ones sit at their own cascaded
  positions above it, starting from its top-left corner. Then, on an 800 × 600 page, drop three
  pictures 160 × 960, 320 × 960 and 1200 × 960 together at (660, 300), near the right edge: they shrink to 80, 160
  and 600 wide, 480 high, and each can be clicked on its own (the 600 wide one is painted at the
  back, the 160 above it, the 80 on top). Drop the same three near the bottom-right corner: each
  can still be clicked on its own. After every drop all the pictures are selected, in the order
  dropped.
- Mixed: drop a PNG and a `.cdxml` together. The picture lands in the current tab and the document
  opens in its own tab; that tab's status names both files, "Inserted picture mixed.png; Opened
  mixed.cdxml as …", worded as the open itself words it (with its warnings count, if any, and no
  "imported content exceeds" once the page-size question is answered). Drop a picture and two
  documents: each document is named. Drop a picture with a document already open in another tab:
  the status says that document was already open. Drop a picture with a document that cannot be
  opened: the failure is named. Drop only a `.cdxml`: it opens and its status reads as before.
- Mixed drop status on both tabs: drop five pictures, a BMP and a `.cdxml` on a tab holding a
  drawing. The new tab's status names the inserted pictures and the BMP refusal. Switch back to the
  receiving tab: its status shows the pictures' result, never "Reading 5 dropped pictures…". Drop a
  large picture and switch tabs while it is read: the tab you are on reports the drop's outcome, and
  so does the receiving tab when you return. Hover a long status (several refusals) that ends in an
  ellipsis: the tooltip shows it in full, with any file warnings on the lines after it.
  Drop 13 files with 6 refused: the status and its tooltip name every refused file (no "more files").
- Refusals: the BMP, TIFF, HEIC, `.svgz`, `.ai` and 20 MB+ files are refused by name with a specific
  reason, immediately (no read of the large file); the `.ai` reason names the extension only. A
  `.png` renamed from a text file is refused as not a picture. A PNG whose chunks and CRCs are intact
  but whose image data is damaged is refused by name as "the PNG could not be decoded: its image data
  is damaged", both kinds: data that cannot be inflated at all (`r8-damaged.png`, which the webview
  would insert as an invisible picture) and data corrupted mid-stream (`r9-midcorrupt.png`, which it
  would insert half black). The same PNGs embedded in an SVG refuse the SVG ("an embedded PNG
  picture could not be decoded"). On macOS 11 both are refused the same way. Large valid PNGs
  (interlaced, 16-bit, palette) still insert. While the 8000 × 8000 PNG is checked the window stays
  responsive: the status shows "Reading…", the menus open and a hover shows its tooltip, with no
  stall longer than a moment. A drop of a refused file and a good one inserts the good one.
- Hidden window: drop the 8000 × 8000 PNG and at once cover or minimise the window: it is inserted,
  not refused.
- Links and shortcuts: drop the `.url`, the `.webloc` and the `.lnk`, each alone: the status is only
  `Couldn't drop "link.url": it is a web link, not a picture or a drawing.` (for the shortcut: `it
  is a shortcut; drop the file it points to instead.`), never a parser's wording, and the app does
  not navigate. Drop one with a PNG and a `.cdxml`: the picture is inserted, the document opens and
  the link is named.
- Document size: on a document already near 60 MB, drop several large pictures. Those that fit are
  inserted; the rest are refused by name ("it would make the document larger than 64.0 MB, the most
  ChemDraft can open"). Save, close and reopen the document: it opens.
- Untrusted SVG: an SVG with `<script>`, `onload`, `<foreignObject>`, a link, `<use
  href="other.svg#x">`, a `url(https://…)` fill and an `@import` inserts with "scripts and animation
  were removed" / "external content was removed"; nothing runs, no network request is made
  (watch the network log in the web build), and Save + reopen keeps the cleaned picture. An SVG with a
  `<style>` holding `/*` inside a quoted string before a `url(https://…)` loses that declaration
  too. An SVG embedding a JPEG labelled `data:image/png`, or a bitmap over 16384 pixels on a side,
  is refused with that reason; so is one embedding a PNG whose header is intact but whose data is
  damaged ("an embedded PNG picture could not be decoded"). Several refusals read "…first; Couldn't
  drop …", never "….; Couldn't".
- Real SVG producers: drop an SVG saved by a vector editor (with its own namespaces and metadata), a
  plotting library (text drawn as glyph `<use>`s, clip paths), a diagram editor (HTML labels) and a
  chemistry toolkit. Gradients, glyph text and styles look as in a browser; the diagram's labels
  show as plain SVG text. Export each to PDF and PNG in the app and with `chemdraft render-document`:
  they draw the same, and an SVG embedding a WebP bitmap warns that headless export leaves it out.
- Mixed sizes: drop a page-sized picture together with two small ones: the small ones sit at their
  own cascaded positions, not on top of each other.
- Phone photo speed and size (RC5 report: `IMG_0896.JPG`, 1.7 MB, 3264 × 2448, EXIF orientation 6,
  took 4.2-4.5 s to appear on an Intel iMac and grew the session to 49.9 MB after two drops). Use a
  portrait phone JPEG of 1.5-3 MB with EXIF orientation 6, and another with orientation 8 or 3. Quit
  with no document open, note the size of `document-session.json` in the app data folder (macOS
  `~/Library/Application Support/org.chemdraft.desktop/`, Windows `%APPDATA%\org.chemdraft.desktop\`),
  relaunch, and record on each machine:
  - drop to visible: from releasing the mouse to the picture showing, by stopwatch or screen
    recording; well under 1 s on Apple silicon, and record the Intel and Windows times;
  - drop to idle: until a 1 px arrow-key nudge of another object moves at once (no beach ball or
    busy cursor), and peak memory in Activity Monitor / Task Manager;
  - each later edit: nudge the photo 1 px with an arrow key and resize it by a corner, ten times: each
    responds at once, with no core pinned after it (Activity Monitor / Task Manager CPU);
  - after a second drop of the same photo and a one-second pause, `document-session.json` holds each
    photo once, as the tab's native JSON: under twice the two photos' bytes (about 6 MB for two
    1.7 MB photos), never tens of MB. Open it in a text editor: there is no `contents` field at the
    top level (only `version`, `savedAt`, `tabs`, `activeTabIndex` and, if any, `unrestoredTabs`),
    and each tab's `contents` starts with `{`, not `<?xml`.
  The photo stands upright on the canvas, in File ▸ Export as SVG, PDF, PNG and JPEG, in Copy then
  Paste into Word or PowerPoint and Preview / Paint, after Save and reopen as `.chemdraft`, and after
  quit and relaunch from the session. Its status says only "Inserted picture …; scaled to fit the
  page: …" (no "stored at … pixels" note: the JPEG keeps its own bytes). A GIF or WebP over 4096
  pixels on a side says "stored at … pixels (from …), the most a picture converted to PNG keeps".
- The photo in other apps. SVG export writes the JPEG itself (`<image href="data:image/jpeg;base64,…">`
  with a `transform` that turns it upright), not an SVG picture: open the exported SVG in a browser,
  Inkscape and Illustrator (and place it in Word / PowerPoint): the photo shows, upright, in each;
  record any that does not. PDF export carries the JPEG's own bytes: the PDF is about the photo's
  size (not several times it), and the photo is upright and sharp at 400% in Preview, Acrobat and
  Edge. Edit ▸ Copy with the photo selected, then paste into Word / PowerPoint, Preview ▸ New from
  Clipboard (macOS) and Paint (Windows): a visible, upright photo each time. Repeat with an
  orientation-3 (upside-down) or orientation-8 photo.
- Camera photo over 4096 px: drop a full-resolution camera JPEG (6000 × 4000 or larger, 5-15 MB,
  ideally a portrait with EXIF orientation 6). The status says "…: scaled down to 4096 px (from
  4000 × 6000 pixels)" (the upright size), the picture is upright and drawn at the same size a
  4096 px version would be scaled to on the page, and `document-session.json` grows by about the
  scaled JPEG's size (a few MB), not the original's. A JPEG of exactly 4096 px on its longest side
  is kept as it is, with no note.
- Damaged JPEG: make two copies of a phone JPEG, one cut to half its length and one with only its
  last two bytes (the FF D9 end marker) removed (macOS: `head -c <bytes> photo.jpg > cut.jpg`;
  Windows PowerShell: `$b = [IO.File]::ReadAllBytes("photo.jpg"); [IO.File]::WriteAllBytes("cut.jpg",
  $b[0..($b.Length / 2)])`). Drop each: the status says "…: its image data is cut short or damaged,
  so it was converted to PNG as decoded; part of it may be missing", the picture shows what the
  webview could decode (the cut one grey or smeared at the bottom) and stands upright, and an SVG
  export of it holds `data:image/png`, never `data:image/jpeg`. A JPEG the webview cannot decode at
  all is refused by name ("the JPEG could not be converted: …"). The intact photo still drops with no
  note.
- Old sessions: with a session written by 1.2.3 RC5 or 1.2.2 that holds a dropped picture (copy
  `document-session.json` before upgrading), launch the new build: every tab restores with its
  pictures, and the next autosave rewrites the file in the smaller form. Then relaunch 1.2.2 on that
  new session file: its tabs restore too.
- Stalled disk: drop a picture from a network share, then disconnect it mid-read: after 30 seconds
  the status names the file, and a later drop works.
- Tabs and guards: start a drop of the large JPEG and switch tabs before it appears: it is not
  inserted anywhere and the status names it (`"photo.jpg" was not inserted: the document of the drop
  is no longer the active tab; try the drop again.`). Repeat with two pictures and a `.cdxml`: the
  status names both pictures (`"a.jpg" and "b.jpg" were not inserted: …`) and the document.
  A drop is refused, with a reason shown at once (before the file is read), while an in-page dialog
  is open (any dialog drawn inside the document page, which in the web build includes Export), while
  an unanswered close-tab, quit or page-size question is up, or during a text, label or table-cell
  edit (on the desktop app the native listener ignores a drop entirely while the close-tab or quit
  prompt is up). On the desktop app a drop while the separate Preferences or Export window is open is
  accepted (owner-side decision 2026-11-25: those windows are modeless), and Export then exports the
  drawing as it is when Export is pressed. Every refused insertion names each dropped picture,
  quoted, however many.
- Live gestures: drop the large JPEG and, before it appears, start resizing (then, separately,
  moving, rotating and drawing) another object; hold the gesture past the moment the picture would
  appear, then finish it. The picture appears once the gesture ends, the gesture's result is kept,
  and Undo removes the picture first, then the gesture.
- Handles at the page edge (owner rule: handles are never hidden off canvas): place each of a
  picture, a rectangle, a molecule, a text box, a reaction arrow, a bracket, a charge mark (with
  direct electron-mark editing on) and a two-object group flush against each page edge and corner,
  at 50%, 100% and 400% zoom. Select it: every resize, rotate (hold Shift) and 3D-tilt handle, the
  text box's four edge bars and the group frame draw in full over the pasteboard past the edge, and
  each one drags. Enlarge a page-filling picture from a corner and choose Keep Page Size: its handles
  stay visible and grabbable beyond the page. Content itself is still cut at the page edge. On a
  small molecule with an unspecified double bond (draw CC=CC; its badge shows), click that bond so
  the fragment frame's corner handle overlaps the badge: the badge draws above the handle and a click
  on it opens the bond-stereo popover without starting a resize. Select the whole molecule and
  double-click a corner for the typed size entry: the entry draws above the badge. Deselect after
  each: no handle pixels are left on the pasteboard.
- Resize: drag every corner handle of a picture, with and without Shift, rotated, and inside a
  group: the aspect ratio never changes. Move, Delete, Cut/Paste still work. Double-click a corner
  handle of a picture for the stretch entry: typing in X fills Y with the same value (and the other
  way round), and the picture scales by exactly that percentage.
- Export and save: export to every available format with dropped PNG, JPEG and SVG pictures; save as
  `.chemdraft` and `.cdxml`, reopen, compare. Saving as `.chemdraft` shows no picture warning; Save
  As `.cdxml` or `.cdx` and Export CDXML or CDX warn that other programs will not show the picture.
- Nothing navigates: drop a file, a browser link and selected text onto the toolbar, the tab strip,
  every floating palette, a popover, the Preferences and Export dialogs, and (web build) anywhere
  in the page. The app never replaces itself with the file or URL; text can still be dropped into a
  text field, but a link dropped on a read-only part inside an editable area does not navigate.

Phone photo timings (see "Phone photo speed and size" above), one row per machine:

| Machine | Drop to visible | Drop to idle | Each later edit | Session after two drops | Peak memory |
| --- | --- | --- | --- | --- | --- |
| Apple silicon macOS | | | | | |
| Intel macOS | | | | | |
| Windows x64 | | | | | |

## Status line over the rulers (macOS and Windows, 1.2.3)

Status line clear of the rulers: with rulers on, drop a picture (status "Inserted picture …") and
hold Shift with a selection (hint "⇧: show rotate handles" on macOS, "Shift: show rotate handles" on Windows). The
status, the hint and a warnings count start right of the vertical ruler, never over its ticks, and
each sits on a panel-coloured background that reads over the page. Turn rulers off: the status moves
back to the window's left margin with no gap. Shrink the window to its narrowest: a long status ends
in an ellipsis inside the window, still right of the ruler and never over the top ruler. With no
status, no empty chip shows. Check on Windows and both macOS builds, at 100% and 150% display scale.

Long status (macOS and Windows, 1.2.5): a long plugin refusal in the status bar (Mark Connection Points on a carboxylic-acid carbon; Crystal Builder's allene stereo refusal) is readable in full up to three lines, wrapping upward without moving the canvas, then ends in an ellipsis with the full text in its tooltip; a short status is still one line.
With a long refusal showing, at inner widths 1187, 1387 and 1652 px, the warnings button stays still on hover and on press and opens the list above the whole message; then move the pointer off the button, and the message stays fully visible below the open list.

Long status with a panel open (macOS and Windows, 1.2.5): with that long status showing, open the warnings list (open a file with warnings, click the count): in the web build the status stays one line, ending in an ellipsis, and nothing overlaps — the list does not cover the status, and the warnings count, the modifier hint and the build stamp stay in the row, not under the list. On desktop the list is its own window above the message. The same with the proposals badge, an analyzer notice or the recognition progress card showing. Close the list: in the web build the status wraps again. In a wide window a medium status that fits the row is one line, and the 3D workspace status is one line.

## Large structures and the chemistry engine (macOS and Windows, 1.2.5)

Run these in one session, in this order, without relaunching: the point is that one large structure
never breaks the next one. Time each step. Throughout, no status, window or warning may contain
"WebAssembly", "call_indirect", "out of bounds", "table index" or "[object"; an engine problem reads
as a plain sentence such as "The chemistry engine stopped working on this structure and was
restarted. Nothing was changed."

1. Note how long the first Validate (step 2) takes to start: that is the engine load time.
2. Draw or open the 13 × 10 fused saturated carbon sheet (306 carbons) and choose Validate Selected
   Structure. It returns within a few seconds and the Validation Result shows Valid, C306H354 and its
   masses; it never says "Invalid".
3. The same with the 14 × 10 sheet (328 carbons): it returns within a few seconds, with no freeze.
4. Select toluene and Validate: the window shows toluene (C7H8), not the sheet's formula or masses.
5. Paste the SMILES of a 3,001-carbon chain (`C` typed 3,001 times), then select benzene and
   Validate: benzene validates (C6H6).
6. With the 306-carbon sheet selected, Edit > Copy As > SMILES, then InChI, then InChI Key: each
   copies, or says in one plain sentence why it cannot.
7. Open the Molecular Inspector on the sheet, then select caffeine: the Inspector shows caffeine
   (C8H10N4O2).
8. Select caffeine, open Interactive 3D, tug an atom and click outside to flatten: it accepts. Then
   Clean Up a drawn chiral molecule (L-alanine with its wedge): the wedge and its stereocenter stay.
9. If a Validate does fail with an engine message, the Validation Result window says "Not checked"
   with that sentence, shows no formula or masses, the tab is not marked changed, and Edit > Undo has
   no new step. The next Validate on another structure works.

## Typed element symbols become atoms (macOS and Windows, 1.2.3)

Beside a drawn ligand, take the Text tool, click empty canvas, type `Zn`, click away: it becomes a
selectable zinc atom. Repeat with `Zn2+`, `Zn+2`, `Fe3+`, `Cl-`, `Na+`, and with `Zn` followed by a
superscript `2+` (Superscript Text on the selected `2+`): each becomes one atom of that element with
that charge, the charge drawn as on any charged atom, and the status reads "Placed naked Zn2+ atom".
One Undo removes the atom (no text box left behind); Redo brings it back. Draw a bond from the zinc
to a ligand N with the Bond tool, and another from an N to the zinc: both connect and the charge
stays. `H2O`, `CO2`, `hello`, `Xx`, `zn`, `Zn 2+`, two lines, or bold/coloured text stay text; a box
finished with Esc stays text. Open a saved document holding a text `Zn`, paste a text `Zn`, and
import a CDXML with a `Zn` caption: none of them turns into an atom, even after opening it for
editing and clicking away unchanged. Check on Windows and both macOS builds.

Take the Text tool, click empty canvas, type `OH-`, click away: an OH− ion appears, selected, and the
status reads "Made OH- ion; Undo restores the text". One Undo ("Undid Convert Text to Ion") brings
back the text box `OH-` in the same place and size; Redo makes the ion again. Repeat with `NH4+`,
then with the 4 made subscript and the + superscript from the Text toolbar: an NH4+ ion each time.
`OH- ion`, `OH NH4+`, `OH` and `Me` stay text, and `Zn2+` still becomes a naked atom that one Undo
removes entirely. Paste the text `OH-` and open a saved document holding a text `OH-`: both stay
text. Check on Windows and both macOS builds.

Known limitation: an ion typed in a box made with a non-default Text tool style stays text.

## Relabelling an atom with an element and its charge (macOS and Windows, 1.2.3)

Draw a short chain. With the Text tool, click its end carbon and type `Zn2+` key by key, then
Enter: the atom becomes zinc with charge +2, the charge drawn as on any charged atom, and the
inspector or a SMILES copy shows `[Zn+2]`, never an element named `Zn2+`. One Undo puts back the
carbon with no charge; Redo brings the zinc back. Repeat with `Zn+2`, `Fe3+`, `Cl-`, `Na+`, and with
`Zn²⁺` typed as superscript characters: the same element and charge each time, and the same atom the
text gives typed in empty canvas. Relabel an N to `N+`: nitrogen with charge +1. Type `Zn2+` on a
carbon and press Esc: the carbon and its zero charge come back, with nothing to undo. Type `Zn2+`,
delete back to `Zn`, Enter: zinc with no charge. On an N+ (from `C[N+](C)(C)C`), type `O`: O keeps
the +1, as before. `Xx2+` and lower-case `zn2+` behave as they did before this change.
Finish a Text-tool box reading `Zn2+` on an existing atom: that atom becomes Zn2+, and the box goes.
A document saved before this change with an atom whose element reads `Zn2+` opens unchanged, and
clicking that atom with the Text tool, then Esc or Enter with nothing typed, leaves it unchanged;
typing `Zn2+` there makes it zinc with charge +2. Check on Windows and both macOS builds.

On an O− (paste `CC[O-]` as SMILES), type `NH3+` with the Text tool and press Enter: the label reads
`NH3+` (`H3N+` when the bond comes from the right, N on the atom, the + clear of the bond), with no −
and no badge; one Undo gives the O− back. Type `NH4+` and `OH-` on a chain end: that group with that
charge. Type `OH` on the O−: a neutral OH, and the status line reads "Relabeled OH: charge -1
removed". `OMe-` stays text with its badge. Check on Windows and both macOS builds.

## Held gestures and previews (macOS, Windows and Linux, 1.2.4)

These steps hold a canvas gesture while something else happens. Run them after any change that
moves or rewrites gesture, history, tab, save or plugin-write code of the document window, and in
each release's hands-on pass: on macOS (Apple silicon and Intel builds) and Windows x64, and on
Linux under KDE Plasma (XWayland) and GNOME. A step marked
**Record** has no fixed expected result yet: run it first on the build before the change (the last
release, or the commit before the change), write the result beside the step, and the build after
the change must give the same result. Keep the stated invariants even when a detail is marked
**Record**. Use the same starting drawings and settings on both builds.

Comparing two builds (the build before a change and the build after it): use one revision of this
checklist for both, the same fixture files and the same starting session. Whoever prepares the run
supplies the two built apps, each from its own worktree at a fixed commit, the fixture files and
the results of the automated checks for exactly those commits; the tester drives the apps and
installs or builds nothing. A CI result counts only for the commit it tested: report it with that
commit, or say that no matching result exists, and report it separately from whether a Linux
desktop was driven (a CI job on Ubuntu is not a Linux desktop run).

Development builds share one settings folder and one saved session, so the second build would start
from whatever the first one left. Before each build is launched, with the development app closed,
restore the same saved starting state (known settings and plugins, the drawings A and B below as
the only restored tabs, A active) and fresh copies of the fixture files; keep the tester's own
development profile aside and put it back at the end. At each launch confirm the restored tabs
against that starting state. Keep a quit-and-relaunch check within one build. On the build before
the change run the **Record** steps and the smoke pass; on the build after it run the smoke pass
and every part of this section. If a step with a fixed expected result fails on the build after the
change, repeat exactly that setup on the build before the change first. If it fails there too, the
change did not cause it: record an inherited defect or an error in this checklist, to be decided
separately. If it passes there, reproduce the failure on the build after the change, then find the
first commit between the two builds where it appears. On Windows run the comparison at 100% display
scaling, then repeat the paragraphs marked Windows at 150%.

Edits that should keep the chemistry are checked when they are committed. A refused edit leaves
the drawing as it was, adds no Undo step and shows a status that starts "Cannot ". In the first
seconds after a launch the check may still be starting, and the status then ends "is still
starting; try again in a moment."; so after each launch wait about ten seconds before the first
edit. Where a step expects an Undo step and the build refuses the edit instead, write the status
beside the step. A refusal is a defect when it blocks a move, a turn in the page, a corner
(uniform) resize, or a 3D tilt of a molecule with no stereo element at all (no wedge, hash or wavy
bond and no E/Z double bond, for example methylcyclohexane): none of these changes the chemistry,
so report it as a defect, never as the expected result of the step. A side-handle (non-uniform)
resize, or a 3D tilt, of a molecule with an E/Z double bond may be refused by the chemistry guard
with a "Cannot" status that names the bond; record that refusal with the status text. It is not a
defect.

- A key pressed while a mouse button is held needs real input. Agent-bridge events do not prove it.
- Claude computer use cannot send Escape (it is its stop key; see
  `docs/windows-port-stress-test.md`, "Testing notes"): pause the controller before a person
  presses it, or send Escape through DevTools `Input.dispatchKeyEvent` when no button is held.
- The gesture families, used below: move a whole molecule (Select tool); drag one atom of a
  molecule; resize from a corner handle; rotate from the rotate handle (hold Shift to show it); the
  3D-tilt handle; draw a bond from an atom; hold-place a ring or template; drag a chain; draw a
  reaction arrow; draw a curved mechanism arrow; a freehand art stroke; drag a Bezier node; the
  rounded-corner radius handle; a gradient handle; resize a text box by its edge; lone-pair
  placement; marquee; lasso.

### Tab switch during a held gesture

Use three saved drawings: A (`hold.chemdraft`) with two molecules (one a ring) and a text box, B
(`other.chemdraft`) with one molecule, and C (`external-open.chemdraft`), any other drawing. Open
A and B in two tabs and keep C closed: a file that is already open only activates its own tab.
Note A's Undo menu label and whether its title shows it edited. In A, press on a molecule
with Select, drag it about 100 px and keep the button down. Press Control+Tab (on macOS the Control
key; Command+Tab switches to another app). B shows. Release over
B's page: nothing in B moves, B's selection and Undo history are what they were, and nothing
follows the pointer afterwards. Press Ctrl+Shift+Tab: in A the molecule is where the drag started,
the Undo label and the edited mark are unchanged, and the next click on the molecule selects it
normally. Repeat for every gesture family; for draw gestures nothing new is left in A or in B.
Repeat with File > New (Cmd+N / Ctrl+N) instead of Ctrl+Tab, and with C opened from outside while
the button is held. For each external-open repetition, start with A active and C closed, and
close C before setting up the next repetition.

Target the build under test explicitly. In a branch worktree on macOS, set `TEST_APP` to the
bundle of the build under test (`./run-app` leaves it at `app/ChemDraft (dev).app` in its
worktree). From the fixture folder, run:
`sleep 5; open -a "$TEST_APP" external-open.chemdraft`.
In a Windows command prompt, set `TEST_EXE` to the full path of the running worktree binary.
From the fixture folder, run this on one line:
`timeout /t 5 /nobreak >nul & start "" "%TEST_EXE%" "external-open.chemdraft"`.
For a Linux development run, set `TEST_EXE` to the running worktree binary and run:
`sleep 5; "$TEST_EXE" external-open.chemdraft`.
When testing an AppImage, use `sleep 5; ./ChemDraft.AppImage external-open.chemdraft` with the
matching AppImage. For packaged release testing, the helper can use Open With and select the
release candidate explicitly. C opens in a new tab, the held gesture ends, and releasing does
nothing.

Typed entry: in A select one molecule, right-click, Rotate molecule, type 30 (the molecule turns),
then press Ctrl+Tab (or click tab B) without Enter. Switch back: the molecule is at its original
angle, no angle box shows, and Undo has no new step. Repeat with the stretch box.

Inline editor: in A type half an atom label (`OM`), press Ctrl+Tab, switch back: the label is
committed exactly as a click-away commits it (one Undo step), and B never received a keystroke.
Repeat with a text box being typed, a bracket's repeat label and a table cell. In a table cell with
an IME composition still open, Ctrl+Tab does not switch and the status reads "Finish typing in the
table first."

Spin 3D: open Spin 3D on a molecule in A, drag to turn it, press Ctrl+Tab and come back: the
overlay is closed, A shows the 2D drawing from before Spin 3D, and Undo has no new step.

Colour preview: in A select a molecule, open Bond color in the palette and hover (do not click) a
swatch so the canvas previews it, then press Ctrl+Tab and come back. The switch settles the
chooser first, so the colour that was showing stays in A as exactly one Undo step; B is never
recoloured. **Record** this as well.

Windows: repeat the first paragraph at 150% display scaling, and with a palette focused just before
the drag (click a tool on Main first).

### Undo during a held gesture

Draw a bond, then a second bond (two Undo steps). With Select, press on the molecule, drag it about
100 px and keep the button down. Press Cmd+Z (macOS) or Ctrl+Z (Windows, Linux). The status reads
"Finish or cancel the current drag first"; the molecule, its preview and both Undo stacks stay as
they were, and the drag carries on. Release: the move lands as one Undo step. Undo now undoes the
move, and once more the second bond. Repeat for every gesture family; for draw gestures the release
adds the drawn object as one step, and for a marquee or lasso it changes the selection and adds no
Undo step; a Bezier node dragged while drawing a path adds its step only when the path is finished.
A curved mechanism arrow released away from an atom or charge adds nothing.

Nothing to undo: open a drawing from disk and edit nothing. Hold a drag and press Cmd/Ctrl+Z: on
macOS and Linux the status reads "Finish or cancel the current drag first"; on Windows, **Record**
what shows. The drag carries on and the release commits it as one Undo step.

Redo during a drag: undo one step, start a drag, hold, press the Redo key: it is refused as above,
and the release commits the drag.

Release outside the window: hold a drag, press Cmd/Ctrl+Z (refused), move the pointer out of the
ChemDraft window and release there. Come back without pressing: hover highlights work, and the first
click selects normally (it is not swallowed).

Spin 3D: open Spin 3D, turn the molecule and let go, press Cmd/Ctrl+Z once: the overlay closes with
its cancelled status and the drawing is unchanged. Press Cmd/Ctrl+Z again: the last real edit is
undone. With the button still down during a turn, **Record** what Cmd/Ctrl+Z does: the refusal does
not cover a Spin 3D turn until 1.2.5.

Menu undo while typing, **Record**: type in a text box, then choose Edit > Undo with the mouse
(macOS app menu; Windows and Linux document-window menu). Whatever the result, the text edit is
finished before history moves and no characters are lost or doubled.

macOS: keys only while a button is held (the menu cannot be clicked then). Windows: in "Redo during
a drag" also press Ctrl+Y, refused the same way; after the release, Edit > Undo in the menu undoes
exactly once.

### Plugin or assistant write during a held gesture

A write that arrives while an editing gesture is held (the gestures the steps below use: a move,
resize, rotate, a bond or freehand stroke being drawn), or while a typed rotate or stretch box is
open, waits until it ends and then lands as its own Undo step on top. A held marquee or lasso does
not block writes: the write may land before the release. An inline text editor does not make it
wait. An open atom-label editor neither makes it wait nor lets it land: the write is refused at once
and changes nothing (see the atom-label step below). If a provider replies before the gesture
starts, retry the timing. If a required plugin or account is unavailable, record the affected steps
as not run and give the reason.

- ChemDraft Assistant (set up as in "ChemDraft Assistant tools" above): send "draw aspirin" and,
  before the reply draws, press on another molecule and hold the drag until the request has had
  time to reach its write. A request waiting for the write may finish only after release. Nothing
  is inserted while the button is down. Release: the move lands, then the assistant's
  drawing appears. One Undo removes the whole request; a second Undo removes the move. Repeat, but
  press Escape before releasing: the move is cancelled, the drawing still lands, and one Undo
  removes it. Repeat with a resize, a rotate, a bond being drawn and a freehand stroke.
- A plugin that inserts directly (Name to Structure (OPSIN), if installed): type a name, press
  Enter and at once start a drag; hold five seconds. Same results; while the button is down the
  status may read "<plugin name>: finish the current edit to insert the result".
- Typed entry: send the assistant request, then open Rotate molecule on another molecule and type
  30 before the reply draws. The drawing waits. Press Enter: the rotation is one Undo step and the
  drawing a second one on top. Repeat ending with Escape: only the drawing is in Undo.
- Inline text editor, **Record**: send the request, then double-click a text box and type three
  letters before the reply draws. Whatever the result, the typed letters are never lost or doubled,
  the insertion is exactly one Undo step, and the editor either stays open with its text or is
  committed once.
- Atom-label editor, **Record**: send the request, then click an atom with the Text tool and type
  half a label (NH3 on the way to NH3+) before the reply draws. The write does not wait for the
  label: it is refused, and the status line reads "Assistant: finish or cancel the label you are
  typing, then try again." (for a plugin, its name in place of "Assistant"). The drawing, Undo and
  the selection do not change, and the label editor stays open with its text. Also when the reply
  had begun to draw before you clicked the atom: the same message, never "The drawing changed" or
  a verification error, and no question about enlarging the page. Finish with Enter or Escape and
  send the request again: it lands as one Undo step on top of the label.
- Tab switch while a write waits, **Record**: send the request, hold a drag in tab A and press
  Ctrl+Tab before the reply. The held gesture ends as in "Tab switch during a held gesture". The
  drawing lands only in A, the tab the request started in, or nowhere; B never changes.
- Windows that write are refused during a typed entry: open Rotate molecule and type 30 (no Enter),
  then use each window below. Each shows its message and changes nothing. Press Enter in the angle
  box and repeat: it works. Templates (click a tile): "Finish the current drawing gesture, then
  insert the template again." Insert > Table… (Insert): "Finish the current drawing gesture, then
  insert the table again." Custom Page Size (Apply): "Finish the current drawing gesture, then apply
  the page size again." The spacing window of the compound layout tools (Save): "Finish the current
  drawing gesture, then save the spacing again." The atom problem window's fix: "Finish the current
  drawing gesture before fixing the atom." Reaction conditions (Save): "Finish the drawing gesture
  before saving conditions." If the angle box closes when the other window takes the click, write
  that down; the window's action must then simply work.
- Proposal accept: with a recognition proposal waiting in the review window, type 30 in a Rotate
  molecule box on the canvas, then click Accept: the status reads "Finish the current edit on the
  canvas, then accept the proposal again." and the proposal stays pending. Press Enter on the
  canvas, Accept again: it applies as one Undo step.

Windows: when the insertion lands, the window that reports it does not take the keyboard (press a
tool's one-key shortcut straight after: the tool changes). Linux: if neither the Assistant
nor Name to Structure is available, say so.

### Save during a held gesture

Start from `hold.chemdraft` (drawing A above; without it, save a drawing with two molecules, one a
ring, under that name) so the title shows it clean. Press on a corner
handle of one molecule, drag to about twice its size and keep the button down. Press Cmd+S (macOS)
or Ctrl+S (Windows, Linux) once. The status reads "Saved hold.chemdraft" and no Save panel opens.
Release: the molecule stays enlarged and the title shows the drawing edited. Copy `hold.chemdraft`
in Finder, Explorer or the file manager and File > Open the copy: the molecule has its original
size. Back in the first tab, one Undo returns the molecule to its original size. Repeat, but press
Escape instead of releasing: the molecule returns to its original size; **Record** whether the
title then shows the drawing clean. Repeat both with one atom dragged out of a ring (a part drag).

Other families, **Record**: a whole-molecule move, a rotate-handle drag, a bond drawn from an atom,
a ring held before placement and a freehand stroke. For each: exactly one file write, no Save
panel, and the saved file opens without a warning and holds either the drawing from before the
gesture or the one after it, never a mix (for the whole-molecule move: from before). If the key
does not reach the app while the button is held, write that down.

Typed entry: with `hold.chemdraft` clean, select a molecule, Rotate molecule, type 30 and press
Cmd/Ctrl+S: the file holds the turned molecule. Press Escape: the molecule returns to its original
angle and the title shows the drawing edited. Save again: clean. Repeat ending with Enter instead of
Escape: Undo has one rotation step; **Record** whether the title shows the drawing edited.

Drafts: repeat "Save with an OMe draft open" (above) with a table cell being typed and with a
bracket's repeat label: the saved file has the typed text, the editor stays open, and finishing the
edit afterwards adds one Undo step.

Colour preview and Spin 3D, **Record**: hover a swatch in Bond color so the canvas previews it and
press Cmd/Ctrl+S; separately, open Spin 3D, turn the molecule and press Cmd/Ctrl+S. In both, the
saved file opens without a warning, holds exactly the drawing before the preview or exactly the
drawing after it, never a mix, and its Copy As > SMILES equals the original's.

Autosave: with an unsaved edit already made, hold a resize for five seconds without releasing, then
have a helper end the app from outside (macOS: Activity Monitor, Force Quit; Windows: Task Manager,
End task; Linux: `kill -KILL`). Relaunch: the restored tab holds the drawing from before the
resize, complete, with no half-sized molecule.

macOS: confirm exactly one write (the file's modified time changes once) on both builds. Windows:
Ctrl+S with the document focused, and again straight after clicking a palette tool. Linux:
Ctrl+S on a named file does not open the Save dialog.

### Release after a cancel

For every gesture family: start the gesture, drag about 100 px, press Escape with the button still
down, keep moving for a second, then release. After Escape nothing follows the pointer. The release
changes nothing: no object moves, nothing new is drawn, Undo has no new step, and the title's
edited mark is unchanged. Choose the Select tool, then click an object: it is selected. After a
cancelled Bond drag Bond stays the active tool, so a click on an existing bond while Bond is active
cycles its order; that is correct, not a defect. Then the next drag works and is one Undo step (for
marquee and lasso, which add no document history, the next drag changes the selection and no Undo step
is added). Press Escape again after the release: it does what Escape
does with no gesture, not a second cancel. For the 3D-tilt handle, **Record** whether that next
drag adds one Undo step or is refused, and write down the status. Use a molecule with no stereo
element, for example methylcyclohexane: a refused tilt of it is a defect, so report it as a defect
with the steps and the build stamp. Repeat on a molecule with an E/Z double bond: a refusal with a
"Cannot" status naming the bond is recorded and is not a defect.

Release outside the window: start each gesture, press Escape, move the pointer off the ChemDraft
window and release over the desktop or another app. Come back without pressing: hover highlights
work, nothing follows the pointer, and the first click is not swallowed. Repeat without Escape (drag
off the window and release there), **Record**: the gesture ends once, as one Undo step, as a cancel,
or, for a marquee or lasso completed without Escape, as a selection change with no Undo step; never
two of these. All three are passes. If you press Escape during the marquee or lasso drag and then release the
button outside the window, the selection stays exactly as it was before the drag and no Undo step
is added; a selection change is expected only when the drag is completed without Escape.

Losing the pointer: start each gesture and, with the button down, switch to another app from the
keyboard (macOS: Cmd+Tab, then also Mission Control with Ctrl+Up; Windows: Alt+Tab, then also the
Windows key; Linux: Alt+Tab, then also a workspace switch). Release there and switch back. No
gesture is still live: moving the pointer with no button down moves nothing, Shift is not stuck (no
rotate handles show unless Shift is held), and Undo holds at most one new step.

A second button, **Record**: start a move with a mouse and, with the left button still down, press
and release the right button. No context-menu action runs on the half-moved drawing, and releasing
the left button ends the move once.

macOS: with a mouse and with the trackpad (a trackpad drag can end by lifting without a click).
Windows: at 100% and 150% scaling; release a drag on a second monitor with a different scale; with
a pen or touch screen if one is fitted. Linux: also hold the Meta key mid-drag, which KDE
uses to move windows.

### Post-refactor smoke pass

About 15 minutes per platform, the same every time, so passes can be compared. Run it after every
change that moves code out of `apps/desktop/src/MainWindow.tsx`, on the labelled worktree build. It
does not replace the full hands-on pass. Write down the build stamp in the status row and in About;
both must match the worktree and commit assigned for that run, including a pre-move baseline run.
The same list is the short check of a combined candidate, a release branch head on which several
changes have landed: run it on a labelled build of exactly that commit, launched from its worktree
with `./run-app` on macOS Apple silicon (`./run-app -t x86_64-apple-darwin` for the Intel build
when that build is in scope) or with `pnpm dev` on Windows.

1. Launch, or take over the app prepared for the run. The window title carries the worktree label,
   palettes appear, and the last session's tabs restore; in a comparison of two builds they are the
   tabs of the saved starting state.
2. Draw a bond, a benzene ring fused to it, an OMe label typed over an atom, and a `+` charge (hover
   an atom and press `+`). Undo four times, Redo four times: each is one step with its own label.
3. Move, rotate (Shift handle) and resize the molecule; press Escape during one of each. One Undo
   step per finished gesture, none per cancelled one.
4. Place a text box, type, Bold with Cmd/Ctrl+B, click away. Insert > Table…, type in two cells
   using Tab.
5. Copy and Paste the molecule; Edit > Copy As > SMILES and paste into a plain text editor; paste a
   SMILES from that editor back. Copy the selected molecule as SMILES, move, rotate or resize it,
   and copy it again. Then cancel another transform of the same molecule and copy again. The three
   SMILES strings must match.
6. File > New, draw in it, Ctrl+Tab back and forth: each tab keeps its drawing, selection, zoom and
   Undo history.
7. Save as `.chemdraft`, Save As `.cdxml`, close the tab, reopen both. Export SVG, PDF and PNG.
8. Click a tool on Main; long-press the Bond button for its flyout; type 30 in Target bond length
   and press Return; hover and then click a Bond color swatch. After each, press a tool's one-key
   shortcut: the tool changes (the document has the keyboard).
9. Open Spin 3D on the molecule, drag, click outside to flatten, Undo once.
10. Drop one PNG from the file manager onto the page; Undo removes it.
11. Analyze > Molecular Inspector… with the molecule selected: the window opens and shows it. If
    Name to Structure is installed, convert "aspirin".
12. Right-click the molecule, Rotate molecule, type 90, Enter.
13. Open Preferences and close it, changing nothing.
14. Quit with an unsaved Untitled tab, relaunch: the tab is back with its drawing.

macOS only (Apple silicon and Intel builds): Edit > Undo and Edit > Redo from the app menu each act
exactly once; Cmd+S on a named file writes once; Control-click on the molecule opens the context
menu and does not start a drag; the red close button hides the window, and clicking the Dock icon
brings it back with the drawing; Cmd+Q with a palette open quits.

Windows only: the menu is on the document window and no palette has one; Ctrl+Y redoes; F5 and
Ctrl+R do not reload the page (the drawing and its Undo history stay), on the canvas, in a text box
and in a table cell. Palettes stay off the taskbar and leave keyboard focus on the drawing when
choosing a tool. The title-bar X quits and the relaunch restores the drawing. Open the same file
again with different letter case in its path, such as `HoldCase\A.chemdraft` and
`holdcase\a.chemdraft` in the same test folder. There is one tab. In a development build File >
Check for Updates… reports "Updates are off in development builds. Install the released ChemDraft
to get updates." For a branch, do these checks in the app launched from its worktree with
`pnpm dev`; a branch pass builds and installs no installer. Installer file-extension registration
and the installed-build menu churn wait for the release gate: there, run
`pnpm smoke:windows-menu-churn` against the installed release candidate built by
`.github/workflows/windows-release.yml`. Pass `--exe` with that installed executable if running
the smoke from a branch worktree.

Linux only (KDE Plasma under XWayland, and GNOME): with a molecule selected, Edit > Copy and
Edit > Paste chosen with the mouse work, and Edit > Cut removes it; Window > Minimize, Maximize /
Restore and Close Window act on the document window; the title shows the plain version; Ctrl+Y
redoes; F5 does not reload; click Target bond length and type 30: the digits go into the field;
closing the window saves the session as before and the relaunch restores it.
