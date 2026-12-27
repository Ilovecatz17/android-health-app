// SPDX-License-Identifier: GPL-3.0-only
'use strict';
/* Material You colours. Android derives these from the wallpaper and MainActivity passes them in;
   the set below only covers a role the phone didn't supply. */
const FALLBACK_THEME = {"light": {"primary": "#006879", "on-primary": "#ffffff", "primary-c": "#a9edff", "on-primary-c": "#004e5b", "secondary-c": "#cee7ee", "on-secondary-c": "#334a50", "tertiary": "#565d7e", "on-tertiary": "#ffffff", "tertiary-c": "#dde1ff", "on-tertiary-c": "#3e4565", "surface": "#f5fafc", "sc-low": "#eff4f6", "sc": "#e9eff1", "sc-high": "#e4e9eb", "sc-highest": "#dee3e5", "on-surface": "#171d1e", "on-surface-v": "#3f484b", "outline": "#6f797b", "outline-v": "#bfc8cb", "error": "#ba1a1a", "error-c": "#ffdad6", "on-error-c": "#93000a", "a100": "#a9edff", "a300": "#68b6c9", "a500": "#2c8193", "a700": "#004e5b"}, "dark": {"primary": "#84d2e5", "on-primary": "#003640", "primary-c": "#004e5b", "on-primary-c": "#a9edff", "secondary-c": "#334a50", "on-secondary-c": "#cee7ee", "tertiary": "#bec5eb", "on-tertiary": "#272f4d", "tertiary-c": "#3e4565", "on-tertiary-c": "#dde1ff", "surface": "#0f1416", "sc-low": "#171d1e", "sc": "#1b2122", "sc-high": "#252b2d", "sc-highest": "#303637", "on-surface": "#dee3e5", "on-surface-v": "#bfc8cb", "outline": "#899295", "outline-v": "#3f484b", "error": "#ffb4ab", "error-c": "#93000a", "on-error-c": "#ffdad6", "a100": "#a9edff", "a300": "#68b6c9", "a500": "#2c8193", "a700": "#004e5b"}};
function applyTheme(json) {
  let got = {};
  try { got = JSON.parse(json); } catch (e) { /* use the fallback */ }
  const ok = v => /^#[0-9a-f]{6}$/i.test(v);
  const vars = mode => Object.entries(FALLBACK_THEME[mode]).map(([k, v]) => `--${k}:${got[mode] && ok(got[mode][k]) ? got[mode][k] : v}`).join(';');
  let el = document.getElementById('theme');
  if (!el) { el = document.createElement('style'); el.id = 'theme'; document.head.prepend(el); }
  el.textContent = `:root{${vars('light')}}@media (prefers-color-scheme:dark){:root{${vars('dark')}}}`;
}
applyTheme(Native.theme());
