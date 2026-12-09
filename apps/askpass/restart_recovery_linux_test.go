package main

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func writeFileMode(t *testing.T, path string, data []byte, mode os.FileMode) {
	t.Helper()
	if err := os.WriteFile(path, data, mode); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
	if err := os.Chmod(path, mode); err != nil {
		t.Fatalf("chmod %s: %v", path, err)
	}
}

func TestRestartVerifiedFileAndDirectory(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0700); err != nil {
		t.Fatalf("chmod dir: %v", err)
	}
	if !restartDirectory(dir, true) {
		t.Fatal("expected private 0700 directory to pass")
	}

	// Overly permissive directory fails private check.
	pubDir := filepath.Join(dir, "public")
	if err := os.Mkdir(pubDir, 0755); err != nil {
		t.Fatalf("mkdir public: %v", err)
	}
	if err := os.Chmod(pubDir, 0755); err != nil {
		t.Fatalf("chmod public: %v", err)
	}
	if restartDirectory(pubDir, true) {
		t.Fatal("expected 0755 directory to fail private check")
	}
	if !restartDirectory(pubDir, false) {
		t.Fatal("expected 0755 directory to pass non-private check")
	}

	// Symlink directory must fail.
	symDir := filepath.Join(dir, "symdir")
	if err := os.Symlink(dir, symDir); err != nil {
		t.Fatalf("symlink dir: %v", err)
	}
	if restartDirectory(symDir, false) {
		t.Fatal("expected symlink directory to fail")
	}

	// Regular verified file passes; wrong hash, wrong mode, hard link, symlink all fail.
	data := []byte("#!/bin/sh\nexit 0\n")
	hash := sha256Hex(data)
	filePath := filepath.Join(dir, "image.AppImage")
	writeFileMode(t, filePath, data, 0700)

	if _, ok := restartVerifiedFile(filePath, hash, int64(len(data)), 1, true); !ok {
		t.Fatal("expected valid private file to verify")
	}
	if _, ok := restartVerifiedFile(filePath, strings.Repeat("0", 64), int64(len(data)), 1, true); ok {
		t.Fatal("expected wrong hash to fail")
	}
	if _, ok := restartVerifiedFile(filePath, hash, int64(len(data))+1, 1, true); ok {
		t.Fatal("expected wrong size to fail")
	}

	// Permissive mode fails private check.
	if err := os.Chmod(filePath, 0644); err != nil {
		t.Fatalf("chmod 0644: %v", err)
	}
	if _, ok := restartVerifiedFile(filePath, hash, int64(len(data)), 1, true); ok {
		t.Fatal("expected 0644 file to fail private check")
	}
	if err := os.Chmod(filePath, 0700); err != nil {
		t.Fatalf("restore 0700: %v", err)
	}

	// Unexpected hard link count fails when links=1 is required.
	hardLink := filepath.Join(dir, "hardlink")
	if err := os.Link(filePath, hardLink); err != nil {
		t.Fatalf("hard link: %v", err)
	}
	if _, ok := restartVerifiedFile(filePath, hash, int64(len(data)), 1, true); ok {
		t.Fatal("expected hard-linked file to fail links=1 check")
	}
	if _, ok := restartVerifiedFile(filePath, hash, int64(len(data)), 2, true); !ok {
		t.Fatal("expected hard-linked file to pass links=2 check")
	}
	_ = os.Remove(hardLink)

	// Symlink file fails via O_NOFOLLOW / Lstat.
	symFile := filepath.Join(dir, "symlink")
	if err := os.Symlink(filePath, symFile); err != nil {
		t.Fatalf("symlink file: %v", err)
	}
	if _, ok := restartVerifiedFile(symFile, hash, int64(len(data)), 1, false); ok {
		t.Fatal("expected symlinked file to fail verification")
	}
}

func TestRestartRestorationNotice(t *testing.T) {
	profile := t.TempDir()
	updatesDir := filepath.Join(profile, "updates")
	if err := os.Mkdir(updatesDir, 0700); err != nil {
		t.Fatalf("mkdir updates: %v", err)
	}
	if err := os.Chmod(updatesDir, 0700); err != nil {
		t.Fatalf("chmod updates: %v", err)
	}

	restartRestorationNotice(profile)
	noticePath := filepath.Join(updatesDir, "rollback-notice.json")
	content, err := os.ReadFile(noticePath)
	if err != nil {
		t.Fatalf("read notice: %v", err)
	}
	if string(content) != `{"schemaVersion":1,"outcome":"restored"}` {
		t.Fatalf("unexpected notice content: %s", string(content))
	}
	info, err := os.Lstat(noticePath)
	if err != nil {
		t.Fatalf("stat notice: %v", err)
	}
	if info.Mode().Perm() != 0600 {
		t.Fatalf("expected notice mode 0600, got %o", info.Mode().Perm())
	}

	// Must never overwrite an existing notice (such as a future schemaVersion: 99 file).
	futureNotice := `{"schemaVersion":99,"outcome":"restored","extra":"keep"}`
	writeFileMode(t, noticePath, []byte(futureNotice), 0600)
	restartRestorationNotice(profile)
	after, err := os.ReadFile(noticePath)
	if err != nil {
		t.Fatalf("re-read notice: %v", err)
	}
	if string(after) != futureNotice {
		t.Fatalf("existing notice was overwritten: %s", string(after))
	}
}

