// On phones the editor sits below the list. A tap on a row asks the editor to scroll into view
// once it has loaded; page loads and desktop clicks don't.
let wanted = false;

export function requestDetailScroll() {
  wanted = typeof window !== "undefined" && window.innerWidth < 1024;
}

export function takeDetailScroll(): boolean {
  const w = wanted;
  wanted = false;
  return w;
}

// A reminder made with "New reminder" opens with its title selected, ready to type over.
let titleWanted = false;

export function requestTitleFocus() {
  titleWanted = true;
}

export function takeTitleFocus(): boolean {
  const w = titleWanted;
  titleWanted = false;
  return w;
}
