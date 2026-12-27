/**
 * Pressing the sticker, the divider or a button is no press "outside" for the page: a field being typed in keeps the cursor and
 * stays open (forms close on a `mousedown` past them, heard at the document). A native listener: React's own is heard later.
 */
export function onlyOurs(event: MouseEvent): void {
  event.preventDefault();
  event.stopPropagation();
}
