// Package zone reads an IANA time zone name a client sent.
package zone

import (
	"regexp"
	"time"
	// The zone database, in the binary: a host need not carry one.
	_ "time/tzdata"
)

// maxNameLen is longer than any name in the zone database.
const maxNameLen = 64

// canonical is the shape of a name in the zone database: segments that
// start with a capital, of letters, digits, "_", "+" and "-", joined by
// single slashes. It keeps out what LoadLocation would also take: a path
// ("./UTC", "Europe//Lisbon"), a lower-case spelling a case-insensitive
// file system finds, and the database's own files ("posixrules").
var canonical = regexp.MustCompile(`^[A-Z][A-Za-z0-9_+-]*(/[A-Z][A-Za-z0-9_+-]*)*$`)

// Load is the zone a client named, and false for a name the zone database
// does not hold. The empty name and "Local" are refused: one names UTC and
// the other the server's own zone, never the person's. "Factory" is a
// placeholder, not a place.
func Load(name string) (*time.Location, bool) {
	if len(name) > maxNameLen || !canonical.MatchString(name) || name == "Local" || name == "Factory" {
		return nil, false
	}
	location, err := time.LoadLocation(name)
	if err != nil {
		return nil, false
	}
	return location, true
}
