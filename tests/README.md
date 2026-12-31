# Tests

Plain Node, no framework, no dependencies, no network access needed. Run each one with `node tests/<file>`
from the project root (or from inside `tests/`; the paths inside each file are relative to itself).

- `ical_test.js` — unit tests for `lib/ical.js` (the calendar/RRULE reader): line folding and text escapes,
  all-day/UTC/floating/TZID times, `RRULE` DAILY/WEEKLY/
  MONTHLY/YEARLY with `INTERVAL`/`COUNT`/`UNTIL`/`BYDAY` (including `2TU`/`-1FR`)/`BYMONTHDAY`/`BYMONTH`/
  `BYSETPOS`/`WKST`, `EXDATE`, `RDATE`, `RECURRENCE-ID` overrides (moved/renamed/cancelled), declined-invite
  filtering, and a feed that isn't really an ICS file. Tests cover local and named time zones across a
  daylight saving change, and multi-day repeats that start before the visible window. One case uses
  RFC 5545's worked example.
- `calendars_test.js` — `lib/calendars.js` (the calendar source manager: add/rename/remove/test, never
  exposes the raw secret link) against `fake_calendar_server.js`, a tiny local HTTP server that serves
  canned `.ics` text.
- `todoist_test.js` — `lib/todoist.js` (the Todoist client and token storage) against
  `fake_todoist_server.js`, a tiny local HTTP server implementing enough of `GET /projects` and
  `GET /tasks` (cursor pagination, nested tasks, auth, a rate-limited mode) to exercise the client. `lib/todoist.js`
  reads its base URL from the `TODOIST_BASE` environment variable, which is how these tests point it at
  the fake instead of the real API.
- `weather_test.js` checks that the sample temperature, wind speed and five-day forecast follow unit
  changes on both the screen and the dashboard.
- `schedule_test.js` — daylight saving time in the screen-power schedule (`lib/power.js`) and time zone
  handling (`lib/system.js`), and the automatic restart (`lib/autorestart.js`) with a pretend clock and a
  pretend reboot. No Pi is really restarted.
- `setup_test.js` — the first-run setup: Wi-Fi (`lib/wifi.js`) against a pretend `nmcli`, the short address on
  port 80 and sharing it with diyHue (`lib/frontdoor.js`), and the screen staying on in the evening while
  Homeboard is being set up; also turning the picture (`lib/display.js`) against a pretend `wlr-randr`. Joining a real Wi-Fi network on a real Pi has not been tested.

All of the above pass on every run and don't touch the network, a real Pi, or any real account. What they
do **not** cover: HDMI-CEC, the Hue plug, diyHue, and actually switching the screen (`lib/display.js`,
`lib/hue.js`, `lib/huelight.js`, `lib/power.js`) have no automated tests here — they were checked by
reading the code carefully and, for the parts a real user could try, by hand against real hardware. Nor is
there a check against a real Google Calendar or Outlook feed or a real Todoist account, only the fakes above.
