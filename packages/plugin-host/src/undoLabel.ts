/**
 * The undo label for a plugin write: `<name>: <label>`, naming the plugin once. A label that
 * already starts with `<name>: ` keeps that one prefix rather than gaining a second. `maxLength`
 * bounds only the plugin's own text, after any repeated prefix is removed.
 */
export function pluginUndoLabel(name: string, label: string, maxLength?: number): string {
  const prefix = `${name}: `;
  let own = label;
  while (own.startsWith(prefix)) own = own.slice(prefix.length);
  return prefix + (maxLength === undefined ? own : own.slice(0, maxLength));
}
