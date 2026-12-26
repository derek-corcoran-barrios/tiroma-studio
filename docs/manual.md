# Tiróma Studio user manual

[Download version 0.3.0](https://github.com/derek-corcoran-barrios/tiroma-studio/releases/tag/v0.3.0) · [Desktop installation](../README.md#start-tiróma-studio) · [Android installation](#install-on-android) · [Google Drive](#back-up-to-google-drive) · [Transfer or restore](#move-between-devices)

## Open your writing

**Linux, macOS and Windows.** Start Studio with the same launcher and library folder you used last time. If your desktop has a Tiróma Studio shortcut, opening it starts the app and opens your browser. If you installed from the command line, open a terminal in the folder containing your virtual environment and use the same command you used during setup.

```sh
.venv/bin/python -m studio --open
```

If you use a custom library, include its path every time. For example, if the library is the folder called `data` in your current directory, run `.venv/bin/python -m studio --home ./data --open`. On Windows use `.venv\Scripts\python.exe`. Leave the terminal open while working. If Studio is already running, go to [the local workspace](http://127.0.0.1:8765/).

**Android.** Open Tiróma Studio from your app drawer. The app runs on your phone and works offline. You can leave the computer switched off.

**Select a project.** Use the globe and project name at the top to switch universes. If all you see is *The Tidebound Chronicles*, you are looking at the sample. On desktop, check **Settings → Library folder** before assuming your project is missing. On a new device, [import a backup](#move-between-devices).

## Find your files

| What you want | Where to look |
| --- | --- |
| Your working library | **Settings → Local storage and backups → Library folder** on desktop |
| The actual Markdown files | Inside the library, open `universes/<universe-id>/text/`. Match a document ID to its title in `universe.json` |
| A dated local backup | **Settings → Local backups for this universe** shows the desktop directory and a list of downloadable copies |
| A backup with the project name in the filename | **Drive → Download backup** on desktop, or **Save to Drive or device** on Android |
| A manual desktop Drive upload | **My Drive → Tiróma Studio Backups**. Use **Open backup folder in Google Drive** when shown |
| A file saved from Android or uploaded by hand | The Drive folder or device folder chosen at save time |
| A copy made using the optional desktop startup settings | Check **Settings** for the configured backup mirror or remote destination |

Studio uses IDs so that titles can change without breaking references. Keep the live library on a local disk. The active document saves as you type. Wait for **Saved locally** before closing Studio. On Android, the working library belongs to the app. Uninstalling it or clearing its storage can remove your local projects and local backups.

**A complete transfer takes one .tiroma file per universe.** This is a ZIP archive holding the Markdown, project metadata, attachments, original imports and version history. Keep it private. Anyone with a copy can open the contents. You can inspect a duplicate with an archive manager if Studio is unavailable. A manuscript PDF or Markdown export contains only the selected material.

## Back up to Google Drive

### Desktop

1. Open your project and check the universe name at the top. Wait for **Saved locally**.
2. Click the cloud button **Drive** in the top bar, or **Settings → Sync with Google Drive**.
3. On first use, click **Connect Google Drive**. Choose the intended Google account in the browser on the computer running Studio. The sign-in screen identifies rclone, the utility that transfers the files. Studio requests access to files used by rclone. Finish within three minutes and return to Studio.
4. Click **Upload backup**. Studio creates a fresh local archive of the active universe and sends that copy to **My Drive → Tiróma Studio Backups**.
5. Look for **Backup uploaded to Google Drive**. Check the last successful upload time and filename. When Drive supplies a folder ID, you can open the folder directly from Studio.

![The desktop Drive dialog showing the destination and separate connection and download controls](images/desktop-drive.png)

The connection is specific to this universe on this computer. You can click **Disconnect** to remove its local sign-in file. Existing Drive backups remain. Imported copies have their own IDs and can be connected separately. The manual button uploads only when you request it. [Optional automatic desktop copying](../README.md#automatic-desktop-copies) is configured separately.

**If Connect Google Drive is missing**, install [rclone](https://rclone.org/install/) on the computer running Studio, then restart Studio. Place the executable on the system path or next to the Python executable in the virtual environment. You can also choose **Download backup** and use **New → File upload** in the Drive folder of your choice. An earlier backup uploaded manually stays in its original folder.

**If an upload fails**, check **Settings** for the newest local archive. Retry after reconnecting to the internet. If Google access has expired, disconnect and reconnect the universe. The last successful upload date stays unchanged on failure. Check the Google account shown in Drive if a folder link reports an access problem.

### Android

1. Wait for **Saved locally**. Tap the cloud arrow in the top bar.
2. Tap **Save to Drive or device**. In the Android file picker, open the navigation menu and choose **Drive**, your account and the destination folder. To keep your copies together, choose the folder you use on desktop.
3. Keep the dated filename ending in `.tiroma`, tap **Save**, and check the Drive app for the completed upload. If Drive is missing, save in **Downloads**, then use the Drive app to upload the file.
4. To take an existing local version with you, open **Settings** and tap a dated archive.

<p>
  <img src="images/android-writing.png" alt="Android editor with the cloud arrow beside the project title" width="300">
  <img src="images/android-backup.png" alt="Android backup dialog showing Save to Drive or device" width="300">
</p>

Android hands the file to the selected storage provider. When offline, the provider may wait until the phone reconnects. A local save message alone does not confirm that a cloud upload has finished.

## Install on Android

1. Download [Tiroma-Studio-0.3.0.apk](https://github.com/derek-corcoran-barrios/tiroma-studio/releases/download/v0.3.0/Tiroma-Studio-0.3.0.apk) from the project's GitHub release on your phone. The app targets 64-bit ARM and x86-64 devices running Android 8 or newer. Keep Android System WebView up to date.
2. Open the downloaded APK. If Android asks, allow the browser or Files app to install this package, then tap **Install**. You can turn that permission off again afterwards.
3. Tap **Open**. The installer contains the fictional sample. Follow the transfer steps below to open your own writing.
4. Before updating, save a fresh copy outside the app. Install the new release over the existing one. If Android reports a signing mismatch, keep the existing app installed until you have verified an external backup.

The [release](https://github.com/derek-corcoran-barrios/tiroma-studio/releases/tag/v0.3.0) includes a SHA256SUMS file for both installers. From the directory containing both downloads and that file, Linux users can run `sha256sum -c SHA256SUMS`.

## Move between devices

Work on one device at a time. Sync transfers dated copies. It does **not** merge edits or automatically replace an existing universe.

1. On the device you just used, upload the current universe or save a fresh `.tiroma` archive.
2. On the other device, choose **Import → Choose files**. On Android, use the file picker to select the archive in Drive or Downloads. On desktop, download it from Drive first. If Drive shows a ZIP preview, download the whole file.
3. Give this copy a recognizable name if desired. Choose **Import project**. The new universe opens with the same internal document IDs and its own project ID.
4. Open the last chapter you edited and verify the last few lines, notes and attachments. Use the universe menu to return to an earlier copy.
5. After writing on this device, create a new dated archive before switching back. If both devices have changes, keep both backups, import them separately and compare the affected passages before continuing.

For an occasional restore on the same computer, use **Settings → Import or restore a universe**. There is no need to reimport after a normal local save.

## Write and plan

- **Manuscript** contains the book outline. Use the plus button to add a chapter or scene. Choose its parent under **Place inside**. Use the three-dot menu to duplicate, move or archive it.
- **Reading mode** and the formatted editor display recognized character tags as names. Markdown view (`</>`) shows the saved tag. If it displays literally in the formatted view, check the entry's aliases and possible duplicate names.
- **Encyclopedia** and **Characters** open the entry's short description and longer notes. Use **Edit details** for aliases, fields, canon status and source. Choose **Save details** to apply the form.
- **Workbench → Add note or task** lets you choose the type **task**. Give it a short title and click **Create task**. In **Edit details**, choose a **Linked item** and save. Selecting the task under **Dashboard → Open tasks** opens that item. The Dashboard also includes a writing timer.
- **Plot** organizes chapters and threads. **Timeline** separates event chronology from reader order. **Relationships** connects entries in the same universe.
- **Maps → Add map** accepts an image. Use **Place marker** to link a location to a document or entry. To exchange a GeoJSON FeatureCollection with another mapping tool, use image units with the origin at the bottom left, x increasing right and y increasing up. **Scale per pixel** controls distance measurement.
- **Revision → Versions** lets you name a snapshot, compare it with the current text and restore the selected text. **Revision → Continuity** flags potential issues for review.
- **Export** previews the manuscript. For Word, EPUB, HTML and typeset PDF use the desktop app with Pandoc. Android offers Markdown export and a system print dialog. Choose **Save as PDF** in the print dialog when available.

For unsupported features and development plans, see the [roadmap](roadmap.md). For technical details, see [storage and recovery](architecture.md) and the [Android build guide](../android/README.md).
