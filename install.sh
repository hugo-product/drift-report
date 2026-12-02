#!/usr/bin/env bash
# Links (or copies, with --copy) every folder of this repository into
# ~/.claude/skills so Claude Code can load the dr skills.
#
#   ./install.sh           symlink each folder
#   ./install.sh --copy    copy instead (if your Claude Code does not follow symlinks)
#   ./install.sh --remove  remove what this script installed
set -euo pipefail

repo="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
target="${CLAUDE_SKILLS_DIR:-$HOME/.claude/skills}"
mode="${1:-link}"
mkdir -p "$target"

# What an earlier version installed and this one no longer has (the eleven skills
# folded into four, the former ud-* names): a link into this repository that points
# at nothing, or a copy this script made of a folder that is gone.
for entry in "$target"/dr "$target"/dr-* "$target"/ud "$target"/ud-*; do
  [ -e "$entry" ] || [ -L "$entry" ] || continue
  name="$(basename "$entry")"
  if [ -L "$entry" ]; then
    case "$(readlink "$entry")" in
      "$repo"/*) [ -e "$entry" ] || { rm "$entry"; echo "removed stale $name"; } ;;
    esac
  elif [ -f "$entry/.dr-installed" ] && [ ! -d "$repo/$name" ]; then
    rm -rf "$entry"
    echo "removed stale $name"
  fi
done

for dir in "$repo"/dr "$repo"/dr-*; do
  [ -d "$dir" ] || continue
  name="$(basename "$dir")"
  dest="$target/$name"
  if [ -L "$dest" ]; then
    rm "$dest"
  elif [ -e "$dest" ]; then
    if [ -f "$dest/.dr-installed" ]; then
      rm -rf "$dest"
    else
      echo "skip  $name: $dest exists and was not installed by this script" >&2
      continue
    fi
  fi
  case "$mode" in
    --remove) echo "removed $name" ;;
    --copy) cp -R "$dir" "$dest"; touch "$dest/.dr-installed"; echo "copied  $name" ;;
    *) ln -s "$dir" "$dest"; echo "linked  $name" ;;
  esac
done
