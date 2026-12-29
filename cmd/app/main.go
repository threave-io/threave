package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/agents/claude"
	"github.com/threave-io/threave/internal/agents/codex"
	"github.com/threave-io/threave/internal/agents/direct"
	"github.com/threave-io/threave/internal/agents/fake"
	"github.com/threave-io/threave/internal/agents/opencode"
	"github.com/threave-io/threave/internal/agents/pi"
	"github.com/threave-io/threave/internal/channels"
	"github.com/threave-io/threave/internal/controlcli"
	"github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/hosting"
	"github.com/threave-io/threave/internal/httpapi"
	"github.com/threave-io/threave/internal/maintenance"
	"github.com/threave-io/threave/internal/notifications"
	"github.com/threave-io/threave/internal/scheduler"
	runcontrol "github.com/threave-io/threave/internal/session"
	"github.com/threave-io/threave/internal/store"
	"github.com/threave-io/threave/internal/telegram"
	"github.com/threave-io/threave/internal/twilio"
	"github.com/threave-io/threave/internal/webassets"
	"github.com/threave-io/threave/internal/webhook"
)

const databaseFileName = "threave.db"
const legacyDatabaseFileName = "gorchestra.db"

var version = "dev"

type config struct {
	configPath         string
	directEnv          func(string) string
	host               string
	port               string
	dataDir            string
	db                 string
	workspace          string
	workspaceRoots     []string
	codexBin           string
	codexSandbox       string
	codexNetwork       bool
	codexSearch        string
	codexModel         string
	claudeBin          string
	claudeModel        string
	opencodeBin        string
	piBin              string
	pushSubject        string
	previewURLTemplate string
	debugRetention     time.Duration
	open               bool
	showVersion        bool
	maxLineageDepth    int
	maxActiveChildren  int
}

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "host" || os.Args[1] == "speech") {
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		run := runHostCLI
		if os.Args[1] == "speech" {
			run = runSpeechCLI
		}
		if err := run(ctx, os.Args[2:]); err != nil {
			fmt.Fprintf(os.Stderr, "threave %s: %v\n", os.Args[1], err)
			os.Exit(1)
		}
		return
	}
	if useControlCLI(os.Args[1:]) {
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		if err := (controlcli.CLI{}).Run(ctx, os.Args[1:]); err != nil {
			fmt.Fprintf(os.Stderr, "threave: %v\n", err)
			os.Exit(controlcli.ExitCode(err))
		}
		return
	}

	serverArgs := os.Args[1:]
	if serverArgs[0] == "serve" {
		serverArgs = serverArgs[1:]
	}
	cfg, err := parseConfigArgs(serverArgs, os.Getenv)
	if err != nil {
		log.Fatalf("configuration failed: %v", err)
	}
	if cfg.showVersion {
		fmt.Printf("threave %s\n", version)
		return
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	addr := net.JoinHostPort(cfg.host, cfg.port)
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatalf("server listen failed: %v", err)
	}
	defer func() {
		if err := listener.Close(); err != nil && !errors.Is(err, net.ErrClosed) {
			log.Printf("server listener close failed: %v", err)
		}
	}()

	dbStore, err := store.Open(ctx, cfg.db)
	if err != nil {
		log.Fatalf("database startup failed: %v", err)
	}
	defer func() {
		if err := dbStore.Close(); err != nil {
			log.Printf("database close failed: %v", err)
		}
	}()

	eventService, err := events.NewService(dbStore)
	if err != nil {
		log.Fatalf("event service startup failed: %v", err)
	}
	maintenanceService := maintenance.New(dbStore, cfg.debugRetention)
	maintenanceService.Start(ctx)
	notificationService := notifications.NewService(dbStore, notifications.WithSubscriber(cfg.pushSubject))
	notificationService.Start(ctx, eventService)
	if err := recoverInterruptedRuns(ctx, dbStore, eventService); err != nil {
		log.Fatalf("recover interrupted runs failed: %v", err)
	}
	hostingManager, err := initializeHostingManager(ctx, dbStore, eventService, cfg.previewURLTemplate)
	if err != nil {
		log.Fatalf("hosted preview startup failed: %v", err)
	}
	if hostingManager != nil {
		defer func() {
			shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			if err := hostingManager.Shutdown(shutdownCtx); err != nil {
				log.Printf("hosted preview shutdown failed: %v", err)
			}
		}()
	}

	codexAgent := codex.New(
		codex.WithBinary(cfg.codexBin),
		codex.WithSandbox(cfg.codexSandbox),
		codex.WithNetworkAccess(cfg.codexNetwork),
		codex.WithWebSearchMode(cfg.codexSearch),
		codex.WithModel(cfg.codexModel),
		codex.WithWorkspace(cfg.workspace),
	)
	if version, err := codexAgent.CheckAvailability(ctx); err != nil {
		log.Printf("codex unavailable: %v", err)
	} else {
		log.Printf("codex available: %s", version)
	}

	claudeAgent := claude.New(
		claude.WithBinary(cfg.claudeBin),
		claude.WithModel(cfg.claudeModel),
		claude.WithWorkspace(cfg.workspace),
	)
	if version, err := claudeAgent.CheckAvailability(ctx); err != nil {
		log.Printf("claude unavailable: %v", err)
	} else {
		log.Printf("claude available: %s", version)
	}

	opencodeAgent := opencode.New(
		opencode.WithBinary(cfg.opencodeBin),
		opencode.WithWorkspace(cfg.workspace),
	)
	if version, err := opencodeAgent.CheckAvailability(ctx); err != nil {
		log.Printf("opencode unavailable: %v", err)
	} else {
		log.Printf("opencode available: %s", version)
	}

	piAgent := pi.New(
		pi.WithBinary(cfg.piBin),
		pi.WithWorkspace(cfg.workspace),
	)
	if version, err := piAgent.CheckAvailability(ctx); err != nil {
		log.Printf("pi unavailable: %v", err)
	} else {
		log.Printf("pi available: %s", version)
	}

	agentRegistry, err := agents.NewRegistry(fake.New(), codexAgent, claudeAgent, opencodeAgent, piAgent, direct.NewWithEnv(cfg.directEnv))
	if err != nil {
		log.Fatalf("agent registry startup failed: %v", err)
	}
	runManager := runcontrol.NewManager()
	scheduleService := scheduler.New(dbStore, eventService)

	frontendAssets, err := webassets.Dist()
	if err != nil {
		log.Printf("frontend assets unavailable: %v", err)
	}

	executable, err := os.Executable()
	if err != nil {
		log.Printf("resolve threave executable failed: %v", err)
	}
	telegramService := telegram.New(ctx, dbStore, eventService, runManager)
	if path, err := speechModel(); err == nil {
		if transcriber, err := localSpeech(path); err == nil {
			telegramService.WithTranscriber(transcriber)
			log.Print("Telegram voice transcription enabled (local Whisper small.en)")
		}
	}
	channelRegistry, err := channels.NewRegistry(
		telegramService,
		twilio.New(ctx, dbStore, cfg.maxLineageDepth),
		webhook.New(ctx, dbStore),
	)
	if err != nil {
		log.Fatalf("channel registry startup failed: %v", err)
	}
	handler := httpapi.NewRouter(httpapi.Dependencies{
		Channels: channelRegistry, Store: dbStore, Events: eventService, Agents: agentRegistry, Runs: runManager,
		Notifications: notificationService, Workdir: cfg.workspace, WorkspaceRoots: cfg.workspaceRoots,
		StaticAssets: frontendAssets, AgentAPIURL: listeningURL("127.0.0.1", cfg.port), Executable: executable,
		Hosting: hostingManager, HostStore: dbStore, Schedules: scheduleService, Maintenance: maintenanceService,
		MaxLineageDepth: cfg.maxLineageDepth, MaxActiveChildren: cfg.maxActiveChildren,
	})
	if err := channelRegistry.Start(); err != nil {
		log.Printf("channel adapter startup failed: %v", err)
	}
	if err := scheduleService.Start(ctx); err != nil {
		log.Fatalf("schedule service startup failed: %v", err)
	}
	server := &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
	}

	listenURL := listeningURL(cfg.host, cfg.port)
	errc := make(chan error, 1)
	go func() {
		log.Printf("threave listening on %s", listenURL)
		if cfg.open {
			go func() {
				time.Sleep(150 * time.Millisecond)
				if err := openBrowser(listenURL); err != nil {
					log.Printf("open browser failed: %v", err)
				}
			}()
		}
		errc <- server.Serve(listener)
	}()

	select {
	case err := <-errc:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("server failed: %v", err)
		}
	case <-ctx.Done():
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		if err := server.Shutdown(shutdownCtx); err != nil {
			log.Printf("server shutdown failed: %v", err)
		}
		cancel()

		if hostingManager != nil {
			hostingShutdownCtx, hostingCancel := context.WithTimeout(context.Background(), 10*time.Second)
			if err := hostingManager.Shutdown(hostingShutdownCtx); err != nil {
				log.Printf("hosted preview shutdown failed: %v", err)
			}
			hostingCancel()
		}

		if err := <-errc; err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("server failed: %v", err)
		}
	}
}

