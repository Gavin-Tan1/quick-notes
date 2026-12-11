/* prefs.js
 *
 * Quick Notes preferences — choose or create the notes file, and set an
 * optional toggle shortcut.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class QuickNotesPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        // Default location for picking and creating notes files.
        const documentsPath = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOCUMENTS)
            ?? GLib.get_home_dir();
        const documentsDir = Gio.File.new_for_path(documentsPath);

        const page = new Adw.PreferencesPage({
            title: _('Quick Notes'),
            icon_name: 'document-edit-symbolic',
        });
        window.add(page);

        // --- Notes file -----------------------------------------------------
        const fileGroup = new Adw.PreferencesGroup({
            title: _('Notes file'),
            description: _('The file your notes are read from and saved to.'),
        });
        page.add(fileGroup);

        const fileRow = new Adw.ActionRow({
            title: _('Current file'),
        });

        const updateSubtitle = () => {
            const path = settings.get_string('notes-file');
            fileRow.subtitle = path ? path : _('None selected');
        };
        updateSubtitle();
        settings.connect('changed::notes-file', updateSubtitle);

        const chooseButton = new Gtk.Button({
            label: _('Choose existing…'),
            valign: Gtk.Align.CENTER,
        });
        chooseButton.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({
                title: _('Choose a notes file'),
                initial_folder: documentsDir,
            });
            dialog.open(window, null, (self, result) => {
                try {
                    const file = self.open_finish(result);
                    if (file)
                        settings.set_string('notes-file', file.get_path());
                } catch (_e) {
                    // Dismissed.
                }
            });
        });

        const createButton = new Gtk.Button({
            label: _('Create new…'),
            valign: Gtk.Align.CENTER,
        });
        createButton.connect('clicked', () => {
            const dialog = new Gtk.FileDialog({
                title: _('Create a notes file'),
                initial_folder: documentsDir,
                initial_name: 'notes.md',
            });
            dialog.save(window, null, (self, result) => {
                try {
                    const file = self.save_finish(result);
                    if (!file)
                        return;
                    if (!file.query_exists(null))
                        file.create(Gio.FileCreateFlags.NONE, null).close(null);
                    settings.set_string('notes-file', file.get_path());
                } catch (_e) {
                    // Dismissed, or the file could not be created.
                }
            });
        });

        fileRow.add_suffix(chooseButton);
        fileRow.add_suffix(createButton);
        fileGroup.add(fileRow);

        // --- Shortcut -------------------------------------------------------
        const shortcutGroup = new Adw.PreferencesGroup({
            title: _('Keyboard shortcut'),
            description: _('Optional global shortcut to open and close the notepad. ' +
                'Use the form <Super>N. Leave empty to disable.'),
        });
        page.add(shortcutGroup);

        const shortcutRow = new Adw.EntryRow({
            title: _('Toggle shortcut'),
        });
        const current = settings.get_strv('toggle-shortcut');
        shortcutRow.text = current.length > 0 ? current[0] : '';

        shortcutRow.connect('apply', () => {
            const text = shortcutRow.text.trim();
            if (text === '') {
                settings.set_strv('toggle-shortcut', []);
                return;
            }
            const [ok, key] = Gtk.accelerator_parse(text);
            if (ok && key !== 0)
                settings.set_strv('toggle-shortcut', [text]);
            else
                shortcutRow.text = ''; // Reject invalid accelerators.
        });

        shortcutGroup.add(shortcutRow);
    }
}
