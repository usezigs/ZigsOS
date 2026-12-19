// The saved appearance (app-theme.js) applies before the first paint. This is a classic script in
// the head: the page modules run only after the whole module graph has loaded.
try {
  const theme = localStorage.getItem("zf-theme");
  if (theme === "dark" || theme === "light") {
    document.documentElement.dataset.theme = theme;
    // The browser bar takes the page colour of the saved choice, not of the device setting.
    const bar = document.createElement("meta");
    bar.name = "theme-color";
    bar.content = theme === "light" ? "#f5f4f1" : "#050508";
    bar.dataset.chosen = "";
    document.head.prepend(bar);
  }
} catch {
  // No storage: the device setting stays.
}