func useControlCLI(args []string) bool {
	if len(args) == 0 || args[0] == "-h" || args[0] == "--help" {
		return true
	}
	return args[0] != "host" && args[0] != "serve" && !strings.HasPrefix(args[0], "-")
}

func parseConfig() (config, error) {
	return parseConfigArgs(os.Args[1:], os.Getenv)
}

func parseConfigArgs(args []string, getenv func(string) string) (config, error) {
	var cfg config
	var workspaceRoots repeatedStringFlag
	flags := flag.NewFlagSet("threave", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.StringVar(&cfg.configPath, "config", "", "path to an env-style configuration file")
	flags.StringVar(&cfg.host, "host", "", "host interface for the HTTP server")
	flags.StringVar(&cfg.port, "port", "", "port for the HTTP server")
	flags.StringVar(&cfg.dataDir, "data-dir", "", "directory for Threave runtime data")
	flags.StringVar(&cfg.db, "db", "", "path to the SQLite database; overrides --data-dir")
	flags.StringVar(&cfg.workspace, "workspace", "", "workspace directory for agent runs")
	flags.Var(&workspaceRoots, "workspace-root", "additional allowed workspace root; may be provided more than once")
	flags.StringVar(&cfg.codexBin, "codex-bin", "", "path to the Codex CLI binary")
	flags.StringVar(&cfg.codexSandbox, "codex-sandbox", "", "Codex sandbox mode")
	flags.BoolVar(&cfg.codexNetwork, "codex-network-access", true, "allow network access for Codex shell commands")
	flags.StringVar(&cfg.codexSearch, "codex-web-search", "", "Codex web search mode: disabled, cached, or live")
	flags.StringVar(&cfg.codexModel, "codex-model", "", "optional Codex model override")
	flags.StringVar(&cfg.claudeBin, "claude-bin", "", "path to the Claude CLI binary")
	flags.StringVar(&cfg.claudeModel, "claude-model", "", "optional Claude model override")
	flags.StringVar(&cfg.opencodeBin, "opencode-bin", "", "path to the OpenCode CLI binary")
	flags.StringVar(&cfg.piBin, "pi-bin", "", "path to the Pi CLI binary")
	flags.StringVar(&cfg.pushSubject, "push-subject", "", "VAPID subject for Web Push notifications")
	flags.StringVar(&cfg.previewURLTemplate, "preview-url-template", "", "hosted preview URL template containing {slug}")
	flags.DurationVar(&cfg.debugRetention, "debug-retention", 7*24*time.Hour, "retention window for raw debug events; 0 disables expiry")
	flags.BoolVar(&cfg.open, "open", false, "open the app in the default browser after startup")
	flags.BoolVar(&cfg.showVersion, "version", false, "print version and exit")
	flags.IntVar(&cfg.maxLineageDepth, "max-lineage-depth", 6, "maximum delegated session nesting depth")
	flags.IntVar(&cfg.maxActiveChildren, "max-active-children", 8, "maximum active child runs per session")
	if err := flags.Parse(args); err != nil {
		return config{}, err
	}
	configFlag := flagWasSet(flags, "config")
	hostFlag := flagWasSet(flags, "host")
	portFlag := flagWasSet(flags, "port")
	dataDirFlag := flagWasSet(flags, "data-dir")
	dbFlag := flagWasSet(flags, "db")
	workspaceFlag := flagWasSet(flags, "workspace")
	codexBinFlag := flagWasSet(flags, "codex-bin")
	codexSandboxFlag := flagWasSet(flags, "codex-sandbox")
	codexNetworkFlag := flagWasSet(flags, "codex-network-access")
	codexSearchFlag := flagWasSet(flags, "codex-web-search")
	codexModelFlag := flagWasSet(flags, "codex-model")
	claudeBinFlag := flagWasSet(flags, "claude-bin")
	claudeModelFlag := flagWasSet(flags, "claude-model")
	opencodeBinFlag := flagWasSet(flags, "opencode-bin")
	piBinFlag := flagWasSet(flags, "pi-bin")
	pushSubjectFlag := flagWasSet(flags, "push-subject")
	previewURLTemplateFlag := flagWasSet(flags, "preview-url-template")
	debugRetentionFlag := flagWasSet(flags, "debug-retention")
	openFlag := flagWasSet(flags, "open")
	workspaceRootsFlag := flagWasSet(flags, "workspace-root")
	maxLineageDepthFlag := flagWasSet(flags, "max-lineage-depth")
	maxActiveChildrenFlag := flagWasSet(flags, "max-active-children")
	if cfg.showVersion {
		return cfg, nil
	}

	if !configFlag {
		cfg.configPath = envOrAny(getenv, []string{"THREAVE_CONFIG", "GORCHESTRA_CONFIG"}, "")
	}
	configEnv, err := loadConfigEnvFile(cfg.configPath)
	if err != nil {
		return config{}, err
	}
	configGetenv := mergedGetenv(getenv, configEnv)
	cfg.directEnv = directEnvironment(configGetenv, cfg.configPath)

	if !hostFlag {
		cfg.host = envOr(configGetenv, "GORCHESTRA_HOST", "127.0.0.1")
	}
	if !portFlag {
		cfg.port = envOrAny(configGetenv, []string{"GORCHESTRA_PORT", "PORT"}, "8080")
	}
	if !dataDirFlag {
		cfg.dataDir = envOr(configGetenv, "GORCHESTRA_DATA_DIR", "")
	}
	if !dbFlag && !dataDirFlag {
		cfg.db = envOr(configGetenv, "GORCHESTRA_DB", "")
	}
	if !workspaceFlag {
		cfg.workspace = envOr(configGetenv, "GORCHESTRA_WORKSPACE", "")
	}
	if !workspaceRootsFlag {
		workspaceRoots = workspaceRootsFromEnv(configGetenv("GORCHESTRA_WORKSPACE_ROOTS"))
	}
	if !codexBinFlag {
		cfg.codexBin = envOr(configGetenv, "GORCHESTRA_CODEX_BIN", "codex")
	}
	if !codexSandboxFlag {
		cfg.codexSandbox = envOr(configGetenv, "GORCHESTRA_CODEX_SANDBOX", "workspace-write")
	}
	if !codexNetworkFlag {
		cfg.codexNetwork = envBool(configGetenv, "GORCHESTRA_CODEX_NETWORK_ACCESS", true)
	}
	if !codexSearchFlag {
		cfg.codexSearch = envOr(configGetenv, "GORCHESTRA_CODEX_WEB_SEARCH", "live")
	}
	if !codexModelFlag {
		cfg.codexModel = envOr(configGetenv, "GORCHESTRA_CODEX_MODEL", "")
	}
	if !claudeBinFlag {
		cfg.claudeBin = envOr(configGetenv, "GORCHESTRA_CLAUDE_BIN", "claude")
	}
	if !claudeModelFlag {
		cfg.claudeModel = envOr(configGetenv, "GORCHESTRA_CLAUDE_MODEL", "")
	}
	if !opencodeBinFlag {
		cfg.opencodeBin = defaultOpenCodeBin(configGetenv)
	}
	if !piBinFlag {
		cfg.piBin = envOr(configGetenv, "GORCHESTRA_PI_BIN", "pi")
	}
	if !pushSubjectFlag {
		cfg.pushSubject = envOr(configGetenv, "GORCHESTRA_PUSH_SUBJECT", notifications.DefaultSubscriber)
	}
	if !previewURLTemplateFlag {
		cfg.previewURLTemplate = envOr(configGetenv, "GORCHESTRA_PREVIEW_URL_TEMPLATE", "http://{slug}.localhost:"+cfg.port)
	}
	if !debugRetentionFlag {
		retention, err := time.ParseDuration(envOr(configGetenv, "GORCHESTRA_DEBUG_RETENTION", "168h"))
		if err != nil {
			return config{}, fmt.Errorf("debug retention: %w", err)
		}
		cfg.debugRetention = retention
	}
	if cfg.debugRetention < 0 {
		return config{}, fmt.Errorf("debug retention must not be negative")
	}
	if !openFlag {
		cfg.open = envBool(configGetenv, "GORCHESTRA_OPEN", false)
	}
	if !maxLineageDepthFlag {
		cfg.maxLineageDepth, err = envPositiveInt(configGetenv, "GORCHESTRA_MAX_LINEAGE_DEPTH", 6)
		if err != nil {
			return config{}, err
		}
	}
	if !maxActiveChildrenFlag {
		cfg.maxActiveChildren, err = envPositiveInt(configGetenv, "GORCHESTRA_MAX_ACTIVE_CHILDREN", 8)
		if err != nil {
			return config{}, err
		}
	}
	if cfg.maxLineageDepth <= 0 || cfg.maxActiveChildren <= 0 {
		return config{}, fmt.Errorf("delegation limits must be positive")
	}
	if err := hosting.ValidatePreviewURLTemplate(cfg.previewURLTemplate); err != nil {
		return config{}, fmt.Errorf("preview URL template: %w", err)
	}

	if cfg.db == "" {
		dataDir := cfg.dataDir
		if dataDir == "" {
			defaultDir, err := defaultDataDir(getenv)
			if err != nil {
				return config{}, err
			}
			dataDir = defaultDir
		}
		resolvedDataDir, err := prepareDataDir(dataDir)
		if err != nil {
			return config{}, err
		}
		cfg.dataDir = resolvedDataDir
		cfg.db = filepath.Join(resolvedDataDir, databaseFileName)
		if fileExists(filepath.Join(resolvedDataDir, legacyDatabaseFileName)) && !fileExists(cfg.db) {
			cfg.db = filepath.Join(resolvedDataDir, legacyDatabaseFileName)
		}
	}

	if cfg.workspace == "" {
		workspace, err := os.Getwd()
		if err != nil {
			return config{}, fmt.Errorf("determine workspace: %w", err)
		}
		cfg.workspace = workspace
	}
	expandedWorkspace, err := expandHome(cfg.workspace)
	if err != nil {
		return config{}, err
	}
	workspace, err := filepath.Abs(expandedWorkspace)
	if err != nil {
		return config{}, fmt.Errorf("resolve workspace %q: %w", cfg.workspace, err)
	}
	cfg.workspace, err = existingDirectory("workspace", workspace)
	if err != nil {
		return config{}, err
	}
	for _, root := range workspaceRoots {
		if root == "" {
			continue
		}
		expandedRoot, err := expandHome(root)
		if err != nil {
			return config{}, err
		}
		workspaceRoot, err := existingDirectory("workspace root", expandedRoot)
		if err != nil {
			return config{}, err
		}
		cfg.workspaceRoots = append(cfg.workspaceRoots, workspaceRoot)
	}

	return cfg, nil
}

func flagWasSet(flags *flag.FlagSet, name string) bool {
	wasSet := false
	flags.Visit(func(flag *flag.Flag) {
		if flag.Name == name {
			wasSet = true
		}
	})
	return wasSet
}

type repeatedStringFlag []string

func (f *repeatedStringFlag) String() string {
	return ""
}

func (f *repeatedStringFlag) Set(value string) error {
	*f = append(*f, value)
	return nil
}

func loadConfigEnvFile(path string) (map[string]string, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return nil, nil
	}
	expandedPath, err := expandHome(path)
	if err != nil {
		return nil, err
	}
	file, err := os.Open(expandedPath)
	if err != nil {
		return nil, fmt.Errorf("open config file %q: %w", path, err)
	}
	defer func() {
		if err := file.Close(); err != nil {
			log.Printf("config file close failed: %v", err)
		}
	}()

	values := make(map[string]string)
	scanner := bufio.NewScanner(file)
	lineNumber := 0
	for scanner.Scan() {
		lineNumber++
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			return nil, fmt.Errorf("parse config file %q line %d: expected KEY=value", path, lineNumber)
		}
		key = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(key), "export "))
		if !validConfigKey(key) {
			return nil, fmt.Errorf("parse config file %q line %d: invalid key %q", path, lineNumber, key)
		}
		values[key] = trimConfigValue(value)
	}
	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("read config file %q: %w", path, err)
	}
	return values, nil
}

