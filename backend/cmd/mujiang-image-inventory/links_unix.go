//go:build !windows

package main

import (
	"os"
	"syscall"
)

func singleLink(f *os.File) bool {
	fi, err := f.Stat()
	if err != nil {
		return false
	}
	s, ok := fi.Sys().(*syscall.Stat_t)
	return ok && s.Nlink == 1
}
