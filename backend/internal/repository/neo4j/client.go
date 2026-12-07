package neo4jrepo

import (
	"context"
	"fmt"

	"github.com/abc2754667876/felidae-knowledge-graph/backend/internal/config"
	"github.com/neo4j/neo4j-go-driver/v6/neo4j"
)

type Client struct {
	Driver   neo4j.Driver
	Database string
}

// Connect creates one shared driver and verifies the configured database.
func Connect(ctx context.Context, cfg config.Config) (*Client, error) {
	driver, err := neo4j.NewDriver(cfg.Neo4jURI, neo4j.BasicAuth(cfg.Neo4jUsername, cfg.Neo4jPassword, ""))
	if err != nil {
		return nil, fmt.Errorf("create driver: %w", err)
	}
	if err := driver.VerifyConnectivity(ctx); err != nil {
		_ = driver.Close(context.Background())
		return nil, fmt.Errorf("verify connectivity: %w", err)
	}
	client := &Client{Driver: driver, Database: cfg.Neo4jDatabase}
	if err := client.Ready(ctx); err != nil {
		_ = driver.Close(context.Background())
		return nil, fmt.Errorf("verify database %q: %w", cfg.Neo4jDatabase, err)
	}
	return client, nil
}

func (c *Client) Ready(ctx context.Context) error {
	session := c.Driver.NewSession(ctx, neo4j.SessionConfig{
		DatabaseName: c.Database,
		AccessMode:   neo4j.AccessModeRead,
	})
	defer session.Close(ctx)
	result, err := session.Run(ctx, "RETURN 1", nil)
	if err != nil {
		return err
	}
	_, err = result.Consume(ctx)
	return err
}

func (c *Client) Close(ctx context.Context) error {
	return c.Driver.Close(ctx)
}
