/**
 * The block palette stays open: the category chosen (the first one to begin with) keeps its blocks
 * showing beside the category list, ready to drag out, instead of closing after each block, as in
 * Scratch-style editors. Clicking the open category again keeps it open. Search (which shows its own
 * results with no category chosen) is left alone while `searching()` says so.
 *
 * On a phone-width screen the open palette would cover half the program, so there it behaves as
 * Blockly does by default: a category opens its blocks, and they close once a block is dragged out.
 */
import * as Blockly from 'blockly';

/** A phone-width screen (the layout's own breakpoint, styles.css). */
const narrow = () => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 760px)').matches === true;

export function keepPaletteOpen(workspace: Blockly.WorkspaceSvg, searching: () => boolean = () => false): () => void {
  if (narrow()) return () => {};
  const flyout = workspace.getFlyout();
  if (flyout) flyout.autoClose = false;
  let last: string | null = null;
  const open = () => {
    const toolbox = workspace.getToolbox() as Blockly.Toolbox | null;
    if (!toolbox || searching()) return;
    const item = (last ? toolbox.getToolboxItemById(last) : null) ?? toolbox.getToolboxItems().find((i) => i.isSelectable());
    if (item && toolbox.getSelectedItem() !== item) toolbox.setSelectedItem(item as Blockly.ISelectableToolboxItem);
  };
  const listener = (e: Blockly.Events.Abstract) => {
    if (e.type !== Blockly.Events.TOOLBOX_ITEM_SELECT) return;
    const ev = e as Blockly.Events.ToolboxItemSelect;
    if (ev.newItem) last = ev.newItem;
    // Deselected (the open category clicked again, or the workspace clicked): open it again.
    else if (ev.oldItem && !searching()) setTimeout(open, 0);
  };
  workspace.addChangeListener(listener);
  // After the first render, open the first category.
  const t = setTimeout(open, 0);
  return () => {
    clearTimeout(t);
    workspace.removeChangeListener(listener);
  };
}
