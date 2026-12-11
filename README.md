# Quick Notes

A GNOME Shell extension that puts a small notepad in the top panel. Click the paper icon, type a note, and it saves to a text or Markdown file you pick.

## What it does

The extension adds its own button to the top panel, next to your other extension icons. One click opens a notepad showing the current contents of your chosen file. You edit the text in place and it writes back to the file. There is no separate "add a note" box; the popup is a small editor bound to one file.

Edits save on their own about a second after you stop typing, and again when you close the popup. There is also a save button if you want to write immediately. Each time you open the popup it reloads the file from disk, so you see changes you made elsewhere.

The file you pick is remembered across logout and reboot. Until you pick one, the popup shows a short message and a button that opens the settings.

## Requirements

GNOME Shell 45, 46, or 47. It works on Wayland and X11. Built and tested on Ubuntu with GNOME 46.

## Install from source

Clone the repository and copy it into the extensions directory under the extension's UUID:

```sh
git clone https://github.com/Gavin-Tan1/quick-notes.git
cd quick-notes
install -d ~/.local/share/gnome-shell/extensions/quick-notes@local
cp -r extension.js prefs.js metadata.json stylesheet.css schemas icons \
  ~/.local/share/gnome-shell/extensions/quick-notes@local/
glib-compile-schemas ~/.local/share/gnome-shell/extensions/quick-notes@local/schemas/
```

Reload GNOME Shell so it sees the new extension:

- On X11, press Alt+F2, type `r`, and press Enter.
- On Wayland, log out and back in. The shell cannot reload in place on Wayland.

Then enable it:

```sh
gnome-extensions enable quick-notes@local
```

## Usage

Click the paper icon in the top panel to open the notepad. Type your notes. They save on their own, and again when the popup closes.

To choose the file, click the gear icon in the popup, or open the settings directly:

```sh
gnome-extensions prefs quick-notes@local
```

In settings you can pick an existing file or create a new one. New files default to a `.md` name, but any file works, including `.txt`. You can also set a keyboard shortcut that opens and closes the notepad. Leave the shortcut empty to turn it off.

## How saving works

Notes are written straight to the file you chose. The extension replaces the file's contents with whatever is in the editor, so the file always matches what the popup shows. If the file's folder does not exist yet, it is created on the first save. If the file itself does not exist, it is created the first time you type.

Because the popup reloads from disk when it opens, editing the same file in another program is fine. The last save wins, so avoid editing it in two places at the same moment.

## Large files

Files are read and written without blocking the shell. A file over 5 MB is not opened automatically, because loading it pulls the whole thing into the desktop shell and can slow it down. Instead the popup shows a warning with a Load anyway button. If you know what you are doing, that button opens it and lets you edit it like any other file.

## Settings

The extension stores two values with GSettings under `org.gnome.shell.extensions.quick-notes`:

- `notes-file`: the absolute path of the active file.
- `toggle-shortcut`: the keyboard shortcut, or empty for none.

## Packaging

To build a zip you can install with `gnome-extensions install`:

```sh
gnome-extensions pack --force \
  --extra-source=icons \
  --schema=schemas/org.gnome.shell.extensions.quick-notes.gschema.xml
```

## Uninstall

```sh
gnome-extensions disable quick-notes@local
rm -rf ~/.local/share/gnome-shell/extensions/quick-notes@local
```

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).
