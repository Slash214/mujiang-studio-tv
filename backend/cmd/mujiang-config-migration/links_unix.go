//go:build !windows

package main

import "syscall"

func independentFile(path string) bool {
	var info syscall.Stat_t
	return syscall.Lstat(path, &info) == nil && info.Nlink == 1
}
