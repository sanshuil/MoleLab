#!/bin/bash
# Lists the leftovers of one removed app with Mole's own discovery
# (find_app_files), its uninstall protection policy (should_protect_path in
# uninstall mode) and its default data selection (lib/uninstall/review.sh),
# so MoleLab offers what `mo uninstall` would offer and nothing more.
#
# Read-only: this script never deletes, moves or writes anything except
# Mole's own tracked temp files, which it removes on exit.
#
# Usage: leftovers.sh <mole-root> <bundle-id> <app-name> [app-path]
# Output, one record per line:
#   PROTECTED     the bundle id is protected or not reverse-DNS; offer nothing
#   TIMEOUT       discovery ran out of time; offer nothing
#   A<TAB>path    cache or log, selected by default
#   O<TAB>path    data keyed by the app's own identifier, selected by default
#   P<TAB>path    other personal data (matched by name), not selected
#   S<TAB>path    outside the user's folders, needs an administrator; listed only
set -uo pipefail
export LC_ALL=C

root="$1"
bundle_id="$2"
app_name="$3"
app_path="${4:-}"

# shellcheck source=/dev/null
source "$root/lib/core/common.sh" || exit 2
# shellcheck source=/dev/null
source "$root/lib/uninstall/review.sh" || exit 2
trap 'cleanup_temp_files 2> /dev/null || true' EXIT

if ! mole_is_reverse_dns_bundle_id "$bundle_id" || [[ "$bundle_id" == com.apple.* ]] ||
    should_protect_from_uninstall "$bundle_id"; then
    echo "PROTECTED"
    exit 0
fi

rc=0
files=$(find_app_files "$bundle_id" "$app_name" "$app_path") || rc=$?
if mole_rc_timeout "$rc"; then
    echo "TIMEOUT"
    exit 0
fi
[[ $rc -eq 0 ]] || exit "$rc"

if [[ -n "$app_path" && -d "$app_path" ]]; then
    diag_rc=0
    diag=$(get_diagnostic_report_paths_for_app "$app_path" "$app_name" \
        "$HOME/Library/Logs/DiagnosticReports") || diag_rc=$?
    [[ $diag_rc -eq 0 && -n "$diag" ]] && files=$(printf '%s\n%s' "$files" "$diag")
fi

sys_rc=0
system_files=$(find_app_system_files "$bundle_id" "$app_name" "$app_path") || sys_rc=$?
[[ $sys_rc -eq 0 ]] || system_files=""

user_cache=$(/usr/bin/getconf DARWIN_USER_CACHE_DIR 2> /dev/null) || user_cache=""
user_temp=$(/usr/bin/getconf DARWIN_USER_TEMP_DIR 2> /dev/null) || user_temp=""
user_cache="${user_cache%/}" user_temp="${user_temp%/}"

embedded=""
if [[ -n "$app_path" && -d "$app_path" ]]; then
    embedded=$(_mole_uninstall_embedded_bundle_ids "$app_path" "$bundle_id" 2> /dev/null) || embedded=""
fi

paths=()
while IFS= read -r path; do
    [[ -n "$path" ]] && paths+=("$path")
done <<< "$files"
files=$(mole_filter_nested_paths "${paths[@]+"${paths[@]}"}") || exit $?

while IFS= read -r path; do
    [[ -n "$path" ]] || continue
    if MOLE_UNINSTALL_MODE=1 should_protect_path "$path"; then
        continue
    fi
    case "$path" in
        "$HOME"/*) ;;
        "$user_cache"/* | "$user_temp"/* | /private"$user_cache"/* | /private"$user_temp"/*)
            [[ -n "$user_cache" ]] || {
                printf 'S\t%s\n' "$path"; continue
            }
            ;;
        *)
            printf 'S\t%s\n' "$path"
            continue
            ;;
    esac
    if _uninstall_disposable_leftover "$path"; then
        printf 'A\t%s\n' "$path"
    elif _uninstall_own_identifier_data "$path" "$bundle_id" "$embedded" &&
        ! _uninstall_data_preselect_holdback "$path"; then
        printf 'O\t%s\n' "$path"
    else
        printf 'P\t%s\n' "$path"
    fi
done <<< "$files"

while IFS= read -r path; do
    [[ -n "$path" ]] || continue
    if MOLE_UNINSTALL_MODE=1 should_protect_path "$path"; then
        continue
    fi
    printf 'S\t%s\n' "$path"
done <<< "$system_files"
exit 0