func validConfigKey(key string) bool {
	if key == "" {
		return false
	}
	for index, char := range key {
		if char == '_' || char >= 'A' && char <= 'Z' || char >= 'a' && char <= 'z' || index > 0 && char >= '0' && char <= '9' {
			continue
		}
		return false
	}
	return true
}

func trimConfigValue(value string) string {
	value = strings.TrimSpace(value)
	if len(value) < 2 {
		return value
	}
	first := value[0]
	last := value[len(value)-1]
	if (first == '"' && last == '"') || (first == '\'' && last == '\'') {
		return value[1 : len(value)-1]
	}
	return value
}

func mergedGetenv(getenv func(string) string, configEnv map[string]string) func(string) string {
	return func(key string) string {
		if strings.HasPrefix(key, "GORCHESTRA_") {
			modern := "THREAVE_" + strings.TrimPrefix(key, "GORCHESTRA_")
			if value := getenv(modern); value != "" {
				return value
			}
			if value := configEnv[modern]; value != "" {
				return value
			}
		}
		if value := getenv(key); value != "" {
			return value
		}
		return configEnv[key]
	}
}

func workspaceRootsFromEnv(value string) repeatedStringFlag {
	if strings.TrimSpace(value) == "" {
		return nil
	}
	roots := repeatedStringFlag{}
	for _, root := range filepath.SplitList(value) {
		root = strings.TrimSpace(root)
		if root == "" {
			continue
		}
		roots = append(roots, root)
	}
	return roots
}

