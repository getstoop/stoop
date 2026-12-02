package zone

import (
	"strings"
	"testing"
)

func TestLoad(t *testing.T) {
	for _, name := range []string{
		"Europe/Lisbon", "America/New_York", "UTC", "GMT", "Etc/GMT+5", "Etc/GMT-14",
		"America/Argentina/Buenos_Aires", "America/Port-au-Prince",
		"America/Indiana/Knox", "Asia/Kolkata",
	} {
		if _, ok := Load(name); !ok {
			t.Errorf("Load(%q) refused", name)
		}
	}
	for _, name := range []string{
		"", "Local", "Factory", "posixrules", "Mars/Olympus", "../etc/passwd",
		"./UTC", "Europe//Lisbon", "Europe/./Lisbon", "Europe/Lisbon/", "/Europe/Lisbon",
		"europe/lisbon", "Europe/lisbon", "Europe/Lisbon ", strings.Repeat("A", 65),
	} {
		if _, ok := Load(name); ok {
			t.Errorf("Load(%q) accepted", name)
		}
	}
}
