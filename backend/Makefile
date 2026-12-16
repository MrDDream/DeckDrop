# Compile deckdropd dans backend/out. L'interface web doit déjà être construite (voir make zip à la racine).
VERSION ?= dev

.PHONY: all test clean
all:
	mkdir -p out
	cd src && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags='-s -w -X main.version=$(VERSION)' -o ../out/deckdropd ./cmd/deckdropd

test:
	cd src && go vet ./... && go test ./...

clean:
	rm -rf out
