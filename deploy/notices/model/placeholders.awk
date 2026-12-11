# Fails when cargo-about's output has a licence text with a blank where
# the copyright holder goes. That is what it prints for a crate that
# names a licence and publishes no licence file: the standard text, with
# "<year> <copyright holders>" in it, and no error.
#
#   awk -f placeholders.awk <cargo-about's output>
#
# deploy/Dockerfile.denoise runs it. The cure for a crate it names is the
# crate's real licence text in texts/ (docs/releasing.md → Third-party
# notices).

BEGIN {
  for (i = 0; i < 80; i++) rule = rule "-"
  # half's own licence file (LICENSES/MIT.txt) is the standard text with
  # the blank left in, so that is what the crate itself ships.
  allowed = " half-2.4.1"
}

# A new licence text starts; the crates it is for come next.
$0 == rule { crates = ""; next }
/^  [^ ]+ [^ ]+ \[/ { crates = crates " " $1 "-" $2; next }

tolower($0) ~ /<(year|owner|copyright holders?|copyright owner|name of author)>/ {
  if (crates != allowed) {
    printf "notices: a licence text with no copyright holder (\"%s\") is printed for:%s\n", $0, crates > "/dev/stderr"
    bad = 1
  }
}

END { exit bad }