func envOr(getenv func(string) string, key string, fallback string) string {
	if value := getenv(key); value != "" {
		return value
	}
	return fallback
}

func envOrAny(getenv func(string) string, keys []string, fallback string) string {
	for _, key := range keys {
		if value := getenv(key); value != "" {
			return value
		}
	}
	return fallback
}

func envBool(getenv func(string) string, key string, fallback bool) bool {
	value := strings.TrimSpace(getenv(key))
	if value == "" {
		return fallback
	}
	switch strings.ToLower(value) {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return fallback
	}
}

func envPositiveInt(getenv func(string) string, key string, fallback int) (int, error) {
	value := strings.TrimSpace(getenv(key))
	if value == "" {
		return fallback, nil
	}
	parsed, err := strconv.Atoi(value)
	if err != nil || parsed <= 0 {
		return 0, fmt.Errorf("%s must be a positive integer", key)
	}
	return parsed, nil
}

func defaultOpenCodeBin(getenv func(string) string) string {
	home, _ := os.UserHomeDir()
	return defaultOpenCodeBinFor(
		envOrAny(getenv, []string{"THREAVE_OPENCODE_BIN", "GORCHESTRA_OPENCODE_BIN"}, ""),
		home,
		exec.LookPath,
		fileExists,
	)
}

