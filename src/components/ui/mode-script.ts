/** localStorage key for the colour mode: "light", "dark" or "system" (missing = "dark"). */
export const MODE_KEY = "houston.mode";

/** Runs before first paint (root layout <head>): sets <html data-mode> so the page never flashes the wrong mode. */
export const MODE_SCRIPT = `(function(){try{var m=localStorage.getItem("${MODE_KEY}")||"dark";if(m==="system")m=matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";document.documentElement.dataset.mode=m==="light"?"light":"dark"}catch(e){}})()`;