func TestReopenPredecessorPostRenameAndMissingTarget(t *testing.T) {
	setup := func(t *testing.T, removeTarget bool) (string, string, string, string, []byte, []byte, []byte, os.FileInfo) {
		t.Helper()
		root := t.TempDir()
		if err := os.Chmod(root, 0700); err != nil {
			t.Fatalf("chmod root: %v", err)
		}
		profile := filepath.Join(root, "profile")
		updatesDir := filepath.Join(profile, "updates")
		if err := os.MkdirAll(updatesDir, 0700); err != nil {
			t.Fatalf("mkdir updates: %v", err)
		}
		if err := os.Chmod(updatesDir, 0700); err != nil {
			t.Fatalf("chmod updates: %v", err)
		}

		target := filepath.Join(root, "OpenKraken.AppImage")
		folder := target + ".openkraken-update"
		if err := os.Mkdir(folder, 0700); err != nil {
			t.Fatalf("mkdir staging: %v", err)
		}
		if err := os.Chmod(folder, 0700); err != nil {
			t.Fatalf("chmod staging: %v", err)
		}

		prevBytes := []byte("#!/bin/sh\nexit 0\n")
		nextBytes := []byte("#!/bin/sh\nexit 1\n")
		journalBytes := []byte(`{"schemaVersion":1,"version":"0.2.0"}`)

		writeFileMode(t, filepath.Join(folder, "previous.AppImage"), prevBytes, 0700)
		writeFileMode(t, filepath.Join(folder, "transaction.json"), journalBytes, 0600)
		if !removeTarget {
			writeFileMode(t, target, nextBytes, 0700)
		}
		folderInfo, err := os.Lstat(folder)
		if err != nil {
			t.Fatalf("stat folder: %v", err)
		}
		return target, profile, folder, updatesDir, prevBytes, nextBytes, journalBytes, folderInfo
	}

	t.Run("post-rename restores predecessor over failed replacement", func(t *testing.T) {
		target, profile, folder, updatesDir, prevBytes, nextBytes, journalBytes, folderInfo := setup(t, false)
		code := reopenPredecessor(
			target,
			profile,
			sha256Hex(nextBytes),
			int64(len(nextBytes)),
			sha256Hex(prevBytes),
			int64(len(prevBytes)),
			sha256Hex(journalBytes),
			false,
			folderInfo,
		)
		if code != 0 {
			t.Fatalf("expected reopenPredecessor to return 0, got %d", code)
		}
		got, err := os.ReadFile(target)
		if err != nil {
			t.Fatalf("read restored target: %v", err)
		}
		if string(got) != string(prevBytes) {
			t.Fatalf("expected target to contain predecessor bytes")
		}
		if _, err := os.Lstat(filepath.Join(folder, "previous.AppImage")); !os.IsNotExist(err) {
			t.Fatalf("expected previous.AppImage to be moved into place")
		}
		if _, err := os.Lstat(filepath.Join(folder, "transaction.json")); err != nil {
			t.Fatalf("expected transaction.json to remain for startup recovery: %v", err)
		}
		if _, err := os.Lstat(filepath.Join(updatesDir, "rollback-notice.json")); err != nil {
			t.Fatalf("expected rollback-notice.json to be written: %v", err)
		}
	})

	t.Run("interrupted post-rename with missing target restores predecessor safely", func(t *testing.T) {
		target, profile, folder, updatesDir, prevBytes, nextBytes, journalBytes, folderInfo := setup(t, true)
		code := reopenPredecessor(
			target,
			profile,
			sha256Hex(nextBytes),
			int64(len(nextBytes)),
			sha256Hex(prevBytes),
			int64(len(prevBytes)),
			sha256Hex(journalBytes),
			false,
			folderInfo,
		)
		if code != 0 {
			t.Fatalf("expected missing-target reopenPredecessor to return 0, got %d", code)
		}
		got, err := os.ReadFile(target)
		if err != nil {
			t.Fatalf("read restored target: %v", err)
		}
		if string(got) != string(prevBytes) {
			t.Fatalf("expected restored target to equal predecessor bytes")
		}
		if _, err := os.Lstat(filepath.Join(folder, "transaction.json")); err != nil {
			t.Fatalf("expected transaction.json to remain for startup recovery: %v", err)
		}
		if _, err := os.Lstat(filepath.Join(updatesDir, "rollback-notice.json")); err != nil {
			t.Fatalf("expected rollback-notice.json to be written: %v", err)
		}
	})

	t.Run("refuses rollback when target is externally modified", func(t *testing.T) {
		target, profile, folder, _, prevBytes, nextBytes, journalBytes, folderInfo := setup(t, false)
		unrelated := []byte("#!/bin/sh\necho external\n")
		writeFileMode(t, target, unrelated, 0700)
		code := reopenPredecessor(
			target,
			profile,
			sha256Hex(nextBytes),
			int64(len(nextBytes)),
			sha256Hex(prevBytes),
			int64(len(prevBytes)),
			sha256Hex(journalBytes),
			false,
			folderInfo,
		)
		if code != 125 {
			t.Fatalf("expected code 125 on modified target, got %d", code)
		}
		got, err := os.ReadFile(target)
		if err != nil || string(got) != string(unrelated) {
			t.Fatalf("externally modified target must not be overwritten")
		}
		if _, err := os.Lstat(filepath.Join(folder, "previous.AppImage")); err != nil {
			t.Fatalf("backup must remain intact when rollback is refused")
		}
	})

	t.Run("refuses rollback when extra unexpected file exists in update folder", func(t *testing.T) {
		target, profile, folder, _, prevBytes, nextBytes, journalBytes, folderInfo := setup(t, false)
		writeFileMode(t, filepath.Join(folder, "extra.bin"), []byte("unexpected"), 0600)
		code := reopenPredecessor(
			target,
			profile,
			sha256Hex(nextBytes),
			int64(len(nextBytes)),
			sha256Hex(prevBytes),
			int64(len(prevBytes)),
			sha256Hex(journalBytes),
			false,
			folderInfo,
		)
		if code != 125 {
			t.Fatalf("expected code 125 on unexpected staging entry, got %d", code)
		}
	})

	t.Run("pre-rename recovery relaunches hard-linked predecessor in place", func(t *testing.T) {
		root := t.TempDir()
		if err := os.Chmod(root, 0700); err != nil {
			t.Fatalf("chmod root: %v", err)
		}
		profile := filepath.Join(root, "profile")
		if err := os.MkdirAll(profile, 0700); err != nil {
			t.Fatalf("mkdir profile: %v", err)
		}
		target := filepath.Join(root, "OpenKraken.AppImage")
		folder := target + ".openkraken-update"
		if err := os.Mkdir(folder, 0700); err != nil {
			t.Fatalf("mkdir folder: %v", err)
		}
		if err := os.Chmod(folder, 0700); err != nil {
			t.Fatalf("chmod folder: %v", err)
		}
		prevBytes := []byte("#!/bin/sh\nexit 0\n")
		nextBytes := []byte("#!/bin/sh\nexit 1\n")
		journalBytes := []byte(`{"schemaVersion":1,"version":"0.2.0"}`)
		writeFileMode(t, target, prevBytes, 0700)
		if err := os.Link(target, filepath.Join(folder, "previous.AppImage")); err != nil {
			t.Fatalf("hard link predecessor: %v", err)
		}
		writeFileMode(t, filepath.Join(folder, "next.AppImage"), nextBytes, 0700)
		writeFileMode(t, filepath.Join(folder, "transaction.json"), journalBytes, 0600)
		folderInfo, err := os.Lstat(folder)
		if err != nil {
			t.Fatalf("stat folder: %v", err)
		}

		code := reopenPredecessor(
			target,
			profile,
			sha256Hex(nextBytes),
			int64(len(nextBytes)),
			sha256Hex(prevBytes),
			int64(len(prevBytes)),
			sha256Hex(journalBytes),
			true,
			folderInfo,
		)
		if code != 0 {
			t.Fatalf("expected pre-rename recovery to return 0, got %d", code)
		}
		got, err := os.ReadFile(target)
		if err != nil || string(got) != string(prevBytes) {
			t.Fatalf("expected predecessor target to remain untouched in place")
		}
	})
}

func TestRestartCommandStripsAppImageEnv(t *testing.T) {
	t.Setenv("APPIMAGE", "/old/OpenKraken.AppImage")
	t.Setenv("APPDIR", "/tmp/.mount_old")
	t.Setenv("ARGV0", "/old/OpenKraken.AppImage")
	t.Setenv("OWD", "/old")
	t.Setenv("OPENKRAKEN_KEEP_TEST", "yes")

	cmd := restartCommand("/opt/OpenKraken.AppImage", "/tmp/profile", true)
	if len(cmd.Args) != 2 || cmd.Args[1] != "--user-data-dir=/tmp/profile" {
		t.Fatalf("unexpected command args: %v", cmd.Args)
	}
	foundKeep := false
	for _, entry := range cmd.Env {
		name, _, _ := strings.Cut(entry, "=")
		if name == "APPIMAGE" || name == "APPDIR" || name == "ARGV0" || name == "OWD" {
			t.Fatalf("expected AppImage env %s to be stripped", name)
		}
		if entry == "OPENKRAKEN_KEEP_TEST=yes" {
			foundKeep = true
		}
	}
	if !foundKeep {
		t.Fatal("expected non-AppImage environment variable to be preserved")
	}
}