func defaultOpenCodeBinFor(envValue string, home string, lookPath func(string) (string, error), exists func(string) bool) string {
	if strings.TrimSpace(envValue) != "" {
		return strings.TrimSpace(envValue)
	}
	if _, err := lookPath("opencode"); err == nil {
		return "opencode"
	}
	if strings.TrimSpace(home) != "" {
		installerPath := filepath.Join(home, ".opencode", "bin", "opencode")
		if exists(installerPath) {
			return installerPath
		}
	}
	return "opencode"
}

func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

func defaultDataDir(getenv func(string) string) (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("determine home directory: %w", err)
	}
	return defaultDataDirFor(runtime.GOOS, getenv, home)
}

func defaultDataDirFor(goos string, getenv func(string) string, home string) (string, error) {
	if home == "" {
		return "", errors.New("home directory is unavailable")
	}
	switch goos {
	case "darwin":
		return preferExistingDataDir(filepath.Join(home, "Library", "Application Support", "Threave"), filepath.Join(home, "Library", "Application Support", "Gorchestra")), nil
	case "linux":
		if xdgDataHome := getenv("XDG_DATA_HOME"); xdgDataHome != "" {
			return preferExistingDataDir(filepath.Join(xdgDataHome, "threave"), filepath.Join(xdgDataHome, "gorchestra")), nil
		}
		return preferExistingDataDir(filepath.Join(home, ".local", "share", "threave"), filepath.Join(home, ".local", "share", "gorchestra")), nil
	case "windows":
		if appData := getenv("APPDATA"); appData != "" {
			return preferExistingDataDir(filepath.Join(appData, "Threave"), filepath.Join(appData, "Gorchestra")), nil
		}
		return preferExistingDataDir(filepath.Join(home, "AppData", "Roaming", "Threave"), filepath.Join(home, "AppData", "Roaming", "Gorchestra")), nil
	default:
		return preferExistingDataDir(filepath.Join(home, ".threave"), filepath.Join(home, ".gorchestra")), nil
	}
}

