/* extension.js
 *
 * Quick Notes — a one-click notepad in the GNOME top panel.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 2 of the License, or
 * (at your option) any later version.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import GObject from 'gi://GObject';
import St from 'gi://St';
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

const SAVE_DELAY_MS = 1000;
const MAX_FILE_BYTES = 5 * 1024 * 1024; // Refuse to load files larger than this.

const QuickNotesIndicator = GObject.registerClass(
class QuickNotesIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'Quick Notes', false);

        this._extension = extension;
        this._settings = extension.getSettings();
        this._saveTimeoutId = 0;
        this._focusId = 0;
        this._fileChangedId = 0;
        this._loading = false;
        this._blocked = false;
        this._destroyed = false;
        this._loadCancellable = null;
        this._currentFile = null;

        const gicon = Gio.icon_new_for_string(
            GLib.build_filenamev([extension.path, 'icons', 'paper-symbolic.svg']));
        this.add_child(new St.Icon({
            gicon,
            style_class: 'system-status-icon',
        }));

        this._buildMenu();

        this._openStateId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
            if (isOpen)
                this._onOpen();
            else
                this._onClose();
        });

        // When the file is picked or created in settings, jump straight to
        // the notepad instead of making the user reopen it by hand.
        this._fileChangedId = this._settings.connect('changed::notes-file', () => {
            if (this.menu.isOpen)
                this._onOpen();
            else
                this.menu.open();
        });
    }

    _buildMenu() {
        const item = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            style_class: 'quick-notes-item',
        });

        const box = new St.BoxLayout({
            vertical: true,
            style_class: 'quick-notes-box',
            x_expand: true,
        });

        // Header: active file name + path.
        this._header = new St.Label({
            text: _('Quick Notes'),
            style_class: 'quick-notes-header',
        });
        box.add_child(this._header);

        this._pathLabel = new St.Label({
            text: '',
            style_class: 'quick-notes-path',
        });
        box.add_child(this._pathLabel);

        // Empty state (no file chosen yet).
        this._emptyBox = new St.BoxLayout({
            vertical: true,
            style_class: 'quick-notes-empty',
            x_expand: true,
        });
        this._emptyBox.add_child(new St.Label({
            text: _('No notes file selected yet.'),
        }));
        const chooseButton = new St.Button({
            label: _('Choose file…'),
            style_class: 'quick-notes-choose',
            x_align: Clutter.ActorAlign.CENTER,
        });
        chooseButton.connect('clicked', () => this._openPrefs());
        this._emptyBox.add_child(chooseButton);
        box.add_child(this._emptyBox);

        // Large-file warning state (shown instead of the editor).
        this._warnBox = new St.BoxLayout({
            vertical: true,
            style_class: 'quick-notes-empty',
            x_expand: true,
        });
        this._warnLabel = new St.Label({text: ''});
        this._warnLabel.clutter_text.set_line_wrap(true);
        this._warnBox.add_child(this._warnLabel);
        const loadAnywayButton = new St.Button({
            label: _('Load anyway'),
            style_class: 'quick-notes-choose',
            x_align: Clutter.ActorAlign.CENTER,
        });
        loadAnywayButton.connect('clicked', () => this._loadAnyway());
        this._warnBox.add_child(loadAnywayButton);
        this._warnBox.hide();
        box.add_child(this._warnBox);

        // Editor.
        this._entry = new St.Entry({
            style_class: 'quick-notes-entry',
            x_expand: true,
            y_expand: false,
            y_align: Clutter.ActorAlign.START,
            can_focus: true,
        });
        const clutterText = this._entry.clutter_text;
        clutterText.set_single_line_mode(false);
        clutterText.set_activatable(false);
        clutterText.set_editable(true);
        clutterText.set_selectable(true);
        clutterText.set_line_wrap(true);
        clutterText.set_line_wrap_mode(Pango.WrapMode.WORD_CHAR);
        clutterText.connect('text-changed', () => this._scheduleSave());

        const entryBox = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.START,
        });
        entryBox.add_child(this._entry);

        this._scroll = new St.ScrollView({
            style_class: 'quick-notes-scroll',
            x_expand: true,
            y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        this._scroll.add_child(entryBox);
        box.add_child(this._scroll);

        // Footer: status text + save + settings.
        const footer = new St.BoxLayout({
            style_class: 'quick-notes-footer',
            x_expand: true,
        });
        this._status = new St.Label({
            text: '',
            style_class: 'quick-notes-status',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        footer.add_child(this._status);

        const saveButton = this._iconButton('document-save-symbolic', _('Save now'));
        saveButton.connect('clicked', () => this._saveNow());
        footer.add_child(saveButton);

        const settingsButton = this._iconButton('emblem-system-symbolic', _('Settings'));
        settingsButton.connect('clicked', () => this._openPrefs());
        footer.add_child(settingsButton);

        box.add_child(footer);

        item.add_child(box);
        this.menu.addMenuItem(item);
    }

    _iconButton(iconName, accessibleName) {
        return new St.Button({
            style_class: 'quick-notes-btn',
            can_focus: true,
            accessible_name: accessibleName,
            child: new St.Icon({
                icon_name: iconName,
                style_class: 'popup-menu-icon',
            }),
        });
    }

    _openPrefs() {
        this.menu.close();
        this._extension.openPreferences();
    }

    _onOpen() {
        const path = this._settings.get_string('notes-file');

        if (!path) {
            this._emptyBox.show();
            this._warnBox.hide();
            this._scroll.hide();
            this._header.text = _('Quick Notes');
            this._pathLabel.text = '';
            this._status.text = '';
            return;
        }

        this._emptyBox.hide();
        this._warnBox.hide();
        this._scroll.show();

        const file = Gio.File.new_for_path(path);
        this._currentFile = file;
        this._header.text = file.get_basename();
        const parent = file.get_parent();
        this._pathLabel.text = parent ? parent.get_path() : path;

        // Start from a clean, editable box and grab focus right away. The
        // contents load asynchronously, so a slow or stalled file cannot
        // freeze the shell while the popup opens.
        this._blocked = false;
        this._entry.clutter_text.set_editable(true);
        this._loading = true;
        this._entry.set_text('');
        this._loading = false;
        this._status.text = '';
        this._grabEntryFocus();

        this._loadFile(file);
    }

    _loadFile(file) {
        const cancellable = this._newLoadCancellable();

        file.query_info_async(
            Gio.FILE_ATTRIBUTE_STANDARD_SIZE,
            Gio.FileQueryInfoFlags.NONE,
            GLib.PRIORITY_DEFAULT,
            cancellable,
            (source, res) => {
                if (this._destroyed || cancellable.is_cancelled())
                    return;

                let info;
                try {
                    info = source.query_info_finish(res);
                } catch (_e) {
                    // No file yet; it is created on first save. Start empty.
                    this._applyLoadedText('');
                    return;
                }

                if (info.get_size() > MAX_FILE_BYTES) {
                    // Do not load it automatically: it would pull a big file
                    // into the shell. Warn, and let the user load it anyway.
                    this._blocked = true;
                    this._entry.clutter_text.set_editable(false);
                    this._showLargeWarning(info.get_size());
                    return;
                }

                this._readContents(file, cancellable);
            });
    }

    // Load a file regardless of size, after the user asks for it explicitly.
    _loadAnyway() {
        if (!this._currentFile)
            return;

        this._blocked = false;
        this._warnBox.hide();
        this._scroll.show();
        this._entry.clutter_text.set_editable(true);
        this._grabEntryFocus();
        this._readContents(this._currentFile, this._newLoadCancellable());
    }

    _readContents(file, cancellable) {
        file.load_contents_async(cancellable, (source, res) => {
            if (this._destroyed || cancellable.is_cancelled())
                return;

            let text = '';
            try {
                const [ok, contents] = source.load_contents_finish(res);
                if (ok)
                    text = new TextDecoder().decode(contents);
            } catch (e) {
                logError(e, 'QuickNotes: failed to read notes file');
            }
            this._applyLoadedText(text);
        });
    }

    _newLoadCancellable() {
        if (this._loadCancellable)
            this._loadCancellable.cancel();
        this._loadCancellable = new Gio.Cancellable();
        return this._loadCancellable;
    }

    _showLargeWarning(size) {
        const mb = (size / (1024 * 1024)).toFixed(1);
        this._warnLabel.text =
            `This file is ${mb} MB. Opening it here loads all of it into ` +
            'the desktop shell and can slow it down. Load it only if you ' +
            'know what you are doing.';
        this._scroll.hide();
        this._warnBox.show();
    }

    _applyLoadedText(text) {
        if (this._destroyed)
            return;

        this._loading = true;
        this._entry.set_text(text);
        this._loading = false;

        // Put the cursor at the end so typing continues where it left off.
        const length = this._entry.get_text().length;
        this._entry.clutter_text.set_selection(length, length);
    }

    _grabEntryFocus() {
        if (this._focusId)
            GLib.source_remove(this._focusId);

        // Defer so the popup is mapped before we move key focus into it;
        // grabbing too early silently fails and leaves the box untypable.
        this._focusId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
            this._focusId = 0;
            global.stage.set_key_focus(this._entry.clutter_text);
            return GLib.SOURCE_REMOVE;
        });
    }

    _onClose() {
        if (this._focusId) {
            GLib.source_remove(this._focusId);
            this._focusId = 0;
        }
        if (this._loadCancellable) {
            this._loadCancellable.cancel();
            this._loadCancellable = null;
        }
        this._cancelPendingSave();
        this._saveNow();
    }

    _scheduleSave() {
        if (this._loading || this._blocked)
            return;

        this._cancelPendingSave();
        this._saveTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SAVE_DELAY_MS, () => {
            this._saveTimeoutId = 0;
            this._saveNow();
            return GLib.SOURCE_REMOVE;
        });
    }

    _cancelPendingSave() {
        if (this._saveTimeoutId) {
            GLib.source_remove(this._saveTimeoutId);
            this._saveTimeoutId = 0;
        }
    }

    _saveNow() {
        if (this._blocked)
            return;

        const path = this._settings.get_string('notes-file');
        if (!path)
            return;

        const file = Gio.File.new_for_path(path);
        const text = this._entry.get_text() ?? '';
        const bytes = new GLib.Bytes(new TextEncoder().encode(text));

        // Async, so a slow disk does not block the shell.
        file.replace_contents_bytes_async(
            bytes,
            null,
            false,
            Gio.FileCreateFlags.NONE,
            null,
            (source, res) => {
                if (this._destroyed)
                    return;
                try {
                    source.replace_contents_finish(res);
                    this._status.text = _('Saved');
                } catch (e) {
                    this._status.text = _('Could not save');
                    logError(e, 'QuickNotes: failed to save notes file');
                }
            });
    }

    destroy() {
        this._destroyed = true;
        if (this._loadCancellable) {
            this._loadCancellable.cancel();
            this._loadCancellable = null;
        }
        if (this._focusId) {
            GLib.source_remove(this._focusId);
            this._focusId = 0;
        }
        this._cancelPendingSave();
        if (this._fileChangedId) {
            this._settings.disconnect(this._fileChangedId);
            this._fileChangedId = 0;
        }
        if (this._openStateId) {
            this.menu.disconnect(this._openStateId);
            this._openStateId = 0;
        }
        super.destroy();
    }
});

export default class QuickNotesExtension extends Extension {
    enable() {
        this._settings = this.getSettings();

        this._indicator = new QuickNotesIndicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');

        // Sit at the right end of the extension indicators, just left of the
        // system quick-settings menu, so it lands to the right of Spotify.
        const rightBox = Main.panel._rightBox;
        const quickSettings = Main.panel.statusArea.quickSettings;
        if (rightBox && quickSettings?.container && this._indicator.container)
            rightBox.set_child_below_sibling(this._indicator.container, quickSettings.container);

        this._bindShortcut();
        this._shortcutChangedId = this._settings.connect('changed::toggle-shortcut', () => {
            Main.wm.removeKeybinding('toggle-shortcut');
            this._bindShortcut();
        });
    }

    _bindShortcut() {
        Main.wm.addKeybinding(
            'toggle-shortcut',
            this._settings,
            Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
            () => this._indicator?.menu.toggle());
    }

    disable() {
        if (this._shortcutChangedId) {
            this._settings.disconnect(this._shortcutChangedId);
            this._shortcutChangedId = 0;
        }
        Main.wm.removeKeybinding('toggle-shortcut');

        this._indicator?.destroy();
        this._indicator = null;
        this._settings = null;
    }
}
