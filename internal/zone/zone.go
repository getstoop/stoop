// Package zone reads an IANA time zone name a client sent.
package zone

import (
	"time"
	// The zone database, in the binary: a host need not carry one.
	_ "time/tzdata"
)

// maxNameLen is longer than any name in the zone database.
const maxNameLen = 64

// Load is the zone a client named, and false for a name the zone database
// does not hold. The empty name and "Local" are refused: one names UTC and
// the other the server's own zone, never the person's.
func Load(name string) (*time.Location, bool) {
	if name == "" || name == "Local" || len(name) > maxNameLen {
		return nil, false
	}
	location, err := time.LoadLocation(name)
	if err != nil {
		return nil, false
	}
	return location, true
}
