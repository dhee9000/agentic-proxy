# agentic-proxy build helpers. The Go build never needs Node: the built panel is
# committed at internal/agentic/panel/dist/management.html. Run `make panel`
# after changing web/panel to refresh it.

.PHONY: build test panel panel-dev

build:
	CGO_ENABLED=0 go build -o cli-proxy-api ./cmd/server

test:
	CGO_ENABLED=0 go test ./...

panel:
	cd web/panel && (bun install --frozen-lockfile || bun install) && bun run build
	cp web/panel/dist/index.html internal/agentic/panel/dist/management.html

panel-dev:
	cd web/panel && bun install && bun run dev
