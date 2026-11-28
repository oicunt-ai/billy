(() => {
  try {
    const preference = window.localStorage.getItem("billy-appearance");
    if (preference === "light" || preference === "dark") {
      document.documentElement.dataset.appearance = preference;
    }
  } catch {
    // CSS uses the system appearance when storage is unavailable.
  }
})();
