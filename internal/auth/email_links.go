package auth

import (
	"context"
	"errors"
	"fmt"

	"connectrpc.com/connect"
)

// Whether the server can send a link right now: email on and a public URL
// to build it on. Asking for a link and the required-email hold share it.

// UseLinkBase wires the public URL links are built on.
func (s *Service) UseLinkBase(base func(ctx context.Context) (string, error)) { s.linkBase = base }

// requireEmailOn refuses a request for a link the server can't send: email
// off, or no public URL to build the link on.
func (s *Service) requireEmailOn(ctx context.Context) error {
	reason, err := s.linkBlock(ctx)
	if err != nil {
		return err
	}
	if reason != "" {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New(reason))
	}
	return nil
}

// canSendLinks reports whether requireEmailOn would let a link through.
func (s *Service) canSendLinks(ctx context.Context) (bool, error) {
	reason, err := s.linkBlock(ctx)
	return reason == "" && err == nil, err
}

// linkBlock is why the server can't send a link right now, or "" when it
// can.
func (s *Service) linkBlock(ctx context.Context) (string, error) {
	if s.emailEnabled == nil {
		return "This server doesn't send email.", nil
	}
	enabled, err := s.emailEnabled(ctx)
	if err != nil {
		return "", fmt.Errorf("read email setting: %w", err)
	}
	if !enabled {
		return "This server doesn't send email.", nil
	}
	if s.linkBase != nil {
		base, err := s.linkBase(ctx)
		if err != nil {
			return "", fmt.Errorf("read public URL: %w", err)
		}
		if base == "" {
			return "This server can't send links yet. Ask an admin to set its public address.", nil
		}
	}
	return "", nil
}
