export const PALETTE_EVENT = "cc:open-palette";
export const openPalette = () => window.dispatchEvent(new Event(PALETTE_EVENT));
