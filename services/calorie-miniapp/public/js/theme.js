(function () {
  try {
    var tg = window.Telegram && window.Telegram.WebApp;
    var scheme = tg && tg.colorScheme;
    if (!scheme) {
      var raw = location.hash.slice(1) || location.search.slice(1);
      var get = new URLSearchParams(raw).get("tgWebAppThemeParams");
      if (get) {
        try {
          var bg = JSON.parse(get).bg_color;
          var match = /^#([0-9a-f]{6})$/i.exec(String(bg || ""));
          if (match) {
            var n = parseInt(match[1], 16);
            var lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
            scheme = lum < 0.45 ? "dark" : "light";
          }
        } catch (error) {
          scheme = "";
        }
      }
    }
    if (!scheme) {
      scheme = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    document.documentElement.dataset.theme = scheme === "dark" ? "dark" : "light";
  } catch (error) {
    document.documentElement.dataset.theme = "light";
  }
})();
