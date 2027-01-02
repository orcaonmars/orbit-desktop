# Prepare the Windows catalog files

Once you have the final installer and portable ZIP, run:

    python packaging/catalogs/prepare.py VERSION FINAL_PACKAGE_DIRECTORY NEW_OUTPUT_DIRECTORY

The generator hashes the actual bytes (after signing, if applicable). WinGet gets
the per-user installer and its silent switches. Scoop gets the portable ZIP and
a Start menu shortcut. No credentials or internet connection are needed.

When the owner publishes the matching release, check both URLs against its assets
and run `winget validate --manifest NEW_OUTPUT_DIRECTORY/winget` on Windows.
These are local drafts. They do not register Pagoda with either catalog.
