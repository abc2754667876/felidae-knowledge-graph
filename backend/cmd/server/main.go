package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/agent"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/api"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/config"
	neo4jrepo "github.com/abc2754667876/felidae-knowledge-graph/backend/internal/repository/neo4j"
	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/service"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("configuration: %w", err)
	}

	var router http.Handler
	if cfg.RemoteCatalogURL != "" {
		remoteCat := agent.NewRemoteCatalog(cfg.RemoteCatalogURL)
		agentSvc := agent.NewService(cfg, remoteCat, nil)
		router = api.NewRouterWithAgent(func(context.Context) error { return nil }, cfg.ReadyTimeout, nil, agentSvc)
		log.Printf("Running in remote catalog mode (%s) without local Neo4j", cfg.RemoteCatalogURL)
	} else {
		ctx, cancel := context.WithTimeout(context.Background(), cfg.ConnectTimeout)
		client, err := neo4jrepo.Connect(ctx, cfg)
		cancel()
		if err != nil {
			return fmt.Errorf("neo4j connection: %w", err)
		}
		defer func() {
			closeCtx, closeCancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer closeCancel()
			if err := client.Close(closeCtx); err != nil {
				log.Printf("close neo4j driver: %v", err)
			}
		}()

		catalog := service.NewCatalog(client)
		agentSvc := agent.NewService(cfg, catalog, nil)
		router = api.NewRouterWithAgent(client.Ready, cfg.ReadyTimeout, catalog, agentSvc)
	}

	server := &http.Server{
		Addr:              net.JoinHostPort(cfg.ListenHost, cfg.Port),
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	stopCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	serveErr := make(chan error, 1)
	go func() { serveErr <- server.ListenAndServe() }()
	log.Printf("API listening on %s", server.Addr)

	select {
	case err := <-serveErr:
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	case <-stopCtx.Done():
		shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), cfg.AgentTimeout+15*time.Second)
		defer shutdownCancel()
		return server.Shutdown(shutdownCtx)
	}
}
