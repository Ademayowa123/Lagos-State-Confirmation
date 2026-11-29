/* ==========================================================================
   theme.js - light / dark mode

   Loaded in the <head> of every page, so the right theme is applied before
   anything is drawn (no flash of the wrong colours).

   - The choice is remembered in this browser (localStorage).
   - Until a choice is made, the device's own light / dark setting is used.
   - The toggle button is added automatically:
       header pages  -> inside the header, just before Log out
       landing page  -> just before the Log in button
       login page    -> floating at the top right
   ========================================================================== */

(function () {
  var saved = null;
  try {
    saved = localStorage.getItem("theme");
  } catch (e) {
    // storage not available: fall back to the device setting
  }

  var dark = saved ? saved === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
})();

// Switches between light and dark and remembers the choice
function toggleTheme() {
  var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);

  try {
    localStorage.setItem("theme", next);
  } catch (e) {
    // storage not available: the choice lasts until the page is closed
  }

  syncThemeButtons();
}

// Keeps the button's label and tooltip in step with the current theme
function syncThemeButtons() {
  var dark = document.documentElement.getAttribute("data-theme") === "dark";
  var label = dark ? "Switch to light mode" : "Switch to dark mode";

  document.querySelectorAll(".theme-toggle").forEach(function (b) {
    b.setAttribute("aria-label", label);
    b.title = label;
  });
}

// Builds the button and puts it in the right place on the page
function addThemeButton() {
  var btn = document.createElement("button");
  btn.type = "button";
  btn.className = "theme-toggle";
  btn.onclick = toggleTheme;
  btn.innerHTML =
    '<svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>' +
    '</svg>' +
    '<svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="12" cy="12" r="4"/>' +
      '<path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>' +
    '</svg>';

  var host = document.querySelector(".top .right") || document.querySelector(".nav-actions");

  if (host) {
    // Just before the first button or link (Log out / Log in)
    host.insertBefore(btn, host.querySelector("button, a"));
  } else {
    btn.classList.add("floating");
    document.body.appendChild(btn);
  }

  syncThemeButtons();
}

document.addEventListener("DOMContentLoaded", addThemeButton);
