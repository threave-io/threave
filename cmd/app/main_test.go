package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	eventservice "github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/store"
)

func TestUseControlCLIPrefersExplicitServeAndPreservesLegacyFlags(t *testing.T) {
	tests := []struct {
		args []string
		want bool
	}{
		{args: nil, want: true},
		{args: []string{"--help"}, want: true},
		{args: []string{"run"}, want: true},
		{args: []string{"--config", "gorchestra.env"}, want: false},
		{args: []string{"--db=/tmp/gorchestra.db"}, want: false},
		{args: []string{"serve", "--config", "gorchestra.env"}, want: false},
		{args: []string{"host", "status"}, want: false},
		{args: []string{"--version"}, want: false},
	}
	for _, test := range tests {
		if got := useControlCLI(test.args); got != test.want {
			t.Fatalf("useControlCLI(%q) = %t, want %t", test.args, got, test.want)
		}
	}
}

func TestParseConfigUsesDataDirForDefaultDatabase(t *testing.T) {
	workspace := t.TempDir()
	dataDir := filepath.Join(t.TempDir(), "data")

	cfg, err := parseConfigArgs([]string{
		"--data-dir", dataDir,
		"--workspace", workspace,
		"--host", "0.0.0.0",
		"--port", "18080",
	}, emptyEnv)
	if err != nil {
		t.Fatalf("parse config: %v", err)
	}

	if cfg.host != "0.0.0.0" {
		t.Fatalf("expected host 0.0.0.0, got %q", cfg.host)
	}
	if cfg.port != "18080" {
		t.Fatalf("expected port 18080, got %q", cfg.port)
	}
	if cfg.previewURLTemplate != "http://{slug}.localhost:18080" {
		t.Fatalf("expected local preview URL template, got %q", cfg.previewURLTemplate)
	}
	if cfg.dataDir != dataDir {
		t.Fatalf("expected data dir %q, got %q", dataDir, cfg.dataDir)
	}
	if cfg.db != filepath.Join(dataDir, databaseFileName) {
		t.Fatalf("expected database under data dir, got %q", cfg.db)
	}
	wantWorkspace, err := existingDirectory("workspace", workspace)
	if err != nil {
		t.Fatalf("resolve expected workspace: %v", err)
	}
	if cfg.workspace != wantWorkspace {
		t.Fatalf("expected workspace %q, got %q", wantWorkspace, cfg.workspace)
	}
}

