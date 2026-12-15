# Tiróma Studio

Tiróma Studio is a local-first writing and worldbuilding workspace for novels and series. It keeps prose in plain UTF-8 Markdown and project metadata in JSON. The app opens in a browser and runs on your computer. Writing, editing, import, and local backups work without an account.

## Start Tiróma Studio

Install Python 3.11 or later. The [v0.2.3 release](https://github.com/derek-corcoran-barrios/tiroma-studio/releases/tag/v0.2.3) includes a Python package with the browser interface already built. Download the `.whl` file and install it in a virtual environment. For example, on Linux or macOS:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install ./tiroma_studio-0.2.3-py3-none-any.whl
.venv/bin/python -m studio --open
```

Open [Tiróma Studio](http://127.0.0.1:8765) in your browser. The installer needs the internet to fetch Python dependencies. Writing and worldbuilding work offline after installation.

### Build from GitHub source

Install Git and Node.js 22.12 or later in addition to Python.

```sh
git clone https://github.com/derek-corcoran-barrios/tiroma-studio.git
cd tiroma-studio
python3 -m venv .venv
.venv/bin/python -m pip install -e ".[test]"
npm --prefix frontend ci
npm --prefix frontend run build
.venv/bin/python -m studio --open
```

Open [Tiróma Studio](http://127.0.0.1:8765) in your browser. The sample universe, *The Tidebound Chronicles*, opens on first run. Use the universe menu to create or open a project. Pass `--empty` on first launch to skip the sample.

On Windows, run `py -3 -m venv .venv` and use `.venv\Scripts\python.exe` in place of `.venv/bin/python`. The two npm commands stay the same. Linux is the primary development platform. The CI configuration exercises Python on Linux, macOS, and Windows.

### Run with Docker

With Docker Compose installed, run `docker compose up --build` and open [Tiróma Studio](http://127.0.0.1:8765). The Compose configuration keeps project files in the local `./data` folder. This is a private, single-user service. Keep it on loopback or use a trusted network and an authenticating reverse proxy.

### Bring your InkSpine project

1. In InkSpine, open **Preferences → Project → Backup → Export archive** to create a `.inkspine` file. You can also use its original project folder or a Markdown quick-export ZIP.
2. In Tiróma Studio, click **Import** and choose the archive or folder.
3. Check chapter order, character entries, and any linked figures in the imported universe before relying on the migration.

The importer reads the documented InkSpine folder layout. It recognizes numbered chapters, book folders, front and back matter, character and location notes, lore, factions, ideas, notes and tasks. It maps supported draft fields, cast and locations, relationships, and arc placements. The original files, images, and sidecars remain available in `imports/original/` inside the new universe. InkSpine’s archive export excludes its saved versions. Source-only features such as export presets remain in the original metadata. Import also accepts individual Markdown, text, DOCX, EPUB, HTML, and CSV or JSON entry records. DOCX, EPUB, and HTML imports require [Pandoc](https://pandoc.org/installing.html). [InkSpine’s documented project layout](https://inkspine.app/blog/why-your-book-lives-in-plain-files)

For a local folder that your browser’s folder picker cannot include in full, use the command line so hidden metadata folders are copied as well.

```sh
.venv/bin/python -m studio --import-project "/path/to/InkSpine project"
```

### Back up to Google Drive

The app creates dated `.tiroma` archives as you work. **Settings → Back up now** makes an immediate archive. Each archive contains Markdown, JSON, original imports, attachments, and Tiróma snapshots. A second device can download an archive and open it with **Import**.

**Linux, macOS, and Windows with rclone**

1. Install [rclone](https://rclone.org/install/) and run `rclone config`. Add a Google Drive remote named `gdrive` and sign in. Consult the Google Drive guide for creating a client ID and choosing a scope.
2. Launch Tiróma Studio with `--drive "gdrive:Tiróma Backups"`. An example on Linux or macOS is `.venv/bin/python -m studio --drive "gdrive:Tiróma Backups"`.
3. Create a backup in **Settings**, then click **Copy backups to Google Drive** to test the connection. Settings shows the most recent successful copy or an error. Future archives are copied in the background while Tiróma Studio is running.

Each universe has its own folder under the remote destination. The app uses an append-only archive copy. Opening the same live universe across devices still requires exchanging copies deliberately. Local drafts, database caches, and Drive credentials are kept outside the backup transport. [rclone Google Drive setup](https://rclone.org/drive/)

**With a local Google Drive folder on macOS or Windows**

Use `--mirror "/path/to/Google Drive/Tiróma Backups"` to copy completed archives to a folder managed by Drive for desktop. Keep the active library on a local disk. [Drive for desktop mirroring](https://support.google.com/drive/answer/13401938)

### Edit encyclopedia entries and change appearance

The formatted editor and Reading mode show the encyclopedia name for each recognized `@tag`. Open the Markdown view to edit the tag itself.

Open an entry to see its short description and its Markdown notes in the editor. Editing the description saves it when you leave the field. The moon button at the top switches to Night mode and returns to your previous Light or Parchment theme when you click it again.

### Generate character and place names

Open **Workbench → Name generator**. Use **Import naming rules** to bring in one or more R or JSON naming banks. The Python importer reads literal `name_bank <- list(...)` definitions. It supports character prefixes or suffixes, optional naming patterns, place types, and the simpler `start` / `end` format. The app can generate names and import these tables without R installed.

Generate a batch, copy it, or use **Create proposed entry** to put one name in the encyclopedia. Naming rules belong to the current universe and travel with its portable backups.

### Reopen and save your projects

Run `python -m studio --open` using the Python environment where you installed Tiróma Studio. It opens the local app in your regular browser. To reopen a library stored in a custom directory, use the same path each time with `--home "/path/to/library"`. The app uses that directory to find all its universes.

The editor saves as you type. Wait for **Saved locally** at the bottom of the editor before closing it. The library stores your manuscript in `universes/<universe-id>/text/` and its metadata in `universe.json`. To take a copy elsewhere, open **Settings → Back up now**, then download the newest backup from the list. You can restore a `.tiroma` archive through **Import**.

### Export a manuscript

The **Export** workspace previews an entire manuscript, a book, or an individual document. Markdown export is built in. Install Pandoc for HTML, Word, EPUB, and PDF. PDF generation uses Pandoc 3.1 or later and Tiróma Studio’s included PDF engine. You can also print the preview to PDF from your browser. Export supports title, author, table of contents, and PDF page size. Known `@tags` display the encyclopedia entry’s name in exported text, including tags imported from InkSpine.

## Development

```sh
.venv/bin/python -m pytest
npm --prefix frontend run build
cd frontend
npx playwright install chromium
npm test
```

See [the storage and API design](docs/architecture.md) and [the implementation stages](docs/roadmap.md). Licensed under [Apache 2.0](LICENSE).
