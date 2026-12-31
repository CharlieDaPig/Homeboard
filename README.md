# Homeboard

Homeboard is a self-hosted dashboard for the Raspberry Pi. It shows your calendar, to-do list, weather
and rotating background pictures on a portrait or landscape monitor.

## Just want to use it?

Pick one:

- **Ready-made SD card (easiest):** [download the card file](https://github.com/CharlieDaPig/Homeboard/releases/latest/download/homeboard.img.xz) (about 1.6 GB), put it on
  an SD card, and plug it into the Pi. The screen asks you the rest.
- **Standalone version**, for a Raspberry Pi you already set up yourself:
  [download homeboard.zip](https://github.com/CharlieDaPig/Homeboard/releases/latest/download/homeboard.zip).

The steps for both are in **[`homeboard/START-HERE.md`](homeboard/START-HERE.md)**, with no technical
background needed.

The [`homeboard` folder](homeboard) on `main` can include changes made since the latest downloads.
The [release notes](https://github.com/CharlieDaPig/Homeboard/releases/latest) describe the two downloads.

You can ignore the other items in this repository:

- **`image/`** — builds the ready-made card file.
- **`tests/`** — the automated test suite, only useful if you're changing the code.
- **`CLAUDE.md`** — notes for AI coding assistants (like Claude), not needed to run Homeboard.