func preferExistingDataDir(current, legacy string) string {
	if fileExists(filepath.Join(current, databaseFileName)) {
		return current
	}
	if fileExists(filepath.Join(legacy, legacyDatabaseFileName)) {
		return legacy
	}
	if info, err := os.Stat(current); err == nil && info.IsDir() {
		return current
	}
	if info, err := os.Stat(legacy); err == nil && info.IsDir() {
		return legacy
	}
	return current
}

func prepareDataDir(value string) (string, error) {
	expanded, err := expandHome(value)
	if err != nil {
		return "", err
	}
	absolute, err := filepath.Abs(expanded)
	if err != nil {
		return "", fmt.Errorf("resolve data directory %q: %w", value, err)
	}
	if err := os.MkdirAll(absolute, 0o755); err != nil {
		return "", fmt.Errorf("create data directory %q: %w", absolute, err)
	}
	return absolute, nil
}

func expandHome(value string) (string, error) {
	if value == "~" || strings.HasPrefix(value, "~/") {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", fmt.Errorf("determine home directory: %w", err)
		}
		if value == "~" {
			return home, nil
		}
		return filepath.Join(home, strings.TrimPrefix(value, "~/")), nil
	}
	return value, nil
}

func existingDirectory(label string, value string) (string, error) {
	absolute, err := filepath.Abs(value)
	if err != nil {
		return "", fmt.Errorf("resolve %s %q: %w", label, value, err)
	}
	if evaluated, err := filepath.EvalSymlinks(absolute); err == nil {
		absolute = evaluated
	}
	info, err := os.Stat(absolute)
	if err != nil {
		return "", fmt.Errorf("%s %q is unavailable: %w", label, absolute, err)
	}
	if !info.IsDir() {
		return "", fmt.Errorf("%s %q is not a directory", label, absolute)
	}
	return absolute, nil
}

