# Homeboard: notes for AI coding assistants

Homeboard runs on a Raspberry Pi with Node 18 or newer and no npm dependencies. The app lives in
`homeboard/`. The Node server (`server.js`, `lib/`) serves the display and the `/admin` dashboard.
Both use plain HTML, CSS and JavaScript.

Calendar and tasks need no sign-in: a secret iCal link from Google Calendar or Outlook (`lib/ical.js` for the RRULE
reader, `lib/calendars.js` for the source list) and a Todoist API token (`lib/todoist.js`). There is no
Google OAuth anywhere in this project.

## Layout and data

- `public/style.css` handles portrait and landscape displays. In `public/admin/admin.css`, dropdowns
  and text fields share the `--control-height` minimum. On phones the tabs wrap under the header.
- `lib/ical.js` uses the Pi's local clock for events without a time zone, including repeats and
  exceptions. A repeating all-day event keeps the span between its original start and exclusive end.
- `lib/todoist.js` lists each task followed by its descendants. The display uses one indentation level
  for all subtasks, and each counts toward `tasks.maxItems`.
- `lib/data.js` passes the selected units to `lib/mock.js` for both the display and dashboard.
  Sample temperatures and wind speeds are converted before rounding.

The [test notes](tests/README.md) describe the local checks and which integrations use simulated data.

## Standing rules

- The Pi is meant for a home network you trust. **Ease of use and simplicity beat security.** Don't add or
  suggest hardening (extra auth, TLS, lockdown flags) unless asked. The dashboard password is optional and
  off by default.
- The intended reader of any guide or on-screen message is not a programmer: plain language, step by step,
  no jargon.
- Never claim something works if it has only been checked against a fake/mock. Say plainly what is
  verified and what isn't.
- Keep `homeboard/START-HERE.md` as the only setup guide and write it in plain language.
  Use `homeboard/README.md` for the technical reference. Don't create loose copies or duplicate guides.
- Don't redo everything for a small request; change only what was asked.
- Never use `pkill -f` in a shell you're running in (it can kill the session itself). Use `pkill -x <name>`.