func TestParseConfigPrefersThreaveEnvironmentAndKeepsLegacyDatabase(t *testing.T) {
	workspace := t.TempDir()
	dataDir := t.TempDir()
	legacyDB := filepath.Join(dataDir, legacyDatabaseFileName)
	if err := os.WriteFile(legacyDB, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := parseConfigArgs([]string{"--data-dir", dataDir, "--workspace", workspace}, envMap(map[string]string{
		"GORCHESTRA_PORT": "15000",
		"THREAVE_PORT":    "15173",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.port != "15173" || cfg.db != legacyDB {
		t.Fatalf("unexpected migrated config: port=%s db=%s", cfg.port, cfg.db)
	}
}

func TestDefaultDataDirPrefersLegacyDatabaseOverEmptyNewDirectory(t *testing.T) {
	home := t.TempDir()
	base := filepath.Join(home, "Library", "Application Support")
	current := filepath.Join(base, "Threave")
	legacy := filepath.Join(base, "Gorchestra")
	for _, path := range []string{current, legacy} {
		if err := os.MkdirAll(path, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(legacy, legacyDatabaseFileName), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	got, err := defaultDataDirFor("darwin", emptyEnv, home)
	if err != nil || got != legacy {
		t.Fatalf("expected legacy data directory %q, got %q (%v)", legacy, got, err)
	}
}

func TestParseConfigDebugRetention(t *testing.T) {
	workspace := t.TempDir()
	dataDir := filepath.Join(t.TempDir(), "data")
	cfg, err := parseConfigArgs(
		[]string{"--data-dir", dataDir, "--workspace", workspace},
		envMap(map[string]string{"GORCHESTRA_DEBUG_RETENTION": "72h"}),
	)
	if err != nil {
		t.Fatalf("parse environment retention: %v", err)
	}
	if cfg.debugRetention != 72*time.Hour {
		t.Fatalf("expected 72h retention, got %s", cfg.debugRetention)
	}

	cfg, err = parseConfigArgs(
		[]string{"--data-dir", dataDir, "--workspace", workspace, "--debug-retention", "0"},
		envMap(map[string]string{"GORCHESTRA_DEBUG_RETENTION": "72h"}),
	)
	if err != nil {
		t.Fatalf("parse flag retention: %v", err)
	}
	if cfg.debugRetention != 0 {
		t.Fatalf("expected retention disabled by flag, got %s", cfg.debugRetention)
	}
}

func TestParseConfigDelegationLimits(t *testing.T) {
	workspace := t.TempDir()
	dataDir := filepath.Join(t.TempDir(), "data")
	cfg, err := parseConfigArgs(
		[]string{"--data-dir", dataDir, "--workspace", workspace},
		envMap(map[string]string{
			"GORCHESTRA_MAX_LINEAGE_DEPTH":   "4",
			"GORCHESTRA_MAX_ACTIVE_CHILDREN": "3",
		}),
	)
	if err != nil {
		t.Fatalf("parse delegation limits: %v", err)
	}
	if cfg.maxLineageDepth != 4 || cfg.maxActiveChildren != 3 {
		t.Fatalf("unexpected delegation limits: depth=%d active=%d", cfg.maxLineageDepth, cfg.maxActiveChildren)
	}

	cfg, err = parseConfigArgs(
		[]string{"--data-dir", dataDir, "--workspace", workspace, "--max-lineage-depth", "2", "--max-active-children", "5"},
		envMap(map[string]string{
			"GORCHESTRA_MAX_LINEAGE_DEPTH":   "4",
			"GORCHESTRA_MAX_ACTIVE_CHILDREN": "3",
		}),
	)
	if err != nil {
		t.Fatalf("parse delegation flags: %v", err)
	}
	if cfg.maxLineageDepth != 2 || cfg.maxActiveChildren != 5 {
		t.Fatalf("flags did not override delegation limits: depth=%d active=%d", cfg.maxLineageDepth, cfg.maxActiveChildren)
	}

	if _, err := parseConfigArgs(
		[]string{"--data-dir", dataDir, "--workspace", workspace},
		envMap(map[string]string{"GORCHESTRA_MAX_LINEAGE_DEPTH": "0"}),
	); err == nil {
		t.Fatal("expected invalid delegation limit error")
	}
}

func TestParseConfigExplicitDBOverridesDataDir(t *testing.T) {
	workspace := t.TempDir()
	dataDir := filepath.Join(t.TempDir(), "data")
	dbPath := filepath.Join(t.TempDir(), "custom.db")

	cfg, err := parseConfigArgs([]string{
		"--data-dir", dataDir,
		"--db", dbPath,
		"--workspace", workspace,
	}, emptyEnv)
	if err != nil {
		t.Fatalf("parse config: %v", err)
	}

	if cfg.db != dbPath {
		t.Fatalf("expected explicit db %q, got %q", dbPath, cfg.db)
	}
}

func TestParseConfigDataDirFlagOverridesEnvironmentDB(t *testing.T) {
	workspace := t.TempDir()
	dataDir := filepath.Join(t.TempDir(), "data")
	envDB := filepath.Join(t.TempDir(), "env.db")

	cfg, err := parseConfigArgs([]string{
		"--data-dir", dataDir,
		"--workspace", workspace,
	}, envMap(map[string]string{
		"GORCHESTRA_DB": envDB,
	}))
	if err != nil {
		t.Fatalf("parse config: %v", err)
	}

	if cfg.db != filepath.Join(dataDir, databaseFileName) {
		t.Fatalf("expected data-dir database, got %q", cfg.db)
	}
}

func TestParseConfigLoadsConfigFile(t *testing.T) {
	workspace := t.TempDir()
	firstRoot := t.TempDir()
	secondRoot := t.TempDir()
	dataDir := filepath.Join(t.TempDir(), "data")
	configPath := writeConfigFile(t, fmt.Sprintf(`
GORCHESTRA_HOST=0.0.0.0
GORCHESTRA_PORT=15173
GORCHESTRA_DATA_DIR=%s
GORCHESTRA_WORKSPACE=%s
GORCHESTRA_WORKSPACE_ROOTS=%s%c%s
GORCHESTRA_CODEX_BIN=/opt/codex/bin/codex
GORCHESTRA_CODEX_SANDBOX=read-only
GORCHESTRA_CODEX_NETWORK_ACCESS=false
GORCHESTRA_CODEX_WEB_SEARCH=cached
GORCHESTRA_CODEX_MODEL=gpt-test
GORCHESTRA_CLAUDE_BIN=/opt/claude/bin/claude
GORCHESTRA_CLAUDE_MODEL=claude-test
GORCHESTRA_OPENCODE_BIN=/opt/opencode/bin/opencode
GORCHESTRA_PI_BIN=/opt/pi/bin/pi
GORCHESTRA_PUSH_SUBJECT=mailto:ops@example.com
GORCHESTRA_PREVIEW_URL_TEMPLATE=http://{slug}.dev.gennari.industries
GORCHESTRA_OPEN=true
`, dataDir, workspace, firstRoot, os.PathListSeparator, secondRoot))

	cfg, err := parseConfigArgs([]string{"--config", configPath}, emptyEnv)
	if err != nil {
		t.Fatalf("parse config: %v", err)
	}

	if cfg.host != "0.0.0.0" || cfg.port != "15173" {
		t.Fatalf("expected host/port from config, got %s:%s", cfg.host, cfg.port)
	}
	if cfg.dataDir != dataDir || cfg.db != filepath.Join(dataDir, databaseFileName) {
		t.Fatalf("expected data dir database from config, got data_dir=%q db=%q", cfg.dataDir, cfg.db)
	}
	wantWorkspace, err := existingDirectory("workspace", workspace)
	if err != nil {
		t.Fatalf("resolve expected workspace: %v", err)
	}
	firstResolvedRoot, err := existingDirectory("workspace root", firstRoot)
	if err != nil {
		t.Fatalf("resolve first workspace root: %v", err)
	}
	secondResolvedRoot, err := existingDirectory("workspace root", secondRoot)
	if err != nil {
		t.Fatalf("resolve second workspace root: %v", err)
	}
	if cfg.workspace != wantWorkspace {
		t.Fatalf("expected workspace %q, got %q", wantWorkspace, cfg.workspace)
	}
	if len(cfg.workspaceRoots) != 2 || cfg.workspaceRoots[0] != firstResolvedRoot || cfg.workspaceRoots[1] != secondResolvedRoot {
		t.Fatalf("expected workspace roots from config, got %#v", cfg.workspaceRoots)
	}
	if cfg.codexBin != "/opt/codex/bin/codex" || cfg.codexSandbox != "read-only" || cfg.codexSearch != "cached" || cfg.codexModel != "gpt-test" {
		t.Fatalf("expected codex config values, got %#v", cfg)
	}
	if cfg.claudeBin != "/opt/claude/bin/claude" || cfg.claudeModel != "claude-test" {
		t.Fatalf("expected claude config values, got %#v", cfg)
	}
	if cfg.opencodeBin != "/opt/opencode/bin/opencode" {
		t.Fatalf("expected opencode config values, got %#v", cfg)
	}
	if cfg.piBin != "/opt/pi/bin/pi" {
		t.Fatalf("expected pi config values, got %#v", cfg)
	}
	if cfg.pushSubject != "mailto:ops@example.com" {
		t.Fatalf("expected push subject from config, got %#v", cfg)
	}
	if cfg.previewURLTemplate != "http://{slug}.dev.gennari.industries" {
		t.Fatalf("expected preview URL template from config, got %#v", cfg)
	}
	if cfg.codexNetwork || !cfg.open {
		t.Fatalf("expected boolean config values, got network=%v open=%v", cfg.codexNetwork, cfg.open)
	}
}

func TestParseConfigFlagsAndEnvironmentOverrideConfigFile(t *testing.T) {
	workspace := t.TempDir()
	dataDir := filepath.Join(t.TempDir(), "data")
	configPath := writeConfigFile(t, fmt.Sprintf(`
GORCHESTRA_HOST=0.0.0.0
GORCHESTRA_PORT=15173
GORCHESTRA_DATA_DIR=%s
GORCHESTRA_WORKSPACE=%s
`, dataDir, workspace))

	cfg, err := parseConfigArgs([]string{
		"--config", configPath,
		"--port", "19090",
	}, envMap(map[string]string{
		"GORCHESTRA_HOST": "127.0.0.2",
		"GORCHESTRA_PORT": "18080",
	}))
	if err != nil {
		t.Fatalf("parse config: %v", err)
	}

	if cfg.host != "127.0.0.2" {
		t.Fatalf("expected environment host to override config, got %q", cfg.host)
	}
	if cfg.port != "19090" {
		t.Fatalf("expected flag port to override environment and config, got %q", cfg.port)
	}
}

func TestParseConfigPushSubjectFlagOverridesEnvironment(t *testing.T) {
	workspace := t.TempDir()

	cfg, err := parseConfigArgs([]string{
		"--workspace", workspace,
		"--data-dir", filepath.Join(t.TempDir(), "data"),
		"--push-subject", "https://example.com/gorchestra",
	}, envMap(map[string]string{
		"GORCHESTRA_PUSH_SUBJECT": "mailto:ops@example.com",
	}))
	if err != nil {
		t.Fatalf("parse config: %v", err)
	}

	if cfg.pushSubject != "https://example.com/gorchestra" {
		t.Fatalf("expected flag push subject, got %q", cfg.pushSubject)
	}
}

func TestParseConfigRejectsInvalidPreviewURLTemplate(t *testing.T) {
	workspace := t.TempDir()

	_, err := parseConfigArgs([]string{
		"--workspace", workspace,
		"--data-dir", filepath.Join(t.TempDir(), "data"),
		"--preview-url-template", "http://localhost/previews/{slug}",
	}, emptyEnv)
	if err == nil || !strings.Contains(err.Error(), "must place {slug} in the hostname") {
		t.Fatalf("expected invalid preview URL template error, got %v", err)
	}
}

func TestDefaultOpenCodeBinUsesPATHWhenAvailable(t *testing.T) {
	got := defaultOpenCodeBinFor(
		"",
		"/Users/test",
		func(binary string) (string, error) {
			if binary != "opencode" {
				t.Fatalf("expected opencode lookup, got %q", binary)
			}
			return "/usr/local/bin/opencode", nil
		},
		func(string) bool {
			t.Fatal("installer path should not be checked when PATH lookup succeeds")
			return false
		},
	)

	if got != "opencode" {
		t.Fatalf("expected PATH binary name, got %q", got)
	}
}

func TestDefaultOpenCodeBinFallsBackToInstallerPath(t *testing.T) {
	home := t.TempDir()
	installerPath := filepath.Join(home, ".opencode", "bin", "opencode")
	got := defaultOpenCodeBinFor(
		"",
		home,
		func(string) (string, error) {
			return "", os.ErrNotExist
		},
		func(path string) bool {
			return path == installerPath
		},
	)

	if got != installerPath {
		t.Fatalf("expected installer path %q, got %q", installerPath, got)
	}
}

func TestDefaultOpenCodeBinUsesExplicitEnvironment(t *testing.T) {
	got := defaultOpenCodeBinFor(
		" /opt/opencode/bin/opencode ",
		t.TempDir(),
		func(string) (string, error) {
			t.Fatal("PATH lookup should not run when env value is set")
			return "", nil
		},
		func(string) bool {
			t.Fatal("installer path should not be checked when env value is set")
			return false
		},
	)

	if got != "/opt/opencode/bin/opencode" {
		t.Fatalf("expected explicit environment path, got %q", got)
	}
}

func TestParseConfigMissingConfigFileFails(t *testing.T) {
	_, err := parseConfigArgs([]string{"--config", filepath.Join(t.TempDir(), "missing.env")}, emptyEnv)
	if err == nil {
		t.Fatal("expected missing config file error")
	}
}

func TestParseConfigVersionSkipsFilesystemValidation(t *testing.T) {
	cfg, err := parseConfigArgs([]string{
		"--version",
		"--config", filepath.Join(t.TempDir(), "missing.env"),
		"--workspace", filepath.Join(t.TempDir(), "missing"),
	}, emptyEnv)
	if err != nil {
		t.Fatalf("parse config: %v", err)
	}
	if !cfg.showVersion {
		t.Fatal("expected showVersion")
	}
}

func TestDefaultDataDirForOS(t *testing.T) {
	tests := []struct {
		name string
		goos string
		env  map[string]string
		home string
		want string
	}{
		{
			name: "macos",
			goos: "darwin",
			home: "/Users/joey",
			want: filepath.Join("/Users/joey", "Library", "Application Support", "Threave"),
		},
		{
			name: "linux xdg",
			goos: "linux",
			env:  map[string]string{"XDG_DATA_HOME": "/xdg"},
			home: "/home/joey",
			want: filepath.Join("/xdg", "threave"),
		},
		{
			name: "linux fallback",
			goos: "linux",
			home: "/home/joey",
			want: filepath.Join("/home/joey", ".local", "share", "threave"),
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if test.name == "macos" {
				test.home = t.TempDir()
				test.want = filepath.Join(test.home, "Library", "Application Support", "Threave")
			}
			got, err := defaultDataDirFor(test.goos, envMap(test.env), test.home)
			if err != nil {
				t.Fatalf("default data dir: %v", err)
			}
			if got != test.want {
				t.Fatalf("expected %q, got %q", test.want, got)
			}
		})
	}
}

func TestRecoverInterruptedRunsMarksRunningSessionsFailed(t *testing.T) {
	ctx := context.Background()
	dbStore, err := store.Open(ctx, filepath.Join(t.TempDir(), "sessions.db"))
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() {
		if err := dbStore.Close(); err != nil {
			t.Fatalf("close store: %v", err)
		}
	})
	events, err := eventservice.NewService(dbStore)
	if err != nil {
		t.Fatalf("new event service: %v", err)
	}

	session, err := dbStore.CreateSession(ctx, store.CreateSessionParams{
		Title:     "Interrupted run",
		AgentType: "codex",
	})
	if err != nil {
		t.Fatalf("create session: %v", err)
	}
	if _, err := dbStore.UpdateSessionStatus(ctx, store.UpdateSessionStatusParams{
		ID:     session.ID,
		Status: store.SessionStatusRunning,
	}); err != nil {
		t.Fatalf("mark running: %v", err)
	}

	if err := recoverInterruptedRuns(ctx, dbStore, events); err != nil {
		t.Fatalf("recover interrupted runs: %v", err)
	}

	updated, err := dbStore.GetSession(ctx, session.ID)
	if err != nil {
		t.Fatalf("get session: %v", err)
	}
	if updated.Status != store.SessionStatusFailed {
		t.Fatalf("expected failed status, got %q", updated.Status)
	}
	if updated.CompletedAt == nil {
		t.Fatal("expected completed_at after recovery")
	}

	persistedEvents, err := dbStore.ListEvents(ctx, session.ID, 0, 10)
	if err != nil {
		t.Fatalf("list events: %v", err)
	}
	if len(persistedEvents) != 2 {
		t.Fatalf("expected two recovery events, got %#v", persistedEvents)
	}
	if persistedEvents[0].Type != "agent.run.failed" || persistedEvents[1].Type != "session.status.updated" {
		t.Fatalf("expected failed run and status events, got %#v", persistedEvents)
	}
	var payload map[string]any
	if err := json.Unmarshal(persistedEvents[0].Payload, &payload); err != nil {
		t.Fatalf("decode payload: %v", err)
	}
	if payload["error"] != "server restarted while run was active" {
		t.Fatalf("expected interrupted run error, got %#v", payload)
	}
}

func emptyEnv(string) string {
	return ""
}

func envMap(values map[string]string) func(string) string {
	return func(key string) string {
		return values[key]
	}
}

func writeConfigFile(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "gorchestra.env")
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("write config file: %v", err)
	}
	return path
}

func TestDirectEnvironmentKeepsCredentialsWithEndpoint(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	dir := filepath.Join(home, ".config", "threave")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "direct.env"), []byte("THREAVE_DIRECT_API_KEY_FILE=local.key\nTHREAVE_DIRECT_BASE_URL=http://localhost/v1\n"), 0600); err != nil {
		t.Fatal(err)
	}
	empty := func(string) string { return "" }
	if directEnvironment(empty, "")("THREAVE_DIRECT_API_KEY_FILE") != "local.key" {
		t.Fatal("missing local config")
	}
	other := func(k string) string {
		if k == "THREAVE_DIRECT_BASE_URL" {
			return "https://example.org/v1"
		}
		return ""
	}
	if directEnvironment(other, "")("THREAVE_DIRECT_API_KEY_FILE") != "" || directEnvironment(empty, "explicit.env")("THREAVE_DIRECT_API_KEY_FILE") != "" {
		t.Fatal("mixed config sources")
	}
}

func TestRecoveryPausesActiveGoals(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(ctx, filepath.Join(t.TempDir(), "sessions.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	events, err := eventservice.NewService(db)
	if err != nil {
		t.Fatal(err)
	}
	session, err := db.CreateSession(ctx, store.CreateSessionParams{Title: "Goal recovery", AgentType: "codex"})
	if err != nil {
		t.Fatal(err)
	}
	var seq int64
	for _, kind := range []string{store.EventTypeGoalCreated, store.EventTypeGoalStarted} {
		e, err := events.Append(ctx, eventservice.AppendParams{SessionID: session.ID, Type: kind, Role: "system", Status: store.EventStatusCompleted, Payload: json.RawMessage(fmt.Sprintf(`{"revision":%d,"objective":"finish migration"}`, seq))})
		if err != nil {
			t.Fatal(err)
		}
		seq = e.Seq
	}
	if err := recoverInterruptedRuns(ctx, db, events); err != nil {
		t.Fatal(err)
	}
	goal, err := db.GetGoal(ctx, session.ID)
	if err != nil || goal.Status != "paused" || goal.Revision <= seq {
		t.Fatal(goal, err)
	}
}
