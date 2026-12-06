(() => {
  const endedFile = "service-ended.html";
  if (location.pathname.toLowerCase().endsWith(`/${endedFile}`)) return;

  // March 31, 2027 is the last service day in Japan time (JST).
  const expiresAt = Date.UTC(2027, 2, 31, 15, 0, 0);
  const openEndedPage = () => {
    document.documentElement.style.visibility = "hidden";
    location.replace(new URL(endedFile, document.baseURI).href);
  };
  const enforceExpiry = () => {
    if (Date.now() >= expiresAt) openEndedPage();
  };
  const scheduleCheck = () => {
    const remaining = expiresAt - Date.now();
    if (remaining <= 0) {
      openEndedPage();
      return;
    }
    // setTimeout is capped near 24.8 days in browsers, so schedule in chunks.
    setTimeout(scheduleCheck, Math.min(remaining + 25, 2_147_000_000));
  };

  enforceExpiry();
  scheduleCheck();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") enforceExpiry();
  });
})();
