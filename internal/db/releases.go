package db

// Release is a tagged release and the last migration it shipped. A
// release candidate appends a row (docs/releasing.md), which is what lets the
// binary say "0.2.0 and later can start against this database" instead of
// naming a migration number.
type Release struct {
	Version   string
	Migration int64
}

// Releases, oldest first. TestReleases checks the order and that every
// migration named here is one the binary carries.
var Releases = []Release{
	{"0.1.0", 28},
	{"0.2.0", 37},
	{"0.3.0", 42},
	{"0.4.0", 52},
	{"0.5.0", 53},
	{"0.6.0", 55},
	{"0.7.0", 57},
	{"0.8.0", 59},
	{"0.9.0", 61},
	{"0.11.0", 65},
	{"0.12.0", 67},
	{"0.14.0", 68},
	{"0.15.0", 69},
	{"0.16.0", 72},
	{"0.19.0", 73},
	{"0.21.0", 74},
	{"0.22.0", 77},
	{"0.23.0", 79},
	{"0.25.0", 80},
	{"0.27.0", 82},
	{"0.30.0", 87},
	{"0.31.0", 89},
	{"0.33.0", 97},
	{"0.34.0", 101},
	{"0.35.0", 102},
	{"0.36.0", 104},
	{"0.37.0", 105},
	{"0.39.0", 106},
}

// OldestStartable is the oldest release that can start against a
// database whose schema floor is floor. false when no tagged release can,
// which happens only while the floor names an unreleased migration.
func OldestStartable(floor int64) (Release, bool) {
	for _, r := range Releases {
		if r.Migration >= floor {
			return r, true
		}
	}
	return Release{}, false
}

// ReleaseAt names the release a migration number belongs to: "0.2.0"
// exactly, "past 0.2.0" between releases, "" before the first.
func ReleaseAt(applied int64) string {
	var newest Release
	for _, release := range Releases {
		if release.Migration == applied {
			return release.Version
		}
		if release.Migration < applied {
			newest = release
		}
	}
	if newest.Version == "" {
		return ""
	}
	return "past " + newest.Version
}
