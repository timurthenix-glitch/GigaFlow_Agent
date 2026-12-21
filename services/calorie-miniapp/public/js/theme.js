(function () {
  try {
    var tg = window.Telegram && window.Telegram.WebApp;
    var scheme = (tg && tg.colorScheme) ||
      (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.dataset.theme = scheme === "dark" ? "dark" : "light";
  } catch (error) {
    document.documentElement.dataset.theme = "light";
  }
})();
