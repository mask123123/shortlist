"""Finder layout for dmgbuild. Both artwork resolutions come from installer-art.cjs."""

from pathlib import Path

app = Path(defines["app"])
files = [str(app)]
symlinks = {"Applications": "/Applications"}
icon = str(app / "Contents/Resources/electron.icns")
format = "ULFO"
filesystem = "HFS+"
background = defines["background"]
window_rect = ((180, 120), (660, 424))
icon_locations = {"Shortlist.app": (164, 187), "Applications": (496, 187)}
icon_size = 104
text_size = 14
show_toolbar = False
show_sidebar = False
show_status_bar = False
show_pathbar = False
default_view = "icon-view"