func listeningURL(host string, port string) string {
	return "http://" + net.JoinHostPort(displayHost(host), port)
}

func displayHost(host string) string {
	switch host {
	case "", "0.0.0.0", "::":
		return "127.0.0.1"
	default:
		return host
	}
}

func openBrowser(rawURL string) error {
	var command string
	var args []string
	switch runtime.GOOS {
	case "darwin":
		command = "open"
		args = []string{rawURL}
	case "windows":
		command = "rundll32"
		args = []string{"url.dll,FileProtocolHandler", rawURL}
	default:
		command = "xdg-open"
		args = []string{rawURL}
	}
	return exec.Command(command, args...).Start()
}

func recoverInterruptedRuns(ctx context.Context, dbStore *store.Store, eventService *events.Service) error {
	goals, err := dbStore.ActiveGoals(ctx)
	if err != nil {
		return err
	}
	for _, goal := range goals {
		payload, _ := json.Marshal(map[string]any{"revision": goal.Revision, "reason": "Server restarted during goal execution"})
		if _, err := eventService.Append(ctx, events.AppendParams{SessionID: goal.SessionID, Type: "session.goal.paused", Role: "system", Status: store.EventStatusCompleted, Payload: payload}); err != nil {
			return fmt.Errorf("pause interrupted goal: %w", err)
		}
	}
	runningSessions, err := dbStore.ListSessions(ctx, store.ListSessionsParams{
		Limit:  1000,
		Status: store.SessionStatusRunning,
	})
	if err != nil {
		return err
	}

	for _, session := range runningSessions {
		failurePayload, err := json.Marshal(map[string]any{
			"agent_type": session.AgentType,
			"error":      "server restarted while run was active",
		})
		if err != nil {
			return err
		}
		if _, err := eventService.Append(ctx, events.AppendParams{
			SessionID: session.ID,
			Type:      "agent.run.failed",
			Role:      "assistant",
			Status:    store.EventStatusFailed,
			Payload:   failurePayload,
		}); err != nil {
			return err
		}

		updatedSession, err := dbStore.UpdateSessionStatus(ctx, store.UpdateSessionStatusParams{
			ID:     session.ID,
			Status: store.SessionStatusFailed,
		})
		if err != nil {
			return err
		}
		var completedAt any
		if updatedSession.CompletedAt != nil {
			completedAt = updatedSession.CompletedAt.UTC().Format(time.RFC3339Nano)
		}
		statusPayload, err := json.Marshal(map[string]any{
			"status":       string(updatedSession.Status),
			"updated_at":   updatedSession.UpdatedAt.UTC().Format(time.RFC3339Nano),
			"completed_at": completedAt,
		})
		if err != nil {
			return err
		}
		if _, err := eventService.Append(ctx, events.AppendParams{
			SessionID: session.ID,
			Type:      "session.status.updated",
			Role:      "system",
			Status:    store.EventStatusFailed,
			Payload:   statusPayload,
		}); err != nil {
			return err
		}

		log.Printf("marked interrupted run failed: session_id=%s agent_type=%s", session.ID, session.AgentType)
	}
	if err := dbStore.FailAcceptedRunSubmissions(ctx, "server restarted before the run started"); err != nil {
		return err
	}

	return nil
}

// Keep endpoint and credentials together. Never send a local file's key to
// another endpoint selected through an environment variable or --config.
func directEnvironment(getenv func(string) string, configPath string) func(string) string {
	if configPath != "" {
		return getenv
	}
	for _, name := range []string{"BASE_URL", "API_KEY", "API_KEY_FILE", "MODEL"} {
		if getenv("THREAVE_DIRECT_"+name) != "" {
			return getenv
		}
	}
	values, err := loadConfigEnvFile("~/.config/threave/direct.env")
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Printf("Direct configuration unavailable: %v", err)
	}
	return func(key string) string { return values[key] }
}
