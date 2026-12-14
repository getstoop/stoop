// Command stoop-mcp serves MCP over stdio, calling a Stoop server's API
// with a token. See docs/architecture/mcp.md.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/getstoop/stoop/internal/buildinfo"
	"github.com/getstoop/stoop/internal/mcptools"
)

func main() {
	os.Exit(run(os.Args[1:], os.Getenv, os.Stdout, os.Stderr))
}

// run is main without the process: stdout carries only MCP, or the version.
func run(args []string, getenv func(string) string, out, errOut io.Writer) int {
	flags := flag.NewFlagSet("stoop-mcp", flag.ContinueOnError)
	flags.SetOutput(errOut)
	showVersion := flags.Bool("version", false, "print the version and exit")
	if err := flags.Parse(args); err != nil {
		return 2
	}
	if flags.NArg() != 0 {
		_, _ = fmt.Fprintf(errOut, "stoop-mcp: unexpected argument %q; it takes its settings from STOOP_URL, STOOP_TOKEN, STOOP_MCP_WRITE and STOOP_MCP_UPLOAD_DIR\n", flags.Arg(0))
		return 2
	}
	if *showVersion {
		_, _ = fmt.Fprintln(out, "stoop-mcp", buildinfo.String())
		return 0
	}

	cfg, err := loadConfig(getenv)
	if err != nil {
		_, _ = fmt.Fprintln(errOut, "stoop-mcp:", err)
		return 1
	}
	if note := uploadDirNote(cfg); note != "" {
		_, _ = fmt.Fprintln(errOut, "stoop-mcp:", note)
	}

	// The timeout covers the whole exchange, which suits unary calls;
	// uploads go without it, under a deadline of their own.
	clients := mcptools.NewClients(cfg.url, &http.Client{Timeout: 30 * time.Second}, cfg.token)
	server := mcp.NewServer(&mcp.Implementation{Name: "stoop-mcp", Version: buildinfo.Get().Version}, nil)
	mcptools.Register(server, clients, mcptools.Options{Write: cfg.write, UploadDir: cfg.uploadDir})

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := server.Run(ctx, &mcp.StdioTransport{}); err != nil && !errors.Is(err, context.Canceled) {
		_, _ = fmt.Fprintln(errOut, "stoop-mcp:", err)
		return 1
	}
	return 0
}
